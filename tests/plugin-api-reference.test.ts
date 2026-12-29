import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { buildPluginTypes, discoverSdkPlugins, verifyPluginSdks } from "../scripts/build-plugin-types.mjs";
import { createPluginApiReference, writePluginApiReference } from "../scripts/build-plugin-api-reference.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("Plugin SDK sync & offline API reference (Phase 1D)", () => {
	it("generates deterministic, path-free Markdown API reference from the portable SDK", () => {
		const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-plugin-api-ref-"));
		try {
			const sdkDir = path.join(home, "sdk");
			const outDir = path.join(home, "api-docs");
			buildPluginTypes(sdkDir, { root: ROOT, quiet: true });

			const first = writePluginApiReference({ sdk: sdkDir, output: outDir });
			const second = createPluginApiReference({ sdk: sdkDir });
			assert.deepEqual([...first.pages.keys()], [...second.pages.keys()]);
			for (const [name, content] of first.pages) {
				assert.equal(second.pages.get(name), content, `${name} must be byte-deterministic`);
				assert.ok(!content.includes(ROOT), `${name} must never leak host paths`);
				assert.ok(!content.includes(home), `${name} must never leak temp paths`);
				assert.equal(fs.readFileSync(path.join(outDir, name), "utf8"), content);
			}

			const readme = first.pages.get("README.md")!;
			for (const expected of [
				"PluginManifest",
				"PluginManifestSessionMode",
				"SessionModeSpec",
				"PluginFrontendContext",
				"PluginImageAnnotator",
				"PluginThemeRoleToken",
			]) {
				assert.ok(readme.includes(expected), `README.md must index ${expected}`);
			}

			const pluginsDoc = first.pages.get("plugins.md")!;
			assert.ok(pluginsDoc.includes("registerImageAnnotator"), "plugins.md documents registerImageAnnotator");
			assert.ok(pluginsDoc.includes('"input-bar"'), "plugins.md documents input-bar placement");

			assert.ok(first.pages.has("session-modes.md"), "emits dedicated session-modes.md module page");
			assert.ok(first.pages.has("plugin-ui.md"), "emits dedicated plugin-ui.md module page");
		} finally {
			fs.rmSync(home, { recursive: true, force: true });
		}
	});

	it("refuses writing API reference over its SDK or through symlinks", () => {
		const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-plugin-api-ref-guard-"));
		try {
			const sdkDir = path.join(home, "sdk");
			buildPluginTypes(sdkDir, { root: ROOT, quiet: true });
			assert.throws(() => writePluginApiReference({ sdk: sdkDir, output: sdkDir }), /Refusing/);
			assert.throws(() => writePluginApiReference({ sdk: sdkDir, output: home }), /Refusing/);

			const realTarget = path.join(home, "real-out");
			fs.mkdirSync(realTarget);
			const linkOut = path.join(home, "link-out");
			fs.symlinkSync(realTarget, linkOut, process.platform === "win32" ? "junction" : "dir");
			assert.throws(() => writePluginApiReference({ sdk: sdkDir, output: linkOut }), /symlink/);
		} finally {
			fs.rmSync(home, { recursive: true, force: true });
		}
	});

	it("keeps every SDK-consuming core plugin .sdk/ directory byte-for-byte synced with src/core/", () => {
		const discovered = discoverSdkPlugins(ROOT).map(p => p.id);
		assert.deepEqual(discovered, ["coding-questions", "competitive-arena", "drawing-pad", "rich-code-blocks"]);
		const { checked, drifted } = verifyPluginSdks(ROOT);
		assert.deepEqual(checked, discovered);
		assert.deepEqual(drifted, [], `SDK drift detected in: ${drifted.join(", ")}. Run \`npm run plugins:sync-sdk\`.`);
	});
});
