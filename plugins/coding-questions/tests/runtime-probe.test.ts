import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  availableLanguagesFromReport,
  computeProbeCacheKey,
  formatRuntimeEnvironmentLine,
  isWindowsStoreStub,
  languageDisplayLabel,
  probeRuntimes,
  probeTimeoutForPlatform,
  readCachedProbeReport,
  resolveExecutableOnPath,
  supportsNodeTypeStripping,
  writeCachedProbeReport,
  type ProbeCommandRunner,
  type RuntimeProbeReport,
} from "../src/runtime-probe.ts";

test("detects Windows Microsoft Store AppExecLink stubs cleanly", () => {
  assert.equal(isWindowsStoreStub("C:\\Users\\alex\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe"), true);
  assert.equal(isWindowsStoreStub("C:/Users/alex/AppData/Local/Microsoft/WindowsApps/python.exe"), true);
  assert.equal(isWindowsStoreStub("C:\\Python312\\python.exe"), false);
  assert.equal(isWindowsStoreStub("/usr/bin/python3"), false);
});

test("resolves executables along PATH on Windows and POSIX without spawning a shell", () => {
  const existing = new Set([
    "C:\\Tools\\bin\\node.exe",
    "/opt/homebrew/bin/python3",
  ]);
  assert.equal(
    resolveExecutableOnPath("node", "C:\\Missing;C:\\Tools\\bin", "win32", ".EXE;.CMD", p => existing.has(p)),
    "C:\\Tools\\bin\\node.exe",
  );
  assert.equal(
    resolveExecutableOnPath("python3", "/usr/bin:/opt/homebrew/bin", "darwin", undefined, p => existing.has(p)),
    "/opt/homebrew/bin/python3",
  );
  assert.equal(
    resolveExecutableOnPath("missing", "/usr/bin", "linux", undefined, () => false),
    null,
  );
});

test("Windows probe skips WindowsApps python3 stub, falls back to py -3, and requires exit code 0", async () => {
  const spawned: Array<{ program: string; args: readonly string[] }> = [];
  const runner: ProbeCommandRunner = async (program, args) => {
    spawned.push({ program, args });
    if (program === "node") return { exitCode: 0, stdout: "v24.1.0\n", stderr: "" };
    if (program === "py" && args[0] === "-3") return { exitCode: 0, stdout: "Python 3.12.7\n", stderr: "" };
    if (program === "gcc") return { exitCode: 1, stdout: "", stderr: "broken install" };
    return null;
  };
  const report = await probeRuntimes({
    platform: "win32",
    baseEnv: { Path: "C:\\Program Files\\nodejs;C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Windows" },
    resolveExec: (program) => {
      if (program === "node") return "C:\\Program Files\\nodejs\\node.exe";
      if (program === "python") return "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe";
      if (program === "python3") return "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe";
      if (program === "py") return "C:\\Windows\\py.exe";
      if (program === "gcc") return "C:\\mingw\\bin\\gcc.exe";
      return null;
    },
    runner,
    now: () => new Date("2026-12-12T10:00:00.000Z"),
  });

  // Never spawned the WindowsApps stubs.
  assert.equal(spawned.some(call => call.program === "python" || call.program === "python3"), false);
  assert.deepEqual(report.runtimes, [
    { id: "node", name: "Node.js", program: "node", version: "24.1.0" },
    { id: "python", name: "Python", program: "py", argsHint: ["-3"], version: "3.12.7" },
  ]);
  assert.equal(
    formatRuntimeEnvironmentLine(report),
    "Host: Windows. Detected local runtimes: Node.js 24.1.0 (node), Python 3.12.7 (py -3).",
  );
});

test("formats empty runtime detection honestly and includes extraPath during probe", async () => {
  let observedPath = "";
  const report = await probeRuntimes({
    platform: "linux",
    baseEnv: { PATH: "/usr/bin" },
    extraPath: "/custom/toolchain/bin",
    resolveExec: (_program, env) => {
      observedPath = env.PATH ?? "";
      return null;
    },
    runner: async () => null,
    now: () => new Date("2026-12-12T10:00:00.000Z"),
  });

  assert.equal(observedPath, "/custom/toolchain/bin:/usr/bin");
  assert.deepEqual(report.runtimes, []);
  assert.match(formatRuntimeEnvironmentLine(report), /Host: Linux\. No common local runtimes detected/);
});

