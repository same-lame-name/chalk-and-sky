import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { splitExtraPathEntries } from "./settings.ts";
import type { CodingTestResult, CodingTests } from "./test-result.ts";

const TIMEOUT_MS = 30_000;
const OUTPUT_LIMIT = 64 * 1024;

const LANGUAGE_TO_FILENAME: Readonly<Record<string, string>> = Object.freeze({
  cpp: "solution.cpp",
  "c++": "solution.cpp",
  cxx: "solution.cpp",
  cc: "solution.cpp",
  c: "solution.c",
  py: "solution.py",
  python: "solution.py",
  python3: "solution.py",
  ts: "solution.ts",
  typescript: "solution.ts",
  tsx: "solution.tsx",
  js: "solution.js",
  javascript: "solution.js",
  node: "solution.js",
  mjs: "solution.js",
  cjs: "solution.js",
  jsx: "solution.jsx",
  rs: "solution.rs",
  rust: "solution.rs",
  go: "solution.go",
  golang: "solution.go",
  rb: "solution.rb",
  ruby: "solution.rb",
  sh: "solution.sh",
  bash: "solution.sh",
  zsh: "solution.sh",
  shell: "solution.sh",
  cs: "solution.cs",
  csharp: "solution.cs",
  "c#": "solution.cs",
  kt: "solution.kt",
  kotlin: "solution.kt",
  sql: "solution.sql",
});

const JAVA_PUBLIC_TYPE_RE =
  /\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*(?:class|interface|record|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\b/;
const SAFE_JAVA_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const WINDOWS_RESERVED_BASENAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/** Strip Java comments and string/char literals in one linear pass so public type extraction ignores commented/quoted text. */
function stripJavaCommentsAndStrings(code: string): string {
  let out = "";
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i]!;
    const next = i + 1 < n ? code[i + 1] : "";
    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && code[i] !== "\n") i++;
      out += " ";
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
      i = i + 1 < n ? i + 2 : n;
      out += " ";
      continue;
    }
    // Text block """..."""
    if (ch === "\"" && next === "\"" && code[i + 2] === "\"") {
      i += 3;
      while (i < n) {
        if (code[i] === "\\") { i += 2; continue; }
        if (code[i] === "\"" && code[i + 1] === "\"" && code[i + 2] === "\"") { i += 3; break; }
        i++;
      }
      out += " ";
      continue;
    }
    // String or char literal
    if (ch === "\"" || ch === "'") {
      const quote = ch;
      i++;
      while (i < n) {
        if (code[i] === "\\") { i += 2; continue; }
        if (code[i] === quote) { i++; break; }
        if (code[i] === "\n") break;
        i++;
      }
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Derive a safe, extension-matched canonical submission filename from `payload.language`
 * (and `code` for Java public top-level types). Returns `null` for unknown/empty languages
 * so only `answer.txt` is written.
 */
export function submissionFilenameForLanguage(language?: string, code?: string): string | null {
  if (typeof language !== "string") return null;
  const normalized = language.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "java") {
    if (typeof code === "string" && code.length > 0) {
      const stripped = stripJavaCommentsAndStrings(code);
      const match = JAVA_PUBLIC_TYPE_RE.exec(stripped);
      const typeName = match?.[1];
      if (
        typeName &&
        SAFE_JAVA_IDENTIFIER_RE.test(typeName) &&
        !WINDOWS_RESERVED_BASENAME_RE.test(typeName) &&
        typeName.toLowerCase() !== "answer"
      ) {
        return `${typeName}.java`;
      }
    }
    return "Main.java";
  }
  return Object.hasOwn(LANGUAGE_TO_FILENAME, normalized) ? LANGUAGE_TO_FILENAME[normalized]! : null;
}

