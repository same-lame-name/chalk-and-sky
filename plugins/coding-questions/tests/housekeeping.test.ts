import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ORPHAN_GRACE_MS, sweepOrphanWorkspaces } from "../src/housekeeping.ts";

test("sweeps stale attempt-* dirs and stale empty parents while preserving fresh runs and sibling data", async (t) => {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "coding-housekeeping-"));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));

  const nowMs = Date.now();
  const staleDate = new Date(nowMs - ORPHAN_GRACE_MS - 60_000);
  const freshDate = new Date(nowMs - 30_000);

  const runsDir = path.join(dataDirectory, "test-runs");
  const staleOnlyParent = path.join(runsDir, "q-stale-only");
  const staleAttempt = path.join(staleOnlyParent, "attempt-old1");
  const mixedParent = path.join(runsDir, "q-mixed");
  const mixedStaleAttempt = path.join(mixedParent, "attempt-old2");
  const mixedFreshAttempt = path.join(mixedParent, "attempt-fresh");
  const staleEmptyParent = path.join(runsDir, "q-stale-empty");
  const freshEmptyParent = path.join(runsDir, "q-fresh-empty");
  const settingsPath = path.join(dataDirectory, "settings.json");

  await mkdir(staleAttempt, { recursive: true });
  await writeFile(path.join(staleAttempt, "answer.txt"), "old code");
  await mkdir(mixedStaleAttempt, { recursive: true });
  await mkdir(mixedFreshAttempt, { recursive: true });
  await mkdir(staleEmptyParent, { recursive: true });
  await mkdir(freshEmptyParent, { recursive: true });
  await writeFile(settingsPath, '{"revision":1,"extraPath":""}');

  await utimes(staleAttempt, staleDate, staleDate);
  await utimes(staleOnlyParent, staleDate, staleDate);
  await utimes(mixedStaleAttempt, staleDate, staleDate);
  await utimes(mixedFreshAttempt, freshDate, freshDate);
  await utimes(staleEmptyParent, staleDate, staleDate);
  await utimes(freshEmptyParent, freshDate, freshDate);

  const result = await sweepOrphanWorkspaces(dataDirectory, { now: () => nowMs });
  assert.equal(result.removedAttempts, 2);
  assert.equal(result.removedParents, 2);

  await assert.rejects(access(staleAttempt));
  await assert.rejects(access(staleOnlyParent));
  await assert.rejects(access(mixedStaleAttempt));
  await assert.rejects(access(staleEmptyParent));

  // Fresh attempt, its parent, fresh empty parent, and settings.json all survive.
  await access(mixedFreshAttempt);
  await access(mixedParent);
  await access(freshEmptyParent);
  await access(settingsPath);
});

test("ignores non-attempt directories, missing test-runs root, and already-aborted signals", async (t) => {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "coding-housekeeping-edge-"));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));

  // Missing test-runs directory is a clean no-op.
  assert.deepEqual(await sweepOrphanWorkspaces(dataDirectory), { removedAttempts: 0, removedParents: 0 });

  const customChild = path.join(dataDirectory, "test-runs", "q-keep", "not-an-attempt");
  await mkdir(customChild, { recursive: true });
  const staleDate = new Date(Date.now() - ORPHAN_GRACE_MS - 60_000);
  await utimes(customChild, staleDate, staleDate);
  await utimes(path.dirname(customChild), staleDate, staleDate);

  // Aborted signal exits immediately without touching anything.
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(
    await sweepOrphanWorkspaces(dataDirectory, { signal: controller.signal }),
    { removedAttempts: 0, removedParents: 0 },
  );

  // Non-attempt child keeps both itself and its parent intact.
  assert.deepEqual(await sweepOrphanWorkspaces(dataDirectory), { removedAttempts: 0, removedParents: 0 });
  await access(customChild);
});
