import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	discoverElectronSeedPackages,
	resolveElectronRuntimeClosure,
	verifyElectronBuilderConfig,
} from "../scripts/sync-electron-deps.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("Automated Electron main-process dependency closure", () => {
	it("discovers direct third-party dependencies from electron/*.cjs", () => {
		const seeds = discoverElectronSeedPackages(ROOT);
		assert.deepEqual(seeds, ["electron-updater", "jose"]);
	});

	it("resolves every transitive runtime dependency from node_modules", () => {
		const closure = resolveElectronRuntimeClosure(ROOT);
		assert.ok(closure.includes("electron-updater"));
		assert.ok(closure.includes("jose"));
		assert.ok(closure.includes("fs-extra"));
		assert.ok(closure.includes("builder-util-runtime"));
		assert.ok(closure.length >= 10);
	});

	it("verifies electron-builder.yml matches the computed runtime closure with zero drift", () => {
		const result = verifyElectronBuilderConfig(ROOT);
		assert.equal(result.ok, true, "Run `npm run electron:sync-deps` to synchronize electron-builder.yml");
	});
});
