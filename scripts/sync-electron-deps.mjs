/**
 * sync-electron-deps.mjs — Automated transitive dependency closure for Electron packaging.
 *
 * Scans `electron/*.{cjs,mjs,js}` for bare-specifier `require(...)` and `import(...)`
 * calls (excluding `electron` and `node:*` built-ins), walks their exact runtime
 * `dependencies` closure inside `node_modules/`, and keeps the managed runtime
 * dependency block inside `electron-builder.yml` in deterministic sync.
 *
 * Usage:
 *   node scripts/sync-electron-deps.mjs --sync   (rewrites electron-builder.yml block)
 *   node scripts/sync-electron-deps.mjs --check  (fails non-zero on any drift)
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const BEGIN_MARKER = "  # BEGIN GENERATED ELECTRON RUNTIME DEPS (managed by scripts/sync-electron-deps.mjs)";
const END_MARKER = "  # END GENERATED ELECTRON RUNTIME DEPS";

function barePackageName(specifier) {
	if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) return null;
	if (specifier === "electron") return null;
	if (specifier.startsWith("@")) {
		const parts = specifier.split("/");
		return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
	}
	return specifier.split("/")[0] || null;
}

/** Discover direct third-party package seeds imported by `electron/*.{cjs,mjs,js}`. */
export function discoverElectronSeedPackages(rootDir) {
	const electronDir = path.join(rootDir, "electron");
	const seeds = new Set();
	for (const entry of fs.readdirSync(electronDir, { withFileTypes: true })) {
		if (!entry.isFile() || !/\.(cjs|mjs|js)$/.test(entry.name)) continue;
		const src = fs.readFileSync(path.join(electronDir, entry.name), "utf8");
		for (const re of [/\brequire\(\s*["']([^"']+)["']\s*\)/g, /\bimport\(\s*["']([^"']+)["']\s*\)/g]) {
			for (const match of src.matchAll(re)) {
				const pkg = barePackageName(match[1]);
				if (pkg) seeds.add(pkg);
			}
		}
	}
	return [...seeds].sort();
}

/** Resolve the full transitive runtime dependency closure from `node_modules/`. */
export function resolveElectronRuntimeClosure(rootDir, seedPackages = discoverElectronSeedPackages(rootDir)) {
	const nodeModules = path.join(rootDir, "node_modules");
	const visited = new Set();
	const missing = [];

	function visit(pkgName) {
		if (visited.has(pkgName)) return;
		const pkgJsonPath = path.join(nodeModules, pkgName, "package.json");
		if (!fs.existsSync(pkgJsonPath)) {
			missing.push(pkgName);
			return;
		}
		visited.add(pkgName);
		const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
		for (const dep of Object.keys(pkgJson.dependencies ?? {})) {
			visit(dep);
		}
	}

	for (const seed of seedPackages) visit(seed);
	if (missing.length > 0) {
		throw new Error(`Missing Electron runtime dependencies in node_modules: ${missing.sort().join(", ")}`);
	}
	return [...visited].sort();
}

export function renderElectronDepsBlock(packages) {
	return [
		BEGIN_MARKER,
		...packages.map((pkg) => `  - node_modules/${pkg}/**/*`),
		END_MARKER,
	].join("\n");
}

export function verifyElectronBuilderConfig(rootDir) {
	const ymlPath = path.join(rootDir, "electron-builder.yml");
	const current = fs.readFileSync(ymlPath, "utf8");
	const startIdx = current.indexOf(BEGIN_MARKER);
	const endIdx = current.indexOf(END_MARKER);
	if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
		throw new Error(
			"electron-builder.yml is missing managed dependency markers. Run `npm run electron:sync-deps`.",
		);
	}
	const seeds = discoverElectronSeedPackages(rootDir);
	const closure = resolveElectronRuntimeClosure(rootDir, seeds);
	const expectedBlock = renderElectronDepsBlock(closure);
	const actualBlock = current.slice(startIdx, endIdx + END_MARKER.length).replace(/\r\n/g, "\n");
	return {
		ok: actualBlock === expectedBlock,
		seeds,
		closure,
		expectedBlock,
		actualBlock,
		ymlPath,
		current,
		startIdx,
		endIdx,
	};
}

export function syncElectronBuilderConfig(rootDir) {
	const result = verifyElectronBuilderConfig(rootDir);
	if (result.ok) return { changed: false, ...result };
	const eol = result.current.includes("\r\n") ? "\r\n" : "\n";
	const nextBlock = result.expectedBlock.replace(/\n/g, eol);
	const updated =
		result.current.slice(0, result.startIdx) +
		nextBlock +
		result.current.slice(result.endIdx + END_MARKER.length);
	fs.writeFileSync(result.ymlPath, updated, "utf8");
	return { changed: true, ...result };
}

const isCli =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
	const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
	const mode = process.argv.includes("--sync") ? "sync" : "check";
	if (mode === "sync") {
		const res = syncElectronBuilderConfig(rootDir);
		console.log(
			`[electron-deps] ${res.changed ? "updated" : "already in sync"}: ${res.closure.length} packages from seeds [${res.seeds.join(", ")}]`,
		);
	} else {
		const res = verifyElectronBuilderConfig(rootDir);
		if (!res.ok) {
			console.error(
				`[electron-deps] DRIFT DETECTED in electron-builder.yml (seeds: ${res.seeds.join(", ")}, closure: ${res.closure.length} packages).`,
			);
			console.error("                Run `npm run electron:sync-deps` to update electron-builder.yml.");
			process.exit(1);
		}
		console.log(
			`[electron-deps] closure verified: ${res.closure.length} runtime packages from seeds [${res.seeds.join(", ")}]`,
		);
	}
}
