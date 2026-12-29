import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import type { PluginBackendContext } from "learnharness-plugin-api";
import {
  buildPracticeInstructions,
  buildTeacherInstructions,
  definition,
  problemDefinition,
  readLanguage,
  readTests,
} from "./contract.ts";
import { sweepOrphanWorkspaces } from "./housekeeping.ts";
import {
  computeProbeCacheKey,
  formatRuntimeEnvironmentLine,
  probeRuntimes,
  readCachedProbeReport,
  writeCachedProbeReport,
  type RuntimeProbeReport,
} from "./runtime-probe.ts";
import { runTests } from "./runner.ts";
import {
  DEFAULT_SETTINGS,
  parseDefaultWorkspaceChange,
  parseExtraPathChange,
  parsePreferredLanguageChange,
  parseSettings,
  type CodingSettings,
} from "./settings.ts";

function readSettingsFromDisk(file: string | undefined): CodingSettings {
  if (!file) return { ...DEFAULT_SETTINGS };
  try {
    return parseSettings(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettingsAtomically(dataDirectory: string, file: string, next: CodingSettings): void {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const temporary = path.join(dataDirectory, `.settings-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(next) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

const EMPTY_PROBE_RETRY_COOLDOWN_MS = 5_000;

export function activate(ctx: PluginBackendContext): () => void {
  const settingsFile = ctx.dataDirectory ? path.join(ctx.dataDirectory, "settings.json") : undefined;
  const probeCacheFile = ctx.dataDirectory ? path.join(ctx.dataDirectory, "runtime-probe-cache.json") : undefined;
  let settings: CodingSettings = readSettingsFromDisk(settingsFile);
  let disposed = false;
  const internalAbort = new AbortController();
  const isAborted = () => disposed || internalAbort.signal.aborted || Boolean(ctx.signal?.aborted);
  const combinedSignal = () =>
    ctx.signal ? AbortSignal.any([ctx.signal, internalAbort.signal]) : internalAbort.signal;

  const assertActive = () => {
    if (isAborted()) throw new Error("Coding questions plugin is disabled.");
  };

  // Synchronous frame-0 registrations (0 ms startup cost).
  const unregisterQuestion = ctx.registerQuestionType({
    ...definition,
    gradeAnswer(context) {
      if (typeof context.answer !== "string") throw new Error("Coding answers must be strings.");
      return runTests({
        dataDirectory: ctx.dataDirectory,
        questionId: context.questionId,
        answer: context.answer,
        language: readLanguage(context.input.payload),
        tests: readTests(context.input.payload),
        extraPath: settings.extraPath,
        signal: context.signal,
      });
    },
  });
  const unregisterProblem = ctx.registerProblemType({
    ...problemDefinition,
    processSubmission(context) {
      if (typeof context.submission !== "string") throw new Error("Coding submissions must be strings.");
      return runTests({
        dataDirectory: ctx.dataDirectory,
        questionId: context.problemId,
        answer: context.submission,
        language: readLanguage(context.input.payload),
        tests: readTests(context.input.payload),
        extraPath: settings.extraPath,
        signal: context.signal,
      });
    },
  });

  // Load warm disk-cached last-known-good probe report synchronously (0 ms) so boot #2+
  // gets KV-cache-stable runtime truth on frame 0 without mid-session prompt mutation.
  let cachedReport: RuntimeProbeReport | null = readCachedProbeReport(
    probeCacheFile,
    computeProbeCacheKey({ extraPath: settings.extraPath }),
  );
  let lastEmptyProbeAt = 0;
  let activeProbe: Promise<RuntimeProbeReport> | null = null;
  let probeGeneration = 0;

  let lastRuntimeHeader: string = formatRuntimeEnvironmentLine(cachedReport, settings.preferredLanguage);
  let unregisterPracticeInstructions = ctx.registerInstructions({
    agents: ["practice"],
    text: buildPracticeInstructions(lastRuntimeHeader),
  });
  let unregisterTeacherInstructions = ctx.registerInstructions({
    agents: ["teacher"],
    text: buildTeacherInstructions(lastRuntimeHeader),
  });

  const syncInstructions = () => {
    if (isAborted()) return;
    const header = formatRuntimeEnvironmentLine(cachedReport, settings.preferredLanguage);
    if (header === lastRuntimeHeader) return;
    const prevTeacher = unregisterTeacherInstructions;
    const prevPractice = unregisterPracticeInstructions;
    let nextPractice: (() => void) | undefined;
    let nextTeacher: (() => void) | undefined;
    try {
      // Register replacements BEFORE unregistering previous handles so a transient failure
      // can never leave the plugin with zero registered instructions.
      nextPractice = ctx.registerInstructions({
        agents: ["practice"],
        text: buildPracticeInstructions(header),
      });
      nextTeacher = ctx.registerInstructions({
        agents: ["teacher"],
        text: buildTeacherInstructions(header),
      });
      unregisterPracticeInstructions = nextPractice;
      unregisterTeacherInstructions = nextTeacher;
      lastRuntimeHeader = header;
    } catch (error) {
      try { nextTeacher?.(); } catch { /* ignore */ }
      try { nextPractice?.(); } catch { /* ignore */ }
      if (!isAborted()) {
        console.warn("[coding-questions] Failed to refresh agent instructions:", error);
      }
      return;
    }
    try { prevTeacher(); } catch { /* ignore */ }
    try { prevPractice(); } catch { /* ignore */ }
  };

  const emitSafe = (topic: string, data: unknown) => {
    if (isAborted()) return;
    try {
      ctx.events?.emit(topic, data);
    } catch {
      // Notifications are best-effort live hints.
    }
  };

  const isHealthyCachedReport = (report: RuntimeProbeReport | null): report is RuntimeProbeReport =>
    report !== null && report.runtimes.length > 0 && (report.timedOutCount ?? 0) === 0;

  const refreshProbe = (force: boolean, options?: { backgroundVerify?: boolean }): Promise<RuntimeProbeReport> => {
    const backgroundVerify = options?.backgroundVerify === true;
    if (!force && !backgroundVerify && isHealthyCachedReport(cachedReport)) return Promise.resolve(cachedReport);
    if (!force && activeProbe) return activeProbe;
    if (!force && !backgroundVerify && cachedReport && Date.now() - lastEmptyProbeAt < EMPTY_PROBE_RETRY_COOLDOWN_MS) {
      return Promise.resolve(cachedReport);
    }
    const generation = ++probeGeneration;
    const extraPath = settings.extraPath;
    const cacheKey = computeProbeCacheKey({ extraPath });
    const task = probeRuntimes({ extraPath, signal: combinedSignal() }).then(report => {
      if (generation === probeGeneration && !isAborted()) {
        if (report.runtimes.length > 0) {
          cachedReport = report;
          lastEmptyProbeAt = 0;
          if (ctx.dataDirectory && probeCacheFile) {
            try {
              writeCachedProbeReport(ctx.dataDirectory, probeCacheFile, cacheKey, report);
            } catch { /* disk cache is best-effort */ }
          }
        } else {
          lastEmptyProbeAt = Date.now();
          const hadTimeout = (report.timedOutCount ?? 0) > 0;
          // Never overwrite a previously known-good report on a background verification or a timed-out probe.
          if (cachedReport === null || (force && !backgroundVerify && !hadTimeout)) {
            cachedReport = report;
          }
        }
        // Phase 2B C-2 (KV-cache stability): when verifying a warm disk cache in the
        // background, persist the refreshed report for future sessions but never mutate
        // live agent instructions mid-session (which would invalidate active prompt caches).
        if (!backgroundVerify) {
          syncInstructions();
        }
        emitSafe("runtimes-changed", cachedReport ?? report);
      }
      return cachedReport ?? report;
    }).finally(() => {
      if (activeProbe === task) activeProbe = null;
    });
    activeProbe = task;
    return task;
  };

  const unregisterHandles: Array<() => void> = [];
  if (typeof ctx.registerBeforeTurn === "function") {
    unregisterHandles.push(
      ctx.registerBeforeTurn(async (turnSignal) => {
        if (isAborted() || turnSignal.aborted) return;
        if (isHealthyCachedReport(cachedReport)) return;
        const pending = activeProbe ?? refreshProbe(false);
        await new Promise<void>(resolve => {
          if (turnSignal.aborted) { resolve(); return; }
          const onAbort = () => resolve();
          turnSignal.addEventListener("abort", onAbort, { once: true });
          void pending.finally(() => {
            turnSignal.removeEventListener("abort", onAbort);
            resolve();
          });
        });
      }),
    );
  }
  if (typeof ctx.handle === "function") {
    unregisterHandles.push(
      ctx.handle("get-settings", () => {
        assertActive();
        return { ...settings };
      }),
    );
    unregisterHandles.push(
      ctx.handle("set-extra-path", input => {
        assertActive();
        const extraPath = parseExtraPathChange(input);
        if (extraPath === settings.extraPath) return { ...settings };
        if (settings.revision === Number.MAX_SAFE_INTEGER) {
          throw new Error("Settings revision limit reached.");
        }
        const next: CodingSettings = Object.freeze({
          ...settings,
          revision: settings.revision + 1,
          extraPath,
        });
        if (ctx.dataDirectory && settingsFile) {
          writeSettingsAtomically(ctx.dataDirectory, settingsFile, next);
        }
        settings = next;
        cachedReport = null;
        emitSafe("settings-changed", { ...settings });
        void refreshProbe(true).catch(() => {});
        return { ...settings };
      }),
    );
    unregisterHandles.push(
      ctx.handle("set-default-workspace", input => {
        assertActive();
        const defaultWorkspace = parseDefaultWorkspaceChange(input);
        if (defaultWorkspace === settings.defaultWorkspace) return { ...settings };
        if (settings.revision === Number.MAX_SAFE_INTEGER) {
          throw new Error("Settings revision limit reached.");
        }
        const next: CodingSettings = Object.freeze({
          ...settings,
          revision: settings.revision + 1,
          defaultWorkspace,
        });
        if (ctx.dataDirectory && settingsFile) {
          writeSettingsAtomically(ctx.dataDirectory, settingsFile, next);
        }
        settings = next;
        emitSafe("settings-changed", { ...settings });
        return { ...settings };
      }),
    );
    unregisterHandles.push(
      ctx.handle("set-preferred-language", input => {
        assertActive();
        const preferredLanguage = parsePreferredLanguageChange(input);
        if (preferredLanguage === settings.preferredLanguage) return { ...settings };
        if (settings.revision === Number.MAX_SAFE_INTEGER) {
          throw new Error("Settings revision limit reached.");
        }
        const next: CodingSettings = Object.freeze({
          ...settings,
          revision: settings.revision + 1,
          preferredLanguage,
        });
        if (ctx.dataDirectory && settingsFile) {
          writeSettingsAtomically(ctx.dataDirectory, settingsFile, next);
        }
        settings = next;
        emitSafe("settings-changed", { ...settings });
        syncInstructions();
        return { ...settings };
      }),
    );
    unregisterHandles.push(
      ctx.handle("probe-runtimes", input => {
        assertActive();
        const refresh =
          input !== null &&
          typeof input === "object" &&
          !Array.isArray(input) &&
          (input as { refresh?: unknown }).refresh === true;
        return refreshProbe(refresh);
      }),
    );
  }

  // Non-blocking background startup work: orphan housekeeping (> 5 min) + runtime discovery.
  if (ctx.dataDirectory) {
    void sweepOrphanWorkspaces(ctx.dataDirectory, { signal: combinedSignal() }).catch(() => {});
  }
  // Defer startup probe by one microtask so synchronous-teardown tests abort before spawning;
  // quietly verify warm disk cache in the background without clobbering it on transient timeouts.
  queueMicrotask(() => {
    if (!isAborted()) {
      void refreshProbe(false, { backgroundVerify: cachedReport !== null }).catch(() => {});
    }
  });

  return () => {
    if (disposed) return;
    disposed = true;
    internalAbort.abort();
    for (const off of unregisterHandles.splice(0).reverse()) {
      try { off(); } catch { /* ignore */ }
    }
    try { unregisterTeacherInstructions(); }
    finally {
      try { unregisterPracticeInstructions(); }
      finally {
        try { unregisterProblem(); }
        finally { unregisterQuestion(); }
      }
    }
  };
}