test("probes clang++ for C++ and derives availableLanguagesFromReport with Node >= 22.6 TypeScript gating", async () => {
  const report = await probeRuntimes({
    platform: "darwin",
    baseEnv: { PATH: "/usr/bin:/opt/homebrew/bin" },
    resolveExec: program => {
      if (program === "node") return "/opt/homebrew/bin/node";
      if (program === "clang++") return "/usr/bin/clang++";
      if (program === "clang") return "/usr/bin/clang";
      if (program === "rustc") return "/opt/homebrew/bin/rustc";
      return null;
    },
    runner: async program => {
      if (program === "node") return { exitCode: 0, stdout: "v22.6.0\n", stderr: "" };
      if (program === "clang++") return { exitCode: 0, stdout: "Apple clang version 16.0.0\n", stderr: "" };
      if (program === "clang") return { exitCode: 0, stdout: "Apple clang version 16.0.0\n", stderr: "" };
      if (program === "rustc") return { exitCode: 0, stdout: "rustc 1.82.0\n", stderr: "" };
      return null;
    },
    now: () => new Date("2026-12-13T10:00:00.000Z"),
  });

  assert.equal(supportsNodeTypeStripping("22.6.0"), true);
  assert.equal(supportsNodeTypeStripping("24.2.1"), true);
  assert.equal(supportsNodeTypeStripping("22.5.9"), false);
  assert.equal(supportsNodeTypeStripping("20.18.0"), false);
  assert.equal(languageDisplayLabel("cpp"), "C++");
  assert.equal(languageDisplayLabel("typescript"), "TypeScript");

  assert.deepEqual(availableLanguagesFromReport(report), [
    { id: "javascript", label: "JavaScript", runtimeInvocation: "node" },
    { id: "typescript", label: "TypeScript", runtimeInvocation: "node" },
    { id: "c", label: "C", runtimeInvocation: "clang" },
    { id: "cpp", label: "C++", runtimeInvocation: "clang++" },
    { id: "rust", label: "Rust", runtimeInvocation: "rustc" },
  ]);

  // Older Node (< 22.6) exposes JavaScript only, never TypeScript; duplicate g++/clang++ deduplicates cleanly.
  const olderReport: RuntimeProbeReport = {
    platform: "linux",
    probedAt: "2026-12-13T10:00:00.000Z",
    runtimes: [
      { id: "node", name: "Node.js", program: "node", version: "20.18.0" },
      { id: "g++", name: "G++", program: "g++", version: "13.2.0" },
      { id: "clang++", name: "Clang++", program: "clang++", version: "18.1.0" },
    ],
  };
  assert.deepEqual(availableLanguagesFromReport(olderReport), [
    { id: "javascript", label: "JavaScript", runtimeInvocation: "node" },
    { id: "cpp", label: "C++", runtimeInvocation: "g++" },
  ]);
});

