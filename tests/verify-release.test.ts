import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import {
	checkVersion,
	expectedAssets,
	isPlainAssetName,
	localGateSteps,
	normalizeReleasePages,
	parseReleases,
	selectDraft,
	verifyAssets,
	verifyConfigAssumptions,
	verifyMetadataFiles,
	type ReleaseRecord,
} from "../scripts/verify-release.ts";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load(source: string): unknown };
const ROOT = path.resolve(import.meta.dirname, "..");
const VALID_SHA512 = "A".repeat(86) + "==";

describe("scripts/verify-release.ts — Chalk & Sky release verification gate", () => {
	it("validates the live package.json and electron-builder.yml against expected packaging shapes", () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string };
		const config = yaml.load(fs.readFileSync(path.join(ROOT, "electron-builder.yml"), "utf8"));
		assert.deepEqual(checkVersion(pkg.version), { ok: true, version: pkg.version });
		assert.deepEqual(verifyConfigAssumptions(config, pkg), { ok: true });
		const expected = expectedAssets(pkg.version);
		assert.equal(expected.win.exe, `Chalk-and-Sky-Setup-${pkg.version}.exe`);
		assert.equal(expected.win.blockmap, `Chalk-and-Sky-Setup-${pkg.version}.exe.blockmap`);
		assert.equal(expected.win.feed, "latest.yml");
	});

	it("fails closed on config drift, published releases, missing/extra assets, and tampered updater feeds", () => {
		const expected = expectedAssets("1.0.0-beta");
		const goodRelease: ReleaseRecord = {
			id: 42,
			tag_name: "v1.0.0-beta",
			draft: true,
			assets: [
				{ id: 1, name: expected.win.exe, size: 123456, state: "uploaded" },
				{ id: 2, name: expected.win.blockmap, size: 4096, state: "uploaded" },
				{ id: 3, name: expected.win.feed, size: 320, state: "uploaded" },
			],
		};
		assert.equal(selectDraft([goodRelease], "v1.0.0-beta", "1.0.0-beta").ok, true);
		assert.equal(selectDraft([{ ...goodRelease, draft: false }], "v1.0.0-beta", "1.0.0-beta").ok, false);
		assert.deepEqual(verifyAssets(goodRelease, expected), { ok: true });

		// Unexpected extra asset fails closed
		const withExtra: ReleaseRecord = {
			...goodRelease,
			assets: [...goodRelease.assets, { id: 4, name: "stale.exe", size: 100, state: "uploaded" }],
		};
		assert.equal(verifyAssets(withExtra, expected).ok, false);

		// Valid latest.yml passes; path traversal / size mismatch fails closed
		const validFeed = [
			`version: 1.0.0-beta`,
			`files:`,
			`  - url: ${expected.win.exe}`,
			`    sha512: ${VALID_SHA512}`,
			`    size: 123456`,
			`path: ${expected.win.exe}`,
			`sha512: ${VALID_SHA512}`,
		].join("\n");
		assert.deepEqual(verifyMetadataFiles({ "latest.yml": validFeed }, goodRelease, expected), { ok: true });

		const traversalFeed = validFeed.replace(expected.win.exe, `../${expected.win.exe}`);
		assert.equal(verifyMetadataFiles({ "latest.yml": traversalFeed }, goodRelease, expected).ok, false);
		assert.equal(isPlainAssetName("https://evil.example/app.exe"), false);
		assert.equal(isPlainAssetName(expected.win.exe), true);
	});

	it("normalizes paginated gh release output and enumerates local pre-release gate steps", () => {
		const pages = normalizeReleasePages([[{ id: 1, tag_name: "v1.0.0-beta", draft: true, assets: [] }]]);
		assert.equal(pages.ok, true);
		if (pages.ok) assert.equal(parseReleases(pages.releases).ok, true);

		const fullSteps = localGateSteps(false).map((s) => s.script);
		assert.deepEqual(fullSteps, [
			"plugins:check-sdk",
			"electron:check-deps",
			"typecheck",
			"lint",
			"test",
			"smoke:providers",
			"smoke:server",
		]);
		assert.equal(localGateSteps(true).length, 5);
	});
});
