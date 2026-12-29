import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import packageJson from "../../package.json";
import corePluginIds from "../../core-plugins.json";
import { PLUGIN_ID_PATTERN, parsePluginManifest, type PluginSlotManifestSeed } from "../core/plugins.ts";

/**
 * SYNCHRONOUS SSR PLUGIN SLOT MANIFEST READER (Initiative 20).
 *
 * Reads ONLY `plugins-state.json` and enabled plugins' `manifest.json` files
 * directly from disk—never boots `getPluginHost()`, never executes plugin
 * backend CJS, and never runs task recovery.
 *
 * Feeds lightweight serializable `initialSlotManifests` from `RootLayout` into
 * `<PluginsProvider>` so cold page loads and hard refreshes paint exact
 * `<ExhibitStage />` bounds on the very first SSR HTML byte (zero
 * `CodeBlock → Mist → SVG` flash and frame-0 `extraInPlaceTools` suppression).
 */

/**
 * Derive default-enabled core plugin IDs directly from built core plugin
 * manifests (`category === "instrument"`), so core plugins declare their
 * own default-on posture instead of maintaining a hardcoded ID list in `src/server/`.
 */
export function resolveDefaultEnabledCorePluginIds(
	coreDirectory: string,
	ids: readonly string[],
	appVersion: string = packageJson.version,
): readonly string[] {
	const enabled: string[] = [];
	for (const id of ids) {
		const manifestPath = safeRegularFile(path.join(/* turbopackIgnore: true */ coreDirectory, id), "manifest.json");
		if (!manifestPath) continue;
		try {
			const raw: unknown = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ manifestPath, "utf8"));
			const manifest = parsePluginManifest(raw, id, appVersion);
			if (manifest.category === "instrument") enabled.push(id);
		} catch {
			/* ignore malformed manifest — runtime host surfaces errors */
		}
	}
	return Object.freeze(enabled);
}

/** Lazy cached default-enabled core plugin IDs derived from built core plugin manifests. */
export function readDefaultEnabledCorePluginIds(): readonly string[] {
	const coreDirectory = path.join(/* turbopackIgnore: true */ PATHS.root, "core-plugins");
	return resolveDefaultEnabledCorePluginIds(coreDirectory, corePluginIds, packageJson.version);
}

export interface PluginSlotManifestDiskOptions {
	/** Community plugin directory (e.g. `data/plugins`). */
	directory: string;
	/** Built core plugin directory and catalog. */
	core?: {
		directory: string;
		ids: readonly string[];
		defaultEnabledIds?: readonly string[];
	};
	appVersion: string;
}

interface StateFileShape {
	version: 1;
	enabled: Record<string, boolean>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	Boolean(v) && typeof v === "object" && !Array.isArray(v);

function safeRegularFile(root: string, relative: string): string | null {
	try {
		const rootStat = fs.lstatSync(/* turbopackIgnore: true */ root);
		if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;
		const realRoot = fs.realpathSync(/* turbopackIgnore: true */ root);
		const candidate = path.join(/* turbopackIgnore: true */ root, relative);
		const fileStat = fs.lstatSync(/* turbopackIgnore: true */ candidate);
		if (!fileStat.isFile() || fileStat.isSymbolicLink()) return null;
		const realFile = fs.realpathSync(/* turbopackIgnore: true */ candidate);
		if (!realFile.startsWith(realRoot + path.sep)) return null;
		return candidate;
	} catch {
		return null;
	}
}

function readEnabledMapSafe(stateFile: string): Record<string, boolean> {
	try {
		const stat = fs.lstatSync(/* turbopackIgnore: true */ stateFile);
		if (!stat.isFile() || stat.isSymbolicLink()) return Object.create(null);
		const raw: unknown = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ stateFile, "utf8"));
		if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.enabled)) return Object.create(null);
		const out: Record<string, boolean> = Object.create(null);
		for (const [id, flag] of Object.entries(raw.enabled)) {
			if (PLUGIN_ID_PATTERN.test(id) && typeof flag === "boolean") out[id] = flag;
		}
		return out;
	} catch {
		return Object.create(null);
	}
}

function statMtimeKey(filePath: string): string {
	try {
		const st = fs.lstatSync(/* turbopackIgnore: true */ filePath);
		return `${st.mtimeMs}:${st.size}`;
	} catch {
		return "missing";
	}
}

/**
 * Pure-disk synchronous scanner (injectable for hermetic tests).
 * Broken or malformed individual packages are skipped silently so SSR never crashes.
 */