/** Exact OS + developer toolchain env keys permitted in local test child processes (normalized uppercase). */
const ALLOWED_ENV_KEYS = new Set([
  // OS, shell, temp & user home
  "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC",
  "PATHEXT", "OS", "TEMP", "TMP", "TMPDIR", "HOMEDRIVE", "HOMEPATH", "APPDATA",
  "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PROGRAMDATA",
  "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "PUBLIC", "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "LANG", "LANGUAGE", "TERM",
  "COLORTERM", "TZ", "SHELL", "USER", "LOGNAME", "USERNAME", "USERDOMAIN", "COMPUTERNAME",
  // Developer toolchains (Rust, Go, Java, Python, Node, C/C++, MSVC, Xcode)
  "CARGO_HOME", "RUSTUP_HOME", "RUSTUP_TOOLCHAIN", "GOPATH", "GOROOT", "GOMODCACHE",
  "GOCACHE", "JAVA_HOME", "JDK_HOME", "JRE_HOME", "PYENV_ROOT", "PYENV_VERSION",
  "VIRTUAL_ENV", "NODE_PATH", "CC", "CXX", "CFLAGS", "CXXFLAGS", "CPPFLAGS", "LDFLAGS",
  "INCLUDE", "LIB", "LIBPATH", "VCINSTALLDIR", "VCTOOLSINSTALLDIR", "UCRTVERSION",
  "WINDOWSSDKDIR", "WINDOWSSDKVERSION", "SDKROOT", "DEVELOPER_DIR", "CPATH",
  "LIBRARY_PATH", "PKG_CONFIG_PATH", "MSYSTEM", "MINGW_PREFIX",
]);

/** Allowed toolchain/locale env prefixes (matched against uppercase key). */
const ALLOWED_ENV_PREFIX_RE = /^(?:LC_|XDG_|CONDA_|PYTHON|NVM_|HOMEBREW_|NIX_|VS\d|VSCMD_|DOTNET_|RUBY|RBENV_|GEM_|PERL|PHP|R_HOME|JULIA_)/;

/** Fail-closed secret guard applied AFTER allowlist matching so credentials never leak. */
const SECRET_ENV_KEY_RE = /(?:KEY|SECRET|TOKEN|PASS|CREDENTIAL|AUTH|PRIVATE|COOKIE|DSN)/i;
const HOST_ENV_PREFIX_RE = /^(?:LH_|ELECTRON_)/i;

export interface BuildSafeRunnerEnvOptions {
  baseEnv?: Record<string, string | undefined>;
  extraPath?: string;
  platform?: NodeJS.Platform;
  /** Injectable directory existence check (defaults to `fs.existsSync`) for hermetic tests. */
  dirExists?: (dir: string) => boolean;
}

function macFallbackDirs(home: string | undefined): string[] {
  const dirs = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin"];
  if (home) {
    dirs.push(path.posix.join(home, ".cargo", "bin"), path.posix.join(home, "go", "bin"));
  }
  return dirs;
}

/**
 * Build a minimal, secret-scrubbed environment for local test and runtime-probe child processes:
 *  1. Copies ONLY OS + developer toolchain allowlisted variables.
 *  2. Enforces a secondary fail-closed regex reject on any secret/host key name.
 *  3. Normalizes Windows case-variant `Path`/`PATH` collisions into one canonical `PATH` key.
 *  4. Prepends user-configured `extraPath` directories and (on macOS) appends missing standard dirs.
 */
export function buildSafeRunnerEnv(options: BuildSafeRunnerEnvOptions = {}): Record<string, string | undefined> {
  const baseEnv = options.baseEnv ?? process.env;
  const platform = options.platform ?? process.platform;
  const delimiter: ";" | ":" = platform === "win32" ? ";" : ":";
  const dirExists = options.dirExists ?? (dir => {
    try { return fs.statSync(dir).isDirectory(); }
    catch { return false; }
  });

  const env: Record<string, string | undefined> = {};
  let rawPath: string | undefined;

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (HOST_ENV_PREFIX_RE.test(key) || SECRET_ENV_KEY_RE.test(key)) continue;
    const upper = key.toUpperCase();
    if (upper === "PATH") {
      // On Windows, collapse mixed-case Path/PATH variants into a single canonical PATH key.
      rawPath = rawPath === undefined ? value : `${rawPath}${delimiter}${value}`;
      continue;
    }
    if (ALLOWED_ENV_KEYS.has(upper) || ALLOWED_ENV_PREFIX_RE.test(upper)) {
      env[key] = value;
    }
  }

  const extraEntries = options.extraPath ? splitExtraPathEntries(options.extraPath, delimiter) : [];
  const baseEntries = rawPath !== undefined ? rawPath.split(delimiter).filter(Boolean) : [];
  const macEntries: string[] = [];
  if (platform === "darwin") {
    const existingSet = new Set([...extraEntries, ...baseEntries]);
    for (const dir of macFallbackDirs(env.HOME)) {
      if (!existingSet.has(dir) && dirExists(dir)) macEntries.push(dir);
    }
  }

  if (extraEntries.length > 0 || macEntries.length > 0) {
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const entry of [...extraEntries, ...baseEntries, ...macEntries]) {
      const dedupeKey = platform === "win32" ? entry.toLowerCase() : entry;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      combined.push(entry);
    }
    env.PATH = combined.join(delimiter);
  } else if (rawPath !== undefined) {
    env.PATH = rawPath;
  }

  return env;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Test run aborted", "AbortError");
}

