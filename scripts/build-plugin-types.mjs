/** Emit a portable, type-only API tree and keep all plugin `.sdk/` copies in sync.
 * Nothing is published and there is no plugin runtime dependency on application internals. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "..");

export const PLUGIN_SDK_ENTRIES = [
	"src/core/plugins.ts",
	"src/core/session-modes.ts",
	"src/core/plugin-agents.ts",
	"src/core/plugin-ui.ts",
	"src/core/plugin-questions.ts",
	"src/core/plugin-submissions.ts",
	"src/core/plugin-problems.ts",
	"src/core/plugin-view-context.ts",
];

const SDK_INDEX_DTS = [
	'export type * from "./src/core/plugins.ts";',
	'export type * from "./src/core/session-modes.ts";',
	'export type * from "./src/core/plugin-agents.ts";',
	'export type * from "./src/core/plugin-ui.ts";',
	'export type * from "./src/core/plugin-tree.ts";',
	'export type * from "./src/core/plugin-questions.ts";',
	'export type * from "./src/core/plugin-submissions.ts";',
	'export type * from "./src/core/plugin-problems.ts";',
	'export type * from "./src/core/plugin-view-context.ts";',
	"",
].join("\n");

function assertSafeOutput(root, output) {
	const resolvedRoot = path.resolve(root);
	const resolvedOutput = path.resolve(output);
	if (resolvedOutput === resolvedRoot || resolvedRoot.startsWith(resolvedOutput + path.sep)) {
		throw new Error("Refusing to emit API declarations over the source tree or its ancestors");
	}
	return resolvedOutput;
}

function listTreeFiles(dir, prefix = "") {
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		const full = path.join(dir, entry.name);
		if (entry.isSymbolicLink()) throw new Error(`Refusing symlink inside SDK tree: ${full}`);
		if (entry.isDirectory()) out.push(...listTreeFiles(full, rel));
		else if (entry.isFile()) out.push(rel);
	}
	return out;
}

function treesByteEqual(dirA, dirB) {
	if (!fs.existsSync(dirA) || !fs.existsSync(dirB)) return false;
	const filesA = listTreeFiles(dirA);
	const filesB = listTreeFiles(dirB);
	if (filesA.length !== filesB.length) return false;
	for (let i = 0; i < filesA.length; i++) {
		if (filesA[i] !== filesB[i]) return false;
		const a = fs.readFileSync(path.join(dirA, filesA[i]));
		const b = fs.readFileSync(path.join(dirB, filesB[i]));
		if (!a.equals(b)) return false;
	}
	return true;
}

function replaceDirectoryContents(sourceDir, targetDir) {
	const existing = fs.lstatSync(targetDir, { throwIfNoEntry: false });
	if (existing?.isSymbolicLink()) throw new Error(`Refusing symlinked SDK output: ${targetDir}`);
	if (existing) fs.rmSync(targetDir, { recursive: true, force: true });
	fs.mkdirSync(targetDir, { recursive: true });
	fs.cpSync(sourceDir, targetDir, { recursive: true });
}

/** Emit the portable SDK into a newly created temporary directory and return its path.
 * Caller is responsible for cleaning up the returned temp directory. */