export function readPluginSlotManifestsFromDisk(opts: PluginSlotManifestDiskOptions): readonly PluginSlotManifestSeed[] {
	const directory = path.resolve(/* turbopackIgnore: true */ opts.directory);
	const stateFile = path.resolve(/* turbopackIgnore: true */ directory, "..", "plugins-state.json");
	const enabledMap = readEnabledMapSafe(stateFile);
	const coreIds = new Set(opts.core?.ids ?? []);
	const defaultEnabledCore = new Set(opts.core?.defaultEnabledIds ?? []);

	const communityIds: string[] = [];
	try {
		const dirStat = fs.lstatSync(/* turbopackIgnore: true */ directory);
		if (dirStat.isDirectory() && !dirStat.isSymbolicLink()) {
			for (const entry of fs.readdirSync(/* turbopackIgnore: true */ directory)) {
				if (coreIds.has(entry) || !PLUGIN_ID_PATTERN.test(entry)) continue;
				try {
					const st = fs.lstatSync(path.join(/* turbopackIgnore: true */ directory, entry));
					if (st.isDirectory() && !st.isSymbolicLink()) communityIds.push(entry);
				} catch {
					/* ignore unreadable community entries */
				}
			}
		}
	} catch {
		/* plugins directory may not exist on a fresh install */
	}

	const allIds = [...new Set([...coreIds, ...communityIds])].sort();
	const seeds: PluginSlotManifestSeed[] = [];

	for (const id of allIds) {
		const origin = coreIds.has(id) ? "core" : "community";
		const enabled = Object.hasOwn(enabledMap, id)
			? enabledMap[id] === true
			: (origin === "core" && defaultEnabledCore.has(id));
		if (!enabled) continue;

		const pkgDir =
			origin === "core"
				? path.join(/* turbopackIgnore: true */ opts.core!.directory, id)
				: path.join(/* turbopackIgnore: true */ directory, id, "dist");

		const manifestPath = safeRegularFile(pkgDir, "manifest.json");
		if (!manifestPath) continue;

		try {
			const raw: unknown = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ manifestPath, "utf8"));
			const manifest = parsePluginManifest(raw, id, opts.appVersion);
			if (!manifest.main) continue;
			const hasCodeBlocks = Boolean(manifest.codeBlocks && manifest.codeBlocks.length > 0);
			const hasToolSlots = Boolean(manifest.toolSlots && manifest.toolSlots.length > 0);
			if (!hasCodeBlocks && !hasToolSlots) continue;
			seeds.push(
				Object.freeze({
					pluginId: id,
					...(hasCodeBlocks ? { codeBlocks: manifest.codeBlocks } : {}),
					...(hasToolSlots ? { toolSlots: manifest.toolSlots } : {}),
				}),
			);
		} catch {
			/* ignore invalid manifest — runtime host surfaces installation errors */
		}
	}

	return Object.freeze(seeds);
}

interface CacheEntry {
	key: string;
	seeds: readonly PluginSlotManifestSeed[];
}

interface SlotCacheGlobal {
	__lhPluginSlotCache?: CacheEntry | null;
	__lhPluginSlotGeneration?: number;
}

const slotGlobal = globalThis as typeof globalThis & SlotCacheGlobal;

/** Called when plugin enable/disable/refresh fires (`plugins-changed`). */
export function invalidatePluginSlotManifestCache(): void {
	slotGlobal.__lhPluginSlotGeneration = (slotGlobal.__lhPluginSlotGeneration ?? 0) + 1;
	slotGlobal.__lhPluginSlotCache = null;
}

/**
 * Fast synchronous SSR entry point for `app/layout.tsx`.
 * Cached across requests against `plugins-state.json` mtime + invalidation epoch.
 */
export function readInitialPluginSlotManifests(): readonly PluginSlotManifestSeed[] {
	const directory = path.join(/* turbopackIgnore: true */ PATHS.data, "plugins");
	const coreDirectory = path.join(/* turbopackIgnore: true */ PATHS.root, "core-plugins");
	const stateFile = path.resolve(/* turbopackIgnore: true */ directory, "..", "plugins-state.json");
	const gen = slotGlobal.__lhPluginSlotGeneration ?? 0;
	const cacheKey = `${gen}|${directory}|${coreDirectory}|${statMtimeKey(stateFile)}`;

	if (slotGlobal.__lhPluginSlotCache?.key === cacheKey) {
		return slotGlobal.__lhPluginSlotCache.seeds;
	}

	const seeds = readPluginSlotManifestsFromDisk({
		directory,
		core: {
			directory: coreDirectory,
			ids: corePluginIds,
			defaultEnabledIds: resolveDefaultEnabledCorePluginIds(coreDirectory, corePluginIds, packageJson.version),
		},
		appVersion: packageJson.version,
	});
	slotGlobal.__lhPluginSlotCache = { key: cacheKey, seeds };
	return seeds;
}
