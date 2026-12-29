import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GLOBALS_CSS = path.join(ROOT, "app", "globals.css");

function inlineCssFile(filePath: string, seen = new Set<string>()): string {
	const resolved = path.resolve(filePath);
	if (seen.has(resolved)) return "";
	seen.add(resolved);
	const raw = fs.readFileSync(resolved, "utf8");
	const dir = path.dirname(resolved);
	return raw.replace(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/gm, (_match, rel: string) => {
		const target = path.resolve(dir, rel);
		return inlineCssFile(target, seen);
	});
}

/**
 * Read `app/globals.css` with all local `@import "./styles/*.css"` partials
 * expanded in exact cascade order so CSS contract tests verify the real
 * modular stylesheet without coupling to a specific partial filename.
 */
export function readGlobalsCss(): string {
	return inlineCssFile(GLOBALS_CSS);
}
