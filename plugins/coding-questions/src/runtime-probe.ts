import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { buildSafeRunnerEnv } from "./runner.ts";
import {
  availableLanguagesFromReport,
  formatRuntimeInvocation,
  languageDisplayLabel,
  supportsNodeTypeStripping,
  type CodingLanguagePreference,
  type DetectedLanguageOption,
  type DetectedRuntime,
  type RuntimeProbeReport,
} from "./settings.ts";

export {
  availableLanguagesFromReport,
  formatRuntimeInvocation,
  languageDisplayLabel,
  supportsNodeTypeStripping,
  type DetectedLanguageOption,
  type DetectedRuntime,
  type RuntimeProbeReport,
};

export function probeTimeoutForPlatform(platform: NodeJS.Platform = process.platform): number {
  return platform === "win32" ? 4_000 : 2_000;
}

export const PROBE_TIMEOUT_MS = probeTimeoutForPlatform();
export const PROBE_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;

const WINDOWS_STORE_STUB_RE = /[\\/]windowsapps[\\/]/i;
const VERSION_NUMBER_RE = /(?:^|[^\d.])(\d+\.\d+(?:\.\d+)?)(?![\d.])/;

/** Returns true when a resolved Windows executable path points to the Microsoft Store AppExecLink stub. */
export function isWindowsStoreStub(resolvedPath: string): boolean {
  return WINDOWS_STORE_STUB_RE.test(resolvedPath);
}