export function emitPluginTypesToTemp(root = DEFAULT_ROOT) {
	const resolvedRoot = path.resolve(root);
	const stage = fs.mkdtempSync(path.join(os.tmpdir(), "lh-plugin-types-"));
	try {
		const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
		const result = spawnSync(
			process.execPath,
			[
				tsc,
				"--declaration", "--emitDeclarationOnly", "--noEmit", "false", "--incremental", "false",
				"--target", "ES2022", "--lib", "ES2023,DOM,DOM.Iterable", "--module", "ESNext", "--moduleResolution", "bundler",
				"--strict", "--noUncheckedIndexedAccess", "--verbatimModuleSyntax", "--skipLibCheck", "--allowImportingTsExtensions",
				"--esModuleInterop", "--resolveJsonModule", "--types", "node", "--rootDir", resolvedRoot, "--outDir", stage,
				...PLUGIN_SDK_ENTRIES.map(rel => path.join(resolvedRoot, rel)),
			],
			{ cwd: resolvedRoot, stdio: "inherit" },
		);
		if (result.error) throw result.error;
		if (result.status !== 0) throw new Error(`Plugin API declaration emission failed (${result.status})`);
		fs.writeFileSync(path.join(stage, "index.d.ts"), SDK_INDEX_DTS);
		const pkg = JSON.parse(fs.readFileSync(path.join(resolvedRoot, "package.json"), "utf8"));
		fs.writeFileSync(
			path.join(stage, "package.json"),
			JSON.stringify(
				{
					name: "learnharness-plugin-api",
					version: "1.0.0",
					private: true,
					type: "module",
					types: "./index.d.ts",
					exports: { ".": { types: "./index.d.ts" } },
					peerDependencies: {
						"@earendil-works/pi-agent-core": pkg.dependencies["@earendil-works/pi-agent-core"],
						"@earendil-works/pi-ai": pkg.dependencies["@earendil-works/pi-ai"],
						typebox: pkg.dependencies.typebox,
					},
				},
				null,
				"\t",
			) + "\n",
		);
		fs.writeFileSync(
			path.join(stage, "README.md"),
			"# Brain Workbench plugin API v1 — local types\n\nGenerated from the public `src/core/` contracts. Type-only imports; no runtime exports.\nRun `npm run plugins:sync-sdk` from the repository root to refresh all plugin `.sdk/` directories, or `npm run plugins:api-ref` to regenerate Markdown API docs in `dist/plugin-api/`.\nSupply the peer dependencies declared in `package.json` when typechecking. This is not a published npm package.\n",
		);
		return stage;
	} catch (error) {
		fs.rmSync(stage, { recursive: true, force: true });
		throw error;
	}
}

/** Emit the portable SDK cleanly into a single output directory. */
export function buildPluginTypes(output, { root = DEFAULT_ROOT, quiet = false } = {}) {
	const safeOutput = assertSafeOutput(root, output);
	const stage = emitPluginTypesToTemp(root);
	try {
		replaceDirectoryContents(stage, safeOutput);
		if (!quiet) console.log("[plugin-types] declarations ready:", safeOutput);
		return safeOutput;
	} finally {
		fs.rmSync(stage, { recursive: true, force: true });
	}
}

/** Discover every source plugin under `plugins/` that consumes the local `.sdk` package. */
export function discoverSdkPlugins(root = DEFAULT_ROOT) {
	const pluginsDir = path.join(path.resolve(root), "plugins");
	if (!fs.existsSync(pluginsDir)) return [];
	return fs
		.readdirSync(pluginsDir, { withFileTypes: true })
		.filter(entry => entry.isDirectory())
		.map(entry => ({ id: entry.name, directory: path.join(pluginsDir, entry.name) }))
		.filter(({ directory }) => {
			const pkgPath = path.join(directory, "package.json");
			if (!fs.existsSync(pkgPath)) return false;
			const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
			return typeof pkg.scripts?.sdk === "string" || pkg.devDependencies?.["learnharness-plugin-api"] === "file:.sdk";
		})
		.sort((a, b) => a.id.localeCompare(b.id, "en"));
}

function computeSdkInputFingerprint(root) {
	const resolvedRoot = path.resolve(root);
	const hash = createHash("sha256");
	hash.update(fs.readFileSync(fileURLToPath(import.meta.url)));
	const pkg = JSON.parse(fs.readFileSync(path.join(resolvedRoot, "package.json"), "utf8"));
	hash.update(
		JSON.stringify({
			piAgentCore: pkg.dependencies?.["@earendil-works/pi-agent-core"],
			piAi: pkg.dependencies?.["@earendil-works/pi-ai"],
			typebox: pkg.dependencies?.typebox,
		}),
	);
	const coreDir = path.join(resolvedRoot, "src", "core");
	for (const rel of listTreeFiles(coreDir)) {
		if (!rel.endsWith(".ts")) continue;
		hash.update(rel);
		hash.update(fs.readFileSync(path.join(coreDir, rel)));
	}
	return hash.digest("hex");
}

