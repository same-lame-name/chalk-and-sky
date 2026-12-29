import { lstat, readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";

/** 5 minutes (10x the 30s runner timeout): guarantees an active run or dev HMR reload is never deleted. */
export const ORPHAN_GRACE_MS = 5 * 60 * 1000;

export interface SweepOrphanWorkspacesOptions {
  signal?: AbortSignal;
  maxAgeMs?: number;
  now?: () => number;
}

export interface SweepOrphanWorkspacesResult {
  removedAttempts: number;
  removedParents: number;
}

/**
 * Non-blocking startup cleanup for crash-orphaned `test-runs/<id>/attempt-*` workspaces
 * and stale empty `<id>/` parent directories older than the grace window.
 */
export async function sweepOrphanWorkspaces(
  dataDirectory: string,
  options: SweepOrphanWorkspacesOptions = {},
): Promise<SweepOrphanWorkspacesResult> {
  const result: SweepOrphanWorkspacesResult = { removedAttempts: 0, removedParents: 0 };
  if (options.signal?.aborted) return result;

  const maxAgeMs = options.maxAgeMs ?? ORPHAN_GRACE_MS;
  const now = options.now ?? Date.now;
  const runsDirectory = path.resolve(dataDirectory, "test-runs");

  let questionEntries: string[];
  try {
    const runsStat = await lstat(runsDirectory);
    if (!runsStat.isDirectory() || runsStat.isSymbolicLink()) return result;
    questionEntries = await readdir(runsDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return result;
    return result;
  }

  for (const questionName of questionEntries) {
    if (options.signal?.aborted) return result;
    const questionDir = path.join(runsDirectory, questionName);
    let parentStat;
    try {
      parentStat = await lstat(questionDir);
    } catch {
      continue;
    }
    if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) continue;

    let children: string[];
    try {
      children = await readdir(questionDir);
    } catch {
      continue;
    }

    for (const childName of children) {
      if (options.signal?.aborted) return result;
      if (!childName.startsWith("attempt-")) continue;
      const attemptDir = path.join(questionDir, childName);
      try {
        const attemptStat = await lstat(attemptDir);
        if (!attemptStat.isDirectory() || attemptStat.isSymbolicLink()) continue;
        if (now() - attemptStat.mtimeMs <= maxAgeMs) continue;
        await rm(attemptDir, { recursive: true, force: true });
        result.removedAttempts++;
      } catch {
        // Skip locked or concurrently removed attempts cleanly.
      }
    }

    if (options.signal?.aborted) return result;
    try {
      const remaining = await readdir(questionDir);
      if (remaining.length > 0) continue;
      // Re-stat parent before pruning; only remove empty parents older than the grace window.
      const freshParentStat = await lstat(questionDir);
      if (!freshParentStat.isDirectory() || freshParentStat.isSymbolicLink()) continue;
      // If we just removed an old attempt inside this parent, `parentStat.mtimeMs`
      // before our removal may have been updated by the OS when removing the child.
      // Check the earlier captured mtime against the grace window when no fresh entries remain.
      const referenceMtime = Math.min(parentStat.mtimeMs, freshParentStat.mtimeMs);
      if (now() - referenceMtime <= maxAgeMs) continue;
      await rmdir(questionDir);
      result.removedParents++;
    } catch {
      // ENOTEMPTY / ENOENT / EBUSY are expected if a new run started concurrently.
    }
  }

  return result;
}
