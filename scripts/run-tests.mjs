/**
 * Cross-platform test runner for Chalk & Sky.
 * Works identically in Windows PowerShell/cmd, macOS, and Linux without POSIX
 * `NODE_ENV=test` syntax or shell-dependent glob expansion.
 *
 * Uses `node --import=tsx --test` directly (avoiding `tsx`'s wrapper IPC overhead
 * and Zone Allocation OOM on 460+ files on Windows) with bounded chunks,
 * `NODE_COMPILE_CACHE`, and the SQLite handle-release preload (`test-sqlite-cleanup.mjs`).
 *
 * Usage:
 *   node scripts/run-tests.mjs                      # runs all tests/*.test.{ts,tsx}
 *   node scripts/run-tests.mjs tests/foo.test.ts    # runs specific test file(s)
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSX_REGISTER_URL = pathToFileURL(
	path.join(ROOT, "node_modules", "tsx", "dist", "esm", "index.mjs"),
).href;
const CLEANUP_PRELOAD_URL = pathToFileURL(path.join(ROOT, "scripts", "test-sqlite-cleanup.mjs")).href;
const COMPILE_CACHE_DIR = path.join(os.tmpdir(), "chalk-and-sky-node-compile-cache");

function discoverTestFiles(root) {
	const dir = path.join(root, "tests");
	return fs
		.readdirSync(dir)
		.filter((name) => /\.test\.tsx?$/.test(name))
		.sort()
		.map((name) => path.join("tests", name));
}

const cliArgs = process.argv.slice(2);
const testTargets = cliArgs.length > 0 ? cliArgs : discoverTestFiles(ROOT);

if (testTargets.length === 0) {
	console.error("[run-tests] No test files found under tests/.");
	process.exit(1);
}

const concurrency = Math.max(
	4,
	Number(process.env.LH_TEST_CONCURRENCY) || Math.min(os.availableParallelism(), 12),
);
// Keep per-process test batches bounded on Windows so Node's test-runner
// coordinator never hits V8 zone OOM across 460+ isolated child processes.
const batchSize =
	cliArgs.length > 0 ? testTargets.length : Math.max(1, Number(process.env.LH_TEST_BATCH_SIZE) || 120);
const timeoutMs = Math.max(5_000, Number(process.env.LH_TEST_TIMEOUT_MS) || 45_000);

const env = {
	...process.env,
	NODE_ENV: "test",
	NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE || COMPILE_CACHE_DIR,
};

let exitCode = 0;
for (let i = 0; i < testTargets.length; i += batchSize) {
	const batch = testTargets.slice(i, i + batchSize);
	const args = [
		`--import=${TSX_REGISTER_URL}`,
		`--import=${CLEANUP_PRELOAD_URL}`,
		"--test",
		`--test-concurrency=${concurrency}`,
		`--test-timeout=${timeoutMs}`,
		...batch,
	];
	const result = spawnSync(process.execPath, args, {
		cwd: ROOT,
		env,
		stdio: "inherit",
	});
	if (result.error) {
		console.error("[run-tests]", result.error);
		process.exit(1);
	}
	if ((result.status ?? 1) !== 0) {
		exitCode = result.status ?? 1;
	}
}

process.exit(exitCode);