/** Resolve the first executable matching `program` along `envPath` without spawning a shell. */
export function resolveExecutableOnPath(
  program: string,
  envPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
  pathext?: string,
  isFile: (candidate: string) => boolean = candidate => {
    try { return fs.statSync(candidate).isFile(); }
    catch { return false; }
  },
): string | null {
  if (!program) return null;
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const delimiter = platform === "win32" ? ";" : ":";
  const extensions = platform === "win32"
    ? (pathext ?? ".EXE;.CMD;.BAT;.COM").split(";").map(ext => ext.trim()).filter(Boolean)
    : [""];

  const hasSeparator = program.includes("/") || program.includes("\\");
  const candidatesFor = (dir: string, name: string): string[] => {
    const base = dir ? pathMod.join(dir, name) : name;
    if (platform !== "win32") return [base];
    const hasExt = /\.[a-z0-9]+$/i.test(name);
    return hasExt ? [base] : [base, ...extensions.map(ext => `${base}${ext.toLowerCase()}`), ...extensions.map(ext => `${base}${ext.toUpperCase()}`)];
  };

  if (hasSeparator) {
    for (const candidate of candidatesFor("", program)) {
      if (isFile(candidate)) return candidate;
    }
    return null;
  }

  if (!envPath) return null;
  for (const rawDir of envPath.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const candidate of candidatesFor(dir, program)) {
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

export interface ExecProbeResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut?: boolean;
}

export type ProbeCommandRunner = (
  program: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
  signal?: AbortSignal,
  timeoutMs?: number,
) => Promise<ExecProbeResult | null>;

function defaultRunProbeCommand(
  program: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
  signal?: AbortSignal,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<ExecProbeResult | null> {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(program, args, {
        env: env as NodeJS.ProcessEnv,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    let out = "";
    let err = "";
    const MAX_CAPTURE = 4096;
    const finish = (value: ExecProbeResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const killChild = (timedOut: boolean) => {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
      finish(timedOut ? { exitCode: null, stdout: out, stderr: err, timedOut: true } : null);
    };
    const onAbort = () => { killChild(false); };
    const timer = setTimeout(() => { killChild(true); }, Math.max(1, timeoutMs));
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (chunk: Buffer) => {
      if (out.length < MAX_CAPTURE) out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (err.length < MAX_CAPTURE) err += chunk.toString("utf8");
    });
    child.on("error", () => finish(null));
    child.on("close", code => finish({ exitCode: code, stdout: out, stderr: err }));
  });
}

function extractVersion(stdout: string, stderr: string): string | null {
  const combined = `${stdout}\n${stderr}`;
  for (const line of combined.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = VERSION_NUMBER_RE.exec(trimmed);
    if (match?.[1]) return match[1];
  }
  return null;
}

interface ProbeSpec {
  readonly id: string;
  readonly name: string;
  readonly program: string;
  readonly args: readonly string[];
  readonly argsHint?: readonly string[];
  readonly versionRequired?: boolean;
  readonly outputPattern?: RegExp;
}

interface SingleProbeOutcome {
  readonly runtime: DetectedRuntime | null;
  readonly timedOut: boolean;
}

async function runSingleProbe(
  spec: ProbeSpec,
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  runner: ProbeCommandRunner,
  resolveExec: (program: string) => string | null,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<SingleProbeOutcome> {
  if (signal?.aborted) return { runtime: null, timedOut: false };
  const resolved = resolveExec(spec.program);
  if (!resolved) return { runtime: null, timedOut: false };
  // Never spawn the Windows Microsoft Store AppExecLink stub (which exits 9009 or opens Store).
  if (platform === "win32" && isWindowsStoreStub(resolved)) return { runtime: null, timedOut: false };

  const outcome = await runner(spec.program, spec.args, env, signal, timeoutMs);
  if (outcome?.timedOut) return { runtime: null, timedOut: true };
  if (!outcome || outcome.exitCode !== 0) return { runtime: null, timedOut: false };
  const combined = `${outcome.stdout}\n${outcome.stderr}`;
  if (spec.outputPattern && !spec.outputPattern.test(combined)) return { runtime: null, timedOut: false };

  const version = extractVersion(outcome.stdout, outcome.stderr);
  if (spec.versionRequired !== false && !version) return { runtime: null, timedOut: false };
  return {
    runtime: Object.freeze({
      id: spec.id,
      name: spec.name,
      program: spec.program,
      ...(spec.argsHint ? { argsHint: Object.freeze([...spec.argsHint]) } : {}),
      version: version ?? "available",
    }),
    timedOut: false,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(Array.from({ length: limit }, runWorker));
  return results;
}

export interface ProbeRuntimesOptions {
  extraPath?: string;
  signal?: AbortSignal;
  baseEnv?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  runner?: ProbeCommandRunner;
  resolveExec?: (program: string, env: Record<string, string | undefined>, platform: NodeJS.Platform) => string | null;
  now?: () => Date;
  timeoutMs?: number;
  concurrency?: number;
}

/**
 * Probe installed compilers and interpreters with bounded concurrency using the exact scrubbed runner environment.
 * Read-only, platform-tuned timeout per binary (4s Windows / 2s POSIX), and Windows Store alias safe.
 */
export async function probeRuntimes(options: ProbeRuntimesOptions = {}): Promise<RuntimeProbeReport> {
  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? probeTimeoutForPlatform(platform);
  const concurrency = options.concurrency ?? (platform === "win32" ? 4 : 8);
  const env = buildSafeRunnerEnv({
    baseEnv: options.baseEnv,
    extraPath: options.extraPath,
    platform,
  });
  const runner = options.runner ?? defaultRunProbeCommand;
  const resolveExec = (program: string) =>
    options.resolveExec
      ? options.resolveExec(program, env, platform)
      : resolveExecutableOnPath(program, env.PATH, platform, env.PATHEXT);

  const pythonCandidates: ProbeSpec[] = platform === "win32"
    ? [
        { id: "python", name: "Python", program: "python", args: ["--version"], outputPattern: /Python\s+\d/i },
        { id: "python", name: "Python", program: "py", args: ["-3", "--version"], argsHint: ["-3"], outputPattern: /Python\s+\d/i },
        { id: "python", name: "Python", program: "python3", args: ["--version"], outputPattern: /Python\s+\d/i },
      ]
    : [
        { id: "python", name: "Python", program: "python3", args: ["--version"], outputPattern: /Python\s+\d/i },
        { id: "python", name: "Python", program: "python", args: ["--version"], outputPattern: /Python\s+\d/i },
      ];

  const otherSpecs: ProbeSpec[] = [
    { id: "node", name: "Node.js", program: "node", args: ["--version"] },
    { id: "gcc", name: "GCC", program: "gcc", args: ["--version"] },
    { id: "g++", name: "G++", program: "g++", args: ["--version"] },
    { id: "clang", name: "Clang", program: "clang", args: ["--version"] },
    { id: "clang++", name: "Clang++", program: "clang++", args: ["--version"] },
    { id: "javac", name: "Java", program: "javac", args: ["-version"] },
    { id: "rustc", name: "Rust", program: "rustc", args: ["--version"] },
    { id: "go", name: "Go", program: "go", args: ["version"] },
    { id: "sh", name: "Shell", program: "sh", args: ["-c", "exit 0"], versionRequired: false },
  ];

  const allSpecs = [...pythonCandidates, ...otherSpecs];
  const allOutcomes = await mapWithConcurrency(
    allSpecs,
    concurrency,
    spec => runSingleProbe(spec, env, platform, runner, resolveExec, timeoutMs, options.signal),
  );

  const pythonOutcomes = allOutcomes.slice(0, pythonCandidates.length);
  const otherOutcomes = allOutcomes.slice(pythonCandidates.length);

  let timedOutCount = 0;
  for (const item of allOutcomes) {
    if (item.timedOut) timedOutCount++;
  }

  const detected: DetectedRuntime[] = [];
  const firstPython = pythonOutcomes.find(item => item.runtime !== null)?.runtime ?? null;
  // Deterministic ordering: Node.js, Python, then compilers/toolchains.
  const nodeResult = otherOutcomes[0]?.runtime ?? null;
  if (nodeResult) detected.push(nodeResult);
  if (firstPython) detected.push(firstPython);
  for (let i = 1; i < otherOutcomes.length; i++) {
    const item = otherOutcomes[i]?.runtime ?? null;
    if (item) detected.push(item);
  }

  return Object.freeze({
    platform,
    probedAt: (options.now ? options.now() : new Date()).toISOString(),
    runtimes: Object.freeze(detected),
    ...(timedOutCount > 0 ? { timedOutCount } : {}),
  });
}

/** Deterministic cache key covering platform, arch, and effective runner PATH. */
export function computeProbeCacheKey(options: {
  platform?: NodeJS.Platform;
  arch?: string;
  baseEnv?: Record<string, string | undefined>;
  extraPath?: string;
} = {}): string {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const env = buildSafeRunnerEnv({
    baseEnv: options.baseEnv,
    extraPath: options.extraPath,
    platform,
  });
  return createHash("sha256")
    .update(`${platform}\0${arch}\0${env.PATH ?? ""}\0${options.extraPath ?? ""}`)
    .digest("hex");
}

function isDetectedRuntime(value: unknown): value is DetectedRuntime {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (
    typeof item.id !== "string" ||
    typeof item.name !== "string" ||
    typeof item.program !== "string" ||
    typeof item.version !== "string"
  ) {
    return false;
  }
  if (
    item.argsHint !== undefined &&
    (!Array.isArray(item.argsHint) || !item.argsHint.every(arg => typeof arg === "string"))
  ) {
    return false;
  }
  return true;
}

/** Read a persisted last-known-good non-empty probe report when cache key and TTL match. */
export function readCachedProbeReport(
  cacheFile: string | undefined,
  expectedKey: string,
  options: { now?: () => number; maxAgeMs?: number } = {},
): RuntimeProbeReport | null {
  if (!cacheFile) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || raw.key !== expectedKey) return null;
    const report = raw.report as Record<string, unknown> | undefined;
    if (
      !report ||
      typeof report !== "object" ||
      typeof report.platform !== "string" ||
      typeof report.probedAt !== "string" ||
      !Array.isArray(report.runtimes) ||
      report.runtimes.length === 0 ||
      !report.runtimes.every(isDetectedRuntime)
    ) {
      return null;
    }
    const probedMs = Date.parse(report.probedAt);
    const nowMs = options.now ? options.now() : Date.now();
    const maxAgeMs = options.maxAgeMs ?? PROBE_CACHE_TTL_MS;
    if (!Number.isFinite(probedMs) || nowMs - probedMs > maxAgeMs) return null;
    return Object.freeze({
      platform: report.platform as NodeJS.Platform,
      probedAt: report.probedAt,
      runtimes: Object.freeze(
        report.runtimes.map(rt =>
          Object.freeze({
            id: rt.id,
            name: rt.name,
            program: rt.program,
            ...(rt.argsHint ? { argsHint: Object.freeze([...rt.argsHint]) } : {}),
            version: rt.version,
          }),
        ),
      ),
    });
  } catch {
    return null;
  }
}

/** Atomically persist a non-empty probe report for 0 ms frame-0 warm startup on subsequent launches. */
export function writeCachedProbeReport(
  dataDirectory: string,
  cacheFile: string,
  key: string,
  report: RuntimeProbeReport,
): void {
  if (report.runtimes.length === 0) return;
  fs.mkdirSync(dataDirectory, { recursive: true });
  const temporary = path.join(dataDirectory, `.runtime-probe-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify({ key, report }) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, cacheFile);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function platformDisplayName(platform: NodeJS.Platform): string {
  if (platform === "win32") return "Windows";
  if (platform === "darwin") return "macOS";
  if (platform === "linux") return "Linux";
  return platform;
}

function isUnknownDueToTimeout(report: RuntimeProbeReport | null): boolean {
  return report !== null && report.runtimes.length === 0 && (report.timedOutCount ?? 0) > 0;
}

/** Deterministic preferred-language directive projected from persisted settings + optional live probe report. */
export function formatPreferredLanguageLine(
  preferredLanguage: CodingLanguagePreference,
  report: RuntimeProbeReport | null,
): string {
  const effectiveReport = isUnknownDueToTimeout(report) ? null : report;
  if (preferredLanguage === "ask") {
    const detected = effectiveReport ? availableLanguagesFromReport(effectiveReport) : [];
    return detected.length > 0
      ? "Preferred language: Ask — ask once via ask_user_question offering detected languages above if unstated."
      : "Preferred language: Ask — ask once via ask_user_question before posing if unstated.";
  }
  if (preferredLanguage === "auto") {
    return effectiveReport && effectiveReport.runtimes.length > 0
      ? "Preferred language: Auto — pick the best fit from detected local runtimes without asking."
      : "Preferred language: Auto — pick the best fit for the topic without asking.";
  }
  const label = languageDisplayLabel(preferredLanguage);
  if (!effectiveReport) {
    return `Preferred language: ${label} (use unless learner requests otherwise).`;
  }
  const matched = availableLanguagesFromReport(effectiveReport).find(option => option.id === preferredLanguage);
  if (matched) {
    return `Preferred language: ${label} (${matched.runtimeInvocation}; use unless learner requests otherwise).`;
  }
  return `Preferred language: ${label} (NOT detected on PATH — ask via ask_user_question whether to use an installed runtime or add PATH in Settings → Coding questions).`;
}

/** Deterministic OS/runtime + preferred-language truth header appended to teacher/practice instructions. */
export function formatRuntimeEnvironmentLine(
  report: RuntimeProbeReport | null,
  preferredLanguage?: CodingLanguagePreference,
  fallbackPlatform: NodeJS.Platform = process.platform,
): string {
  const prefLine =
    preferredLanguage !== undefined ? formatPreferredLanguageLine(preferredLanguage, report) : null;
  if (!report) {
    const osName = platformDisplayName(fallbackPlatform);
    const pendingLine = `Host: ${osName}. Local runtime discovery pending — use standard PATH executables.`;
    return prefLine ? `${pendingLine}\n${prefLine}` : pendingLine;
  }
  const osName = platformDisplayName(report.platform);
  const envLine =
    report.runtimes.length === 0 && (report.timedOutCount ?? 0) > 0
      ? `Host: ${osName}. Runtime probe timed out (unknown) — use standard PATH executables or ask.`
      : report.runtimes.length === 0
        ? `Host: ${osName}. No common local runtimes detected on PATH (configure in Settings → Coding questions).`
        : `Host: ${osName}. Detected local runtimes: ${report.runtimes
            .map(runtime => {
              const invocation = formatRuntimeInvocation(runtime);
              const label = runtime.version === "available" ? runtime.name : `${runtime.name} ${runtime.version}`;
              return `${label} (${invocation})`;
            })
            .join(", ")}.`;
  return prefLine ? `${envLine}\n${prefLine}` : envLine;
}
