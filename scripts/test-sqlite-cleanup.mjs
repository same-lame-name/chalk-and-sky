/**
 * Test-only preload for `scripts/run-tests.mjs`.
 *
 * Ensures cached per-test-directory SQLite WAL handles (`src/store/sqlite/db.ts`)
 * are closed cleanly right before any test deletes a temporary directory or
 * database file via `fs.rmSync`, `fs.rmdirSync`, `fs.unlinkSync`, or
 * `fs.promises.{rm,rmdir,unlink}` — preventing Windows NTFS `EPERM`/`EBUSY`
 * handle locks while keeping full persistent handle caching speed (`<45s` suite).
 */
import { createRequire, syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");

const MARKER = Symbol.for("chalk-and-sky.test-sqlite-cleanup-installed");

function toPathString(target) {
	if (typeof target === "string") return target;
	if (Buffer.isBuffer(target)) return target.toString("utf8");
	if (target instanceof URL) {
		try {
			return fileURLToPath(target);
		} catch {
			return null;
		}
	}
	return null;
}

function releaseUnder(target) {
	const closeUnder = globalThis.__lhCloseWorkbenchDbsUnder;
	if (typeof closeUnder !== "function") return;
	const p = toPathString(target);
	if (p) closeUnder(p);
}

if (!globalThis[MARKER]) {
	globalThis[MARKER] = true;

	const origRmSync = fs.rmSync;
	const origRmdirSync = fs.rmdirSync;
	const origUnlinkSync = fs.unlinkSync;
	const origPromisesRm = fsPromises.rm;
	const origPromisesRmdir = fsPromises.rmdir;
	const origPromisesUnlink = fsPromises.unlink;

	fs.rmSync = function rmSyncWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origRmSync.call(fs, target, ...rest);
	};

	fs.rmdirSync = function rmdirSyncWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origRmdirSync.call(fs, target, ...rest);
	};

	fs.unlinkSync = function unlinkSyncWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origUnlinkSync.call(fs, target, ...rest);
	};

	const wrappedRm = function rmWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origPromisesRm.call(fsPromises, target, ...rest);
	};
	const wrappedRmdir = function rmdirWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origPromisesRmdir.call(fsPromises, target, ...rest);
	};
	const wrappedUnlink = function unlinkWithSqliteRelease(target, ...rest) {
		releaseUnder(target);
		return origPromisesUnlink.call(fsPromises, target, ...rest);
	};

	fsPromises.rm = wrappedRm;
	fsPromises.rmdir = wrappedRmdir;
	fsPromises.unlink = wrappedUnlink;
	fs.promises.rm = wrappedRm;
	fs.promises.rmdir = wrappedRmdir;
	fs.promises.unlink = wrappedUnlink;

	syncBuiltinESMExports();
}