function ensurePluginNodeModulesSdkLink(pluginDir) {
	const nodeModulesDir = path.join(pluginDir, "node_modules");
	if (!fs.existsSync(nodeModulesDir)) return;
	const sdkDir = path.join(pluginDir, ".sdk");
	const linkPath = path.join(nodeModulesDir, "learnharness-plugin-api");
	const stat = fs.lstatSync(linkPath, { throwIfNoEntry: false });
	if (stat?.isSymbolicLink()) {
		try {
			if (path.resolve(fs.realpathSync(linkPath)) === path.resolve(sdkDir)) return;
		} catch {
			// broken link — repair below
		}
		fs.unlinkSync(linkPath);
	} else if (stat) {
		return;
	}
	fs.symlinkSync(sdkDir, linkPath, process.platform === "win32" ? "junction" : "dir");
}

/** Emit the portable SDK once and sync `dist/plugin-sdk` + every SDK-consuming plugin `.sdk/` byte-identically. */
export function syncPluginSdks(root = DEFAULT_ROOT, { force = false, quiet = false } = {}) {
	const resolvedRoot = path.resolve(root);
	const canonicalOut = path.join(resolvedRoot, "dist", "plugin-sdk");
	const fingerprintPath = path.join(resolvedRoot, "dist", ".plugin-sdk-fingerprint");
	const plugins = discoverSdkPlugins(resolvedRoot);
	const fingerprint = computeSdkInputFingerprint(resolvedRoot);

	if (!force && fs.existsSync(fingerprintPath) && fs.readFileSync(fingerprintPath, "utf8").trim() === fingerprint) {
		const allMatch =
			fs.existsSync(path.join(canonicalOut, "index.d.ts")) &&
			plugins.every(({ directory }) => treesByteEqual(canonicalOut, path.join(directory, ".sdk")));
		if (allMatch) {
			for (const { directory } of plugins) ensurePluginNodeModulesSdkLink(directory);
			if (!quiet) console.log(`[plugin-types] SDK up to date across ${plugins.length} plugins`);
			return { canonicalOut, synced: plugins.map(p => p.id), skipped: true };
		}
	}

	const stage = emitPluginTypesToTemp(resolvedRoot);
	try {
		replaceDirectoryContents(stage, canonicalOut);
		for (const { directory } of plugins) {
			const target = assertSafeOutput(resolvedRoot, path.join(directory, ".sdk"));
			replaceDirectoryContents(stage, target);
			ensurePluginNodeModulesSdkLink(directory);
		}
		fs.writeFileSync(fingerprintPath, fingerprint + "\n");
		if (!quiet) console.log(`[plugin-types] synced canonical SDK into dist/plugin-sdk and ${plugins.length} plugins (${plugins.map(p => p.id).join(", ")})`);
		return { canonicalOut, synced: plugins.map(p => p.id), skipped: false };
	} finally {
		fs.rmSync(stage, { recursive: true, force: true });
	}
}

/** Verify every SDK-consuming plugin's `.sdk/` directory matches a fresh canonical emission byte-for-byte. */
export function verifyPluginSdks(root = DEFAULT_ROOT) {
	const resolvedRoot = path.resolve(root);
	const plugins = discoverSdkPlugins(resolvedRoot);
	const stage = emitPluginTypesToTemp(resolvedRoot);
	try {
		const drifted = [];
		for (const { id, directory } of plugins) {
			const sdkDir = path.join(directory, ".sdk");
			if (!treesByteEqual(stage, sdkDir)) drifted.push(id);
		}
		return { checked: plugins.map(p => p.id), drifted };
	} finally {
		fs.rmSync(stage, { recursive: true, force: true });
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	if (args.includes("--sync-all")) {
		syncPluginSdks(DEFAULT_ROOT, { force: args.includes("--force") });
	} else if (args.includes("--check")) {
		const { checked, drifted } = verifyPluginSdks(DEFAULT_ROOT);
		if (drifted.length > 0) {
			console.error(`[plugin-types] SDK drift detected in: ${drifted.join(", ")}. Run \`npm run plugins:sync-sdk\`.`);
			process.exitCode = 1;
		} else {
			console.log(`[plugin-types] zero SDK drift across ${checked.length} plugins (${checked.join(", ")})`);
		}
	} else {
		const output = path.resolve(args[0] ?? path.join(DEFAULT_ROOT, "dist", "plugin-sdk"));
		buildPluginTypes(output, { root: DEFAULT_ROOT });
	}
}
