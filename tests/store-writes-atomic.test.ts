/**
 * Store rename failures (#403) for flat-file stores, plus SQLite WAL
 * transaction rollback guarantees for database-backed stores (chats, jobs,
 * graph, source organization).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it, type TestContext } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-store-writes-atomic-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_AUTH_FILE = path.join(TMP_DATA, "auth.json");

const config = await import("../config.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { writeRenderSettings } = await import("../src/store/render-settings.ts");
const { ensureGraphFormat } = await import("../src/store/graph-format.ts");
const { promptOverrides } = await import("../src/store/prompt-overrides.ts");
const { authStore } = await import("../src/store/auth.ts");
const { themeStore } = await import("../src/store/themes.ts");
const { DEFAULT_THEME } = await import("../src/core/themes.ts");
const { withDb, withTransaction } = await import("../src/store/sqlite/db.ts");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const snapshot = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null);

/** Seed `file` with one good save, then make the next save's rename fail. */
function assertAllOrNothing(t: TestContext, file: string, seed: () => void, save: () => void): void {
	seed();
	const before = snapshot(file);
	t.mock.method(fs, "renameSync", () => { throw Object.assign(new Error("fixture I/O failure"), { code: "EIO" }); });
	assert.throws(save, { code: "EIO" });
	t.mock.restoreAll();
	assert.equal(snapshot(file), before, "the old file is untouched");
	assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.includes(".tmp-")), [], "no temp file left");
}

describe("failed flat-file saves leave the old file whole", () => {
	it("settings", (t) => {
		assertAllOrNothing(t, config.SETTINGS_FILE,
			() => writeSettings({ version: 1, appearance: { theme: "catppuccin-latte" } }),
			() => writeSettings({ version: 1, appearance: { theme: "default" } }));
	});

	it("custom theme", (t) => {
		assertAllOrNothing(t, path.join(config.THEMES_DIR, "atomic-theme.json"),
			() => themeStore.writeTheme("atomic-theme", { ...DEFAULT_THEME, name: "Old" }),
			() => themeStore.writeTheme("atomic-theme", { ...DEFAULT_THEME, name: "New" }));
	});

	it("graph render settings", (t) => {
		assertAllOrNothing(t, config.RENDER_SETTINGS_FILE, () => writeRenderSettings({}), () => writeRenderSettings({ linkDistance: 80 }));
	});

	it("graph format stamp", (t) => {
		fs.rmSync(config.GRAPH_FORMAT_FILE, { force: true });
		assertAllOrNothing(t, config.GRAPH_FORMAT_FILE, () => {}, () => ensureGraphFormat());
	});

	it("prompt edit", (t) => {
		assertAllOrNothing(t, path.join(config.PROMPTS_OVERRIDE_DIR, "system-prompt.md"),
			() => promptOverrides.writeOverride("system-prompt.md", "old prompt"),
			() => promptOverrides.writeOverride("system-prompt.md", "new prompt"));
	});

	it("auth keys", (t) => {
		assertAllOrNothing(t, config.AUTH_FILE, () => authStore.setAuthVar("KEEP", "old"), () => authStore.setAuthVar("KEEP", "new"));
	});
});

describe("SQLite WAL transaction atomicity", () => {
	it("failed transaction rolls back chat mutations cleanly", () => {
		const { id } = chatStore.createChat("atomic-sql");
		chatStore.saveMessages(id, [{ id: "m1", role: "user", content: "old", timestamp: 1 }] as never);
		assert.throws(() => {
			withDb((db) => {
				withTransaction(db, () => {
					db.prepare("UPDATE chats SET title = 'corrupted' WHERE id = ?").run(id);
					throw new Error("simulated crash mid-tx");
				});
			});
		}, /simulated crash/);
		const afterRow = chatStore.getChat(id)!;
		assert.equal(afterRow.title, "atomic-sql");
		assert.equal(afterRow.messages.length, 1);
	});
});

describe("Windows sharing violations: per-writer compatibility policy (modeled)", () => {
	const cases: { name: string; fallback: boolean; prepare: () => { file?: string; save: () => unknown } }[] = [
		{ name: "settings", fallback: true, prepare: () => ({ file: config.SETTINGS_FILE, save: () => writeSettings({ version: 1, appearance: { theme: "catppuccin-latte" } }) }) },
		{ name: "custom theme", fallback: false, prepare: () => {
			themeStore.writeTheme("held-theme", DEFAULT_THEME);
			return { file: path.join(config.THEMES_DIR, "held-theme.json"), save: () => themeStore.writeTheme("held-theme", { ...DEFAULT_THEME, name: "New" }) };
		} },
		{ name: "render settings", fallback: true, prepare: () => ({ file: config.RENDER_SETTINGS_FILE, save: () => writeRenderSettings({ linkDistance: 90 }) }) },
		{ name: "graph format", fallback: true, prepare: () => {
			fs.rmSync(config.GRAPH_FORMAT_FILE, { force: true });
			return { file: config.GRAPH_FORMAT_FILE, save: ensureGraphFormat };
		} },
		{ name: "prompt override", fallback: true, prepare: () => ({ file: path.join(config.PROMPTS_OVERRIDE_DIR, "system-prompt.md"), save: () => promptOverrides.writeOverride("system-prompt.md", "compatible prompt") }) },
		{ name: "auth", fallback: false, prepare: () => ({ file: config.AUTH_FILE, save: () => authStore.setAuthVar("KEEP", "must not land") }) },
	];
	for (const { name, fallback, prepare } of cases) {
		it(`${name}: ${fallback ? "retains" : "does not acquire"} in-place fallback`, (t) => {
			ensureGraphFormat();
			const { file, save } = prepare();
			const before = file ? snapshot(file) : null;
			const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
			Object.defineProperty(process, "platform", { value: "win32" });
			t.after(() => Object.defineProperty(process, "platform", platform));
			let attempted: string | undefined;
			const rename = t.mock.method(fs, "renameSync", (...[_tmp, target]: Parameters<typeof fs.renameSync>) => {
				attempted = String(target);
				throw Object.assign(new Error("modeled sharing violation"), { code: "EACCES" });
			});
			const warn = t.mock.method(console, "warn", () => {});
			if (fallback) {
				assert.doesNotThrow(save);
				assert.ok(attempted && snapshot(attempted) !== null, "the save reached the active file");
				assert.equal(warn.mock.callCount(), 1);
			} else {
				assert.throws(save, { code: "EACCES" });
				assert.equal(snapshot(file!), before, "the existing record is untouched");
				assert.equal(warn.mock.callCount(), 0);
			}
			assert.ok(rename.mock.callCount() > 1, "the sharing violation was retried");
			assert.deepEqual(fs.readdirSync(path.dirname(attempted!)).filter((name) => name.includes(".tmp-")), []);
		});
	}
});
