/**
 * Packaged core plugin loader/asset/storage gate for Chalk & Sky's core plugin catalog.
 * Call ONLY with the smoke's disposable profile; no model calls or real learner data.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { readCoreCatalog } from "./build-core-plugins.mjs";

function hashes(root) {
	const result = {};
	function walk(directory) {
		for (const name of fs.readdirSync(directory).sort()) {
			const file = path.join(directory, name);
			const stat = fs.lstatSync(file);
			assert.equal(stat.isSymbolicLink(), false, file);
			if (stat.isDirectory()) walk(file);
			else result[path.relative(root, file)] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
		}
	}
	walk(root);
	return result;
}

/** Derive default-enabled core plugin IDs from built standalone manifests
 *  (`category === "instrument"`), matching `resolveDefaultEnabledCorePluginIds`
 *  in `src/server/plugin-slots.ts` without maintaining a hardcoded plugin list. */
function defaultEnabledCorePluginIds(codeDir, ids) {
	const enabled = new Set();
	for (const id of ids) {
		try {
			const manifest = JSON.parse(fs.readFileSync(path.join(codeDir, id, "manifest.json"), "utf8"));
			if (manifest && manifest.category === "instrument") enabled.add(id);
		} catch {
			/* malformed manifest surfaces in the plugin status assertion below */
		}
	}
	return enabled;
}

export async function verifyCorePlugins({ root, standalone, dataDirectory, url }) {
	const ids = readCoreCatalog(root);
	const code = path.join(standalone, "core-plugins");
	const defaultEnabledIds = defaultEnabledCorePluginIds(code, ids);
	const before = hashes(code);
	const request = async (route, body) => {
		const response = await fetch(`${url}${route}`, body === undefined ? undefined : {
			method: route === "/api/plugins" ? "POST" : "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const value = await response.json();
		assert.equal(response.status, 200, JSON.stringify(value));
		return value;
	};
	const initial = await request("/api/plugins");
	assert.deepEqual(initial.plugins.filter(p => p.origin === "core").map(p => p.id).sort(), [...ids].sort());
	for (const id of ids) {
		const info = initial.plugins.find(p => p.id === id);
		const expectedEnabled = defaultEnabledIds.has(id);
		assert.equal(info.enabled, expectedEnabled, id);
		assert.equal(info.status, expectedEnabled ? "active" : "disabled", JSON.stringify(info));
		assert.equal(fs.existsSync(path.join(dataDirectory, "plugins", id)), false, "core code must not be installed into user data");
		if (expectedEnabled) {
			assert.ok(fs.statSync(path.join(dataDirectory, "core-plugin-data", id)).isDirectory(), `default-enabled core plugin ${id} must initialize its core-plugin-data dir`);
		} else {
			assert.equal(fs.existsSync(path.join(dataDirectory, "core-plugin-data", id)), false, `disabled core plugin ${id} must create no core records on fresh discovery`);
		}
	}
	const shadow = path.join(dataDirectory, "plugins", ids[0]);
	fs.mkdirSync(path.join(shadow, "dist"), { recursive: true });
	fs.writeFileSync(path.join(shadow, "dist", "manifest.json"), "{invalid shadow must never substitute for core}");
	const dataMarker = path.join(shadow, "data", "private.txt");
	fs.mkdirSync(path.dirname(dataMarker));
	fs.writeFileSync(dataMarker, "do not migrate or change");
	try {
		const refreshed = await request("/api/plugins", { action: "refresh" });
		assert.ok(refreshed.conflicts.some(conflict => conflict.id === ids[0] && /reserved/i.test(conflict.error)));
		for (const id of ids) {
			const catalog = await request(`/api/plugins/${id}`, { enabled: true });
			const info = catalog.plugins.find(p => p.id === id);
			assert.equal(info.origin, "core");
			assert.equal(info.status, "active", JSON.stringify(info));
			assert.ok(fs.statSync(path.join(dataDirectory, "core-plugin-data", id)).isDirectory());
			for (const entry of [info.manifest.main, info.manifest.styles].filter(Boolean)) {
				const response = await fetch(`${url}/api/plugins/${id}/assets/${entry}`);
				const bytes = Buffer.from(await response.arrayBuffer());
				assert.equal(response.status, 200, `${id}/${entry}`);
				assert.deepEqual(bytes, fs.readFileSync(path.join(code, id, entry)));
			}
			for (const privateFile of ["backend.cjs", "data/private.txt"]) {
				const response = await fetch(`${url}/api/plugins/${id}/assets/${privateFile}`);
				await response.text();
				assert.equal(response.status, 404);
			}
		}
		assert.equal(fs.readFileSync(dataMarker, "utf8"), "do not migrate or change");
		for (const id of ids) await request(`/api/plugins/${id}`, { enabled: false });
		assert.deepEqual(hashes(code), before, "core activation/settings/storage must not change app-owned code");
	} finally {
		for (const id of ids) await request(`/api/plugins/${id}`, { enabled: false });
		fs.rmSync(shadow, { recursive: true });
		await request("/api/plugins", { action: "refresh" });
	}
	console.log(`[smoke-core-plugins] ${ids.length} core plugins verified: default states → activation/assets/private-file refusal → separate data → reserved-ID collision → disable; code byte-identical`);
}