function capture() {
  const bytes = Buffer.alloc(OUTPUT_LIMIT);
  let length = 0;
  let truncated = false;
  return {
    append(chunk: Buffer) {
      const remaining = OUTPUT_LIMIT - length;
      const count = Math.min(remaining, chunk.length);
      chunk.copy(bytes, length, 0, count);
      length += count;
      if (chunk.length > remaining) truncated = true;
    },
    text() {
      let end = length;
      if (truncated && end > 0) {
        // A byte cap can split a valid UTF-8 character. Do not turn its
        // incomplete prefix into a replacement character (which adds bytes).
        let start = end - 1;
        while (start > 0 && (bytes[start]! & 0xc0) === 0x80) start--;
        const lead = bytes[start]!;
        const width = lead >= 0xf0 && lead <= 0xf4 ? 4
          : lead >= 0xe0 && lead <= 0xef ? 3
          : lead >= 0xc2 && lead <= 0xdf ? 2 : 1;
        if (end - start < width) end = start;
      }
      return bytes.subarray(0, end).toString("utf8");
    },
    truncated: () => truncated,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function observeProcess(
  cwd: string,
  tests: CodingTests,
  extraPath?: string,
  signal?: AbortSignal,
): Promise<CodingTestResult> {
  checkAbort(signal);
  const stdout = capture();
  const stderr = capture();
  const result = (status: CodingTestResult["status"], exitCode: number | null, message?: string): CodingTestResult => ({
    status, exitCode, stdout: stdout.text(), stderr: stderr.text(),
    stdoutTruncated: stdout.truncated(), stderrTruncated: stderr.truncated(),
    ...(message === undefined ? {} : { message }),
  });

  let child;
  try {
    const childEnv = buildSafeRunnerEnv({ extraPath }) as NodeJS.ProcessEnv;
    child = spawn(tests.program, tests.args, {
      cwd,
      env: childEnv,
      shell: false,
      windowsHide: true,
      // A separate POSIX process group lets us kill descendants even when the
      // driver exits first and its descendants still hold our output pipes.
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    checkAbort(signal);
    return result("error", null, `Could not launch test process: ${errorMessage(error)}`);
  }

  return new Promise<CodingTestResult>((resolve, reject) => {
    let timedOut = false;
    let launchError: Error | undefined;
    let rootExited = false;
    let pipesClosed = false;
    let finishing = false;
    let exitCode: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let termination: Promise<void> | undefined;
    const terminate = (): Promise<void> => {
      if (termination) return termination;
      if (child.pid === undefined) return Promise.resolve();
      if (process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); }
        catch { /* The group may already be gone or have escaped. */ }
        if (!rootExited) child.kill("SIGKILL");
        termination = Promise.resolve();
      } else {
        // Best effort on Windows: taskkill cannot recover a process tree after
        // its root has already exited. POSIX group cleanup is stronger.
        termination = new Promise<void>((done) => {
          const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, shell: false });
          killer.on("error", () => { child.kill("SIGKILL"); });
          killer.on("close", () => { child.kill("SIGKILL"); done(); });
        });
      }
      return termination;
    };
    const finalize = () => {
      // On deadline/cancellation, pipe EOF is not an authority to wait on:
      // an escaped descendant can retain inherited descriptors indefinitely.
      if (finishing || !rootExited || (!pipesClosed && !timedOut && !signal?.aborted)) return;
      finishing = true;
      clearTimeout(timer);
      void (async () => {
        try {
          await terminate();
          checkAbort(signal);
          if (timedOut) resolve(result("error", exitCode, "Test process exceeded the 30 second timeout"));
          else if (launchError) resolve(result("error", null, `Could not launch test process: ${launchError.message}`));
          else if (exitSignal !== null) resolve(result("error", exitCode, `Test process terminated by signal ${exitSignal}`));
          else if (exitCode === null) resolve(result("error", null, "Test process exited without an exit code"));
          else resolve(result(exitCode === 0 ? "passed" : "failed", exitCode));
        } catch (error) { reject(error); }
        finally { signal?.removeEventListener("abort", onAbort); }
      })();
    };
    const stop = () => {
      void terminate();
      // We can only kill our group/tree best-effort, not processes that create
      // another session. Release our handles even if those processes survive.
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      finalize();
    };
    const onAbort = () => { stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, TIMEOUT_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { stdout.append(chunk); });
    child.stderr.on("data", (chunk: Buffer) => { stderr.append(chunk); });
    // A driver is allowed to stop reading stdin (and still return a valid exit
    // status). In particular, EPIPE must not become an unhandled stream error.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      launchError = error;
      if (child.pid === undefined) rootExited = true;
      void terminate();
      finalize();
    });
    child.on("exit", (code, observedSignal) => {
      rootExited = true;
      exitCode = code;
      exitSignal = observedSignal;
      void terminate();
      finalize();
    });
    child.on("close", (code, observedSignal) => {
      if (!rootExited) {
        rootExited = true;
        exitCode = code;
        exitSignal = observedSignal;
      }
      pipesClosed = true;
      finalize();
    });
    child.stdin.end(tests.code, "utf8");
    // Account for a signal that became aborted before listener registration.
    if (signal?.aborted) onAbort();
  });
}