test("formatRuntimeEnvironmentLine projects preferredLanguage pre-probe, timed-out, post-probe, and on PATH drift", () => {
  // Pre-probe (frame-0) projection emits neutral discovery-in-progress line rather than silence.
  assert.equal(
    formatRuntimeEnvironmentLine(null, "ask", "win32"),
    "Host: Windows. Local runtime discovery pending — use standard PATH executables.\nPreferred language: Ask — ask once via ask_user_question before posing if unstated.",
  );
  assert.equal(
    formatRuntimeEnvironmentLine(null, "cpp", "linux"),
    "Host: Linux. Local runtime discovery pending — use standard PATH executables.\nPreferred language: C++ (use unless learner requests otherwise).",
  );

  // Timed-out empty report never falsely claims runtimes are absent or preferred language is missing.
  const timedOutReport: RuntimeProbeReport = {
    platform: "win32",
    probedAt: "2026-12-13T10:00:00.000Z",
    runtimes: [],
    timedOutCount: 3,
  };
  assert.match(
    formatRuntimeEnvironmentLine(timedOutReport, "cpp"),
    /Runtime probe timed out \(unknown\)/,
  );
  assert.doesNotMatch(
    formatRuntimeEnvironmentLine(timedOutReport, "cpp"),
    /NOT detected on PATH/,
  );

  const report: RuntimeProbeReport = {
    platform: "win32",
    probedAt: "2026-12-13T10:00:00.000Z",
    runtimes: [
      { id: "node", name: "Node.js", program: "node", version: "24.2.0" },
      { id: "python", name: "Python", program: "python", version: "3.12.7" },
    ],
  };

  assert.match(
    formatRuntimeEnvironmentLine(report, "ask"),
    /Detected local runtimes: Node\.js 24\.2\.0 \(node\), Python 3\.12\.7 \(python\)\.\nPreferred language: Ask — ask once via ask_user_question offering detected languages above if unstated\./,
  );
  assert.match(
    formatRuntimeEnvironmentLine(report, "auto"),
    /Preferred language: Auto — pick the best fit from detected local runtimes without asking\./,
  );
  assert.match(
    formatRuntimeEnvironmentLine(report, "typescript"),
    /Preferred language: TypeScript \(node; use unless learner requests otherwise\)\./,
  );
  assert.match(
    formatRuntimeEnvironmentLine(report, "cpp"),
    /Preferred language: C\+\+ \(NOT detected on PATH — ask via ask_user_question/,
  );
});

test("tracks timedOutCount distinctly from spawn errors and uses platform-tuned timeouts", async () => {
  assert.equal(probeTimeoutForPlatform("win32"), 4_000);
  assert.equal(probeTimeoutForPlatform("linux"), 2_000);
  assert.equal(probeTimeoutForPlatform("darwin"), 2_000);

  let observedTimeout = 0;
  const report = await probeRuntimes({
    platform: "win32",
    baseEnv: { Path: "C:\\Tools" },
    resolveExec: program => (program === "node" || program === "g++" ? `C:\\Tools\\${program}.exe` : null),
    runner: async (program, _args, _env, _signal, timeoutMs) => {
      observedTimeout = timeoutMs ?? 0;
      if (program === "node") return { exitCode: null, stdout: "", stderr: "", timedOut: true };
      return null; // spawn error — must NOT increment timedOutCount
    },
    now: () => new Date("2026-12-15T10:00:00.000Z"),
  });

  assert.equal(observedTimeout, 4_000);
  assert.deepEqual(report.runtimes, []);
  assert.equal(report.timedOutCount, 1);
});

test("disk probe cache persists non-empty reports, invalidates on PATH or TTL change, and ignores empty reports", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "coding-probe-cache-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = path.join(dir, "runtime-probe-cache.json");

  const keyA = computeProbeCacheKey({ platform: "linux", arch: "x64", baseEnv: { PATH: "/usr/bin" }, extraPath: "" });
  const keyB = computeProbeCacheKey({ platform: "linux", arch: "x64", baseEnv: { PATH: "/usr/bin" }, extraPath: "/opt/bin" });
  assert.notEqual(keyA, keyB);

  // Empty reports are never written to disk.
  writeCachedProbeReport(dir, cacheFile, keyA, {
    platform: "linux",
    probedAt: "2026-12-15T10:00:00.000Z",
    runtimes: [],
  });
  assert.equal(readCachedProbeReport(cacheFile, keyA), null);

  const populated: RuntimeProbeReport = {
    platform: "linux",
    probedAt: "2026-12-15T10:00:00.000Z",
    runtimes: [{ id: "node", name: "Node.js", program: "node", version: "24.2.0" }],
  };
  writeCachedProbeReport(dir, cacheFile, keyA, populated);

  const nowFresh = Date.parse("2026-12-15T12:00:00.000Z");
  const nowStale = Date.parse("2026-12-17T12:00:00.000Z");
  assert.deepEqual(readCachedProbeReport(cacheFile, keyA, { now: () => nowFresh }), populated);
  assert.equal(readCachedProbeReport(cacheFile, keyB, { now: () => nowFresh }), null);
  assert.equal(readCachedProbeReport(cacheFile, keyA, { now: () => nowStale }), null);
});