/** Run the teacher's process recipe verbatim, writing exact learner bytes to answer.txt and (when known) solution.<ext>. */
export async function runTests({ dataDirectory, questionId, answer, language, tests, extraPath, signal }: {
  dataDirectory: string;
  questionId: string;
  answer: string;
  language?: string;
  tests: CodingTests;
  extraPath?: string;
  signal?: AbortSignal;
}): Promise<CodingTestResult> {
  checkAbort(signal);
  if (!questionId || questionId === "." || questionId === ".." || /[/\\\0]/u.test(questionId) || path.isAbsolute(questionId)) {
    throw new Error("questionId must be a single safe path segment");
  }
  const runsDirectory = path.resolve(dataDirectory, "test-runs");
  const questionDirectory = path.resolve(runsDirectory, questionId);
  if (path.dirname(questionDirectory) !== runsDirectory) {
    throw new Error("questionId must be a single safe path segment");
  }
  let workspace: string | undefined;
  try {
    await mkdir(questionDirectory, { recursive: true });
    checkAbort(signal);
    workspace = await mkdtemp(path.join(questionDirectory, "attempt-"));
    checkAbort(signal);
    const canonicalName = submissionFilenameForLanguage(language, answer);
    const writes: Array<Promise<void>> = [
      writeFile(path.join(workspace, "answer.txt"), answer, "utf8"),
    ];
    if (canonicalName && canonicalName !== "answer.txt") {
      writes.push(writeFile(path.join(workspace, canonicalName), answer, "utf8"));
    }
    await Promise.all(writes);
    checkAbort(signal);
    return await observeProcess(workspace, tests, extraPath, signal);
  } finally {
    try {
      // Remove only our own attempt-* workspace here; stale empty <id>/ parents
      // are swept by housekeeping.ts after the 5-minute grace window.
      if (workspace !== undefined) await rm(workspace, { recursive: true, force: true });
    } finally { checkAbort(signal); }
  }
}
