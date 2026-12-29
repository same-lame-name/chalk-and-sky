/**
 * verify-release.ts — Chalk & Sky desktop-release & local pre-release gate.
 *
 * Adapted from upstream LearnHarness's fail-closed release verifier for Chalk & Sky's
 * `electron-builder.yml` (`productName: "Chalk & Sky"`, `appId: "com.chalkandsky.app"`,
 * Windows NSIS `Chalk-and-Sky-Setup-${version}.exe` + `.blockmap` + `latest.yml`).
 *
 * CLI (cwd = brainworkbench/):
 *   tsx scripts/verify-release.ts local [--skip-smoke]
 *     → runs the full local release verification matrix:
 *       plugins:check-sdk, electron:check-deps, typecheck, lint, test,
 *       and (unless --skip-smoke) smoke:providers + smoke:server.
 *   tsx scripts/verify-release.ts select <releases.json> --tag <tag>
 *     → locates the unique draft GitHub release for the tag and prints JSON.
 *   tsx scripts/verify-release.ts verify <releases.json> <metadata-dir> --tag <tag>
 *     → fail-closed gate verifying config assumptions, expected assets, sizes,
 *       upload states, and `latest.yml` updater metadata integrity.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load(source: string): unknown };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReleaseAsset = { id: number; name: string; size: number; state: string };
export type ReleaseRecord = { id: number; tag_name: string; draft: boolean; assets: ReleaseAsset[] };

export type Failures = { ok: false; errors: string[] };
export type DraftSelection =
	| { ok: true; release: ReleaseRecord; warnings: string[] }
	| Failures;

/** Expected desktop release asset inventory for Chalk & Sky's Windows target. */
export type ExpectedAssets = {
	version: string;
	win: { exe: string; blockmap: string; feed: string };
	/** Every asset name the draft must hold, and no others. */
	files: string[];
};

type Issue = string;
type Issues = Issue[];

// ---------------------------------------------------------------------------
// Version + expected assets (verified against electron-builder.yml)
// ---------------------------------------------------------------------------

const PACKAGE_NAME = "chalk-and-sky";
const PRODUCT_NAME = "Chalk & Sky";
const APP_ID = "com.chalkandsky.app";
const WIN_ARTIFACT_NAME = "Chalk-and-Sky-Setup-${version}.${ext}";
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export function checkVersion(version: unknown): { ok: true; version: string } | { ok: false; errors: Issues } {
	if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
		return { ok: false, errors: [`package.json version must be a plain semver string, got ${JSON.stringify(version)}`] };
	}
	return { ok: true, version };
}

export function expectedAssets(version: string): ExpectedAssets {
	const exe = `Chalk-and-Sky-Setup-${version}.exe`;
	const blockmap = `${exe}.blockmap`;
	const feed = "latest.yml";
	return {
		version,
		win: { exe, blockmap, feed },
		files: [exe, blockmap, feed],
	};
}

// ---------------------------------------------------------------------------
// Release-list parsing (fail closed on any malformed entry)
// ---------------------------------------------------------------------------

export function normalizeReleasePages(input: unknown): { ok: true; releases: unknown[] } | { ok: false; errors: Issues } {
	if (!Array.isArray(input)) {
		return { ok: false, errors: ["release list is not a JSON array"] };
	}
	const pages = input.length > 0 && Array.isArray(input[0]) ? input : [input];
	return { ok: true, releases: pages.flat() };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseReleases(entries: unknown[]): { ok: true; releases: ReleaseRecord[] } | { ok: false; errors: Issues } {
	const errors: Issues = [];
	const releases: ReleaseRecord[] = [];
	entries.forEach((entry, index) => {
		const label = `releases[${index}]`;
		if (!isPlainObject(entry)) {
			errors.push(`${label}: not an object`);
			return;
		}
		const { id, tag_name: tagName, draft, assets } = entry;
		if (typeof id !== "number" || !Number.isFinite(id)) errors.push(`${label}: id is not a number`);
		if (typeof tagName !== "string" || tagName === "") errors.push(`${label}: tag_name is not a non-empty string`);
		if (typeof draft !== "boolean") errors.push(`${label}: draft is not a boolean`);
		const parsedAssets: ReleaseAsset[] = [];
		if (!Array.isArray(assets)) {
			errors.push(`${label}: assets is not an array`);
		} else {
			assets.forEach((asset, assetIndex) => {
				const assetLabel = `${label}.assets[${assetIndex}]`;
				if (!isPlainObject(asset)) {
					errors.push(`${assetLabel}: not an object`);
					return;
				}
				const { id: assetId, name, size, state } = asset;
				const assetOk =
					typeof assetId === "number" && Number.isFinite(assetId) &&
					typeof name === "string" && name !== "" &&
					typeof size === "number" && Number.isFinite(size) &&
					typeof state === "string" && state !== "";
				if (!assetOk) {
					errors.push(`${assetLabel}: needs numeric id, non-empty string name, numeric size, non-empty string state`);
					return;
				}
				parsedAssets.push({ id: assetId, name, size, state });
			});
		}
		if (typeof id === "number" && typeof tagName === "string" && tagName !== "" && typeof draft === "boolean") {
			releases.push({ id, tag_name: tagName, draft, assets: parsedAssets });
		}
	});
	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, releases };
}

// ---------------------------------------------------------------------------
// Draft selection (fail-closed)
// ---------------------------------------------------------------------------

export function selectDraft(releases: ReleaseRecord[], tag: string, version: string): DraftSelection {
	const matches = releases.filter((release) => release.tag_name === tag || release.tag_name === version);
	if (matches.length === 0) {
		return {
			ok: false,
			errors: [`no release matches "${tag}" or "${version}" — refusing to pass`],
		};
	}
	if (matches.length > 1) {
		const list = matches.map((r) => `#${r.id} (${r.tag_name}, ${r.draft ? "draft" : "published"})`).join(", ");
		return { ok: false, errors: [`${matches.length} releases match ${tag}: ${list} — resolve to exactly one`] };
	}
	const [match] = matches;
	if (!match) return { ok: false, errors: ["internal: empty match"] };
	if (!match.draft) {
		return {
			ok: false,
			errors: [`release #${match.id} (${match.tag_name}) is already published — refusing to modify a published release`],
		};
	}
	const warnings: string[] = [];
	if (match.tag_name !== tag) {
		warnings.push(
			`draft #${match.id} carries unprefixed tag "${match.tag_name}" instead of "${tag}" — rename to "${tag}" before publishing`,
		);
	}
	return { ok: true, release: match, warnings };
}

// ---------------------------------------------------------------------------
// Packaging-config drift guard
// ---------------------------------------------------------------------------

export function verifyConfigAssumptions(config: unknown, pkg: unknown): { ok: true } | { ok: false; errors: Issues } {
	const errors: Issues = [];
	const bad = (message: string) => errors.push(message);
	if (!isPlainObject(pkg) || typeof pkg.version !== "string") bad("package.json has no string version");
	if (!isPlainObject(pkg) || pkg.name !== PACKAGE_NAME) bad(`package.json name is no longer "${PACKAGE_NAME}"`);
	if (!isPlainObject(config)) {
		return { ok: false, errors: ["electron-builder.yml did not parse to a mapping", ...errors] };
	}
	if (config.appId !== APP_ID) bad(`appId is ${JSON.stringify(config.appId)}, expected "${APP_ID}"`);
	if (config.productName !== PRODUCT_NAME) bad(`productName is ${JSON.stringify(config.productName)}, expected "${PRODUCT_NAME}"`);
	if (config.asar !== true) bad("asar must remain true in electron-builder.yml");
	if (!isPlainObject(config.win)) {
		bad("win section missing in electron-builder.yml");
	} else {
		if (config.win.artifactName !== WIN_ARTIFACT_NAME) {
			bad(`win.artifactName changed (${JSON.stringify(config.win.artifactName)}), expected "${WIN_ARTIFACT_NAME}"`);
		}
		const targets = Array.isArray(config.win.target) ? config.win.target : [];
		const hasNsisX64 = targets.some(
			(t) => isPlainObject(t) && t.target === "nsis" && Array.isArray(t.arch) && t.arch.includes("x64"),
		);
		if (!hasNsisX64) {
			bad(`win.target must include { target: "nsis", arch: ["x64"] } (got ${JSON.stringify(config.win.target)})`);
		}
	}
	if (errors.length > 0) {
		errors.push("packaging config drifted from verified shapes — update scripts/verify-release.ts expectations");
		return { ok: false, errors };
	}
	return { ok: true };
}

// ---------------------------------------------------------------------------
// Asset inventory & update-feed verification
// ---------------------------------------------------------------------------

export function verifyAssets(release: ReleaseRecord, expected: ExpectedAssets): { ok: true } | { ok: false; errors: Issues } {
	const errors: Issues = [];
	const seen = new Map<string, ReleaseAsset>();
	for (const asset of release.assets) {
		if (seen.has(asset.name)) errors.push(`duplicate asset name on the release: ${asset.name}`);
		else seen.set(asset.name, asset);
		if (asset.state !== "uploaded") errors.push(`${asset.name}: state is "${asset.state}", not "uploaded"`);
		if (!(asset.size > 0)) errors.push(`${asset.name}: zero-size asset (size=${asset.size})`);
		if (!expected.files.includes(asset.name)) {
			errors.push(`${asset.name}: unexpected asset — not in expected set`);
		}
	}
	for (const name of expected.files) {
		if (!seen.has(name)) errors.push(`${name}: missing from the release`);
	}
	if (errors.length > 0) return { ok: false, errors };
	return { ok: true };
}

export function isPlainAssetName(url: unknown): url is string {
	return typeof url === "string" && url !== "" && url !== "." && url !== ".." &&
		!url.includes("/") && !url.includes("\\") && !url.includes(":") && !url.includes("?") && !url.includes("#") && !url.startsWith("~");
}

const SHA512_BASE64 = /^[A-Za-z0-9+/]{80,}={0,2}$/;

type FeedFileEntry = { url: string; sha512: string; size: number };

export function verifyMetadataFiles(
	files: Record<string, string>,
	release: ReleaseRecord,
	expected: ExpectedAssets,
): { ok: true } | { ok: false; errors: Issues } {
	const errors: Issues = [];
	const byName = new Map(release.assets.map((asset) => [asset.name, asset]));
	const feedName = expected.win.feed;
	const content = files[feedName];
	if (content == null) {
		return { ok: false, errors: [`${feedName}: not downloaded (or empty) — cannot verify the update feed`] };
	}
	let info: unknown;
	try {
		info = yaml.load(content);
	} catch (error) {
		return { ok: false, errors: [`${feedName}: does not parse as YAML (${String(error)})`] };
	}
	if (!isPlainObject(info)) {
		return { ok: false, errors: [`${feedName}: top level is not a mapping`] };
	}
	if (info.version !== expected.version) {
		errors.push(`${feedName}: version is ${JSON.stringify(info.version)}, expected "${expected.version}"`);
	}
	if (!Array.isArray(info.files) || info.files.length === 0) {
		errors.push(`${feedName}: no files[] entries`);
		return { ok: false, errors };
	}
	const entries: FeedFileEntry[] = [];
	for (const [index, entry] of info.files.entries()) {
		if (!isPlainObject(entry)) {
			errors.push(`${feedName}: files[${index}] is not a mapping`);
			continue;
		}
		const { url, sha512, size } = entry;
		if (!isPlainAssetName(url)) {
			errors.push(`${feedName}: files[${index}].url is not a bare asset name (${JSON.stringify(url)})`);
			continue;
		}
		if (typeof sha512 !== "string" || !SHA512_BASE64.test(sha512)) {
			errors.push(`${feedName}: files[${index}] (${url}): sha512 is not a base64 digest`);
			continue;
		}
		if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) {
			errors.push(`${feedName}: files[${index}] (${url}): size must be a positive integer`);
			continue;
		}
		entries.push({ url, sha512, size });
	}
	if (errors.length > 0) return { ok: false, errors };

	const urls = entries.map((e) => e.url);
	for (const entry of entries) {
		const asset = byName.get(entry.url);
		if (!asset) {
			errors.push(`${feedName}: references "${entry.url}" which is not an asset of release #${release.id}`);
		} else if (asset.size !== entry.size) {
			errors.push(`${feedName}: "${entry.url}" size ${entry.size} ≠ release asset size ${asset.size}`);
		}
	}
	if (urls.length !== 1 || urls[0] !== expected.win.exe) {
		errors.push(`${feedName}: references [${urls.join(", ")}] but must reference exactly [${expected.win.exe}]`);
	}
	const first = entries[0];
	if (first) {
		if (info.path !== first.url) {
			errors.push(`${feedName}: top-level path is ${JSON.stringify(info.path)}, must be "${first.url}"`);
		}
		if (info.sha512 !== first.sha512) {
			errors.push(`${feedName}: top-level sha512 does not match files[0] (${first.url})`);
		}
	}
	return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

// ---------------------------------------------------------------------------
// Local pre-release matrix runner (`verify-release.ts local`)
// ---------------------------------------------------------------------------

interface LocalGateStep {
	name: string;
	script: string;
}

export function localGateSteps(skipSmoke: boolean): LocalGateStep[] {
	const steps: LocalGateStep[] = [
		{ name: "SDK type sync", script: "plugins:check-sdk" },
		{ name: "Electron dep closure", script: "electron:check-deps" },
		{ name: "TypeScript typecheck", script: "typecheck" },
		{ name: "ESLint architecture & hygiene", script: "lint" },
		{ name: "Unit & render test suite", script: "test" },
	];
	if (!skipSmoke) {
		steps.push(
			{ name: "Provider runtime smoke", script: "smoke:providers" },
			{ name: "Standalone server & core plugins smoke", script: "smoke:server" },
		);
	}
	return steps;
}

function runLocalGate(skipSmoke: boolean): number {
	const repo = loadRepoConfig();
	if (!repo.ok) return fail(repo.errors);
	const assumptions = verifyConfigAssumptions(repo.config, repo.pkg);
	if (!assumptions.ok) return fail(assumptions.errors);
	const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
	const steps = localGateSteps(skipSmoke);
	const started = Date.now();
	console.log(`[verify-release] packaging config verified (${PRODUCT_NAME} v${(repo.pkg as { version: string }).version})`);
	for (const step of steps) {
		const t0 = Date.now();
		console.log(`\n[verify-release] ▶ ${step.name} (npm run ${step.script})`);
		const r = spawnSync(npmCmd, ["run", step.script], {
			cwd: process.cwd(),
			stdio: "inherit",
			shell: process.platform === "win32",
		});
		const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
		if (r.error || (r.status ?? 1) !== 0) {
			console.error(`[verify-release] ✖ ${step.name} failed after ${elapsed}s`);
			return r.status ?? 1;
		}
		console.log(`[verify-release] ✔ ${step.name} passed in ${elapsed}s`);
	}
	console.log(`\n[verify-release] OK: all ${steps.length} local release gates passed in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
	return 0;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage(): string {
	return [
		"usage:",
		"  verify-release.ts local [--skip-smoke]",
		"  verify-release.ts select <releases.json> --tag <tag>",
		"  verify-release.ts verify <releases.json> <metadata-dir> --tag <tag>",
	].join("\n");
}

function readJson(file: string): { ok: true; value: unknown } | { ok: false; error: string } {
	let source: string;
	try {
		source = fs.readFileSync(file, "utf8");
	} catch (error) {
		return { ok: false, error: `cannot read ${file}: ${String(error)}` };
	}
	try {
		return { ok: true, value: JSON.parse(source) };
	} catch (error) {
		return { ok: false, error: `${file} is not valid JSON: ${String(error)}` };
	}
}

function loadReleases(file: string): { ok: true; releases: ReleaseRecord[] } | { ok: false; errors: Issues } {
	const json = readJson(file);
	if (!json.ok) return { ok: false, errors: [json.error] };
	const normalized = normalizeReleasePages(json.value);
	if (!normalized.ok) return normalized;
	return parseReleases(normalized.releases);
}

function loadRepoConfig(): { ok: true; pkg: unknown; config: unknown } | { ok: false; errors: Issues } {
	const pkg = readJson("package.json");
	if (!pkg.ok) return { ok: false, errors: [pkg.error] };
	let configSource: string;
	try {
		configSource = fs.readFileSync("electron-builder.yml", "utf8");
	} catch (error) {
		return { ok: false, errors: [`cannot read electron-builder.yml: ${String(error)}`] };
	}
	try {
		return { ok: true, pkg: pkg.value, config: yaml.load(configSource) };
	} catch (error) {
		return { ok: false, errors: [`electron-builder.yml does not parse as YAML: ${String(error)}`] };
	}
}

function fail(errors: Issues): number {
	for (const error of errors) console.error(`ERROR: ${error}`);
	console.error("FAILED: release verification gate found problems.");
	return 1;
}

function parseArgs(argv: string[]): {
	ok: true;
	command: "local" | "select" | "verify";
	positional: string[];
	tag?: string;
	skipSmoke: boolean;
} | { ok: false; errors: Issues } {
	const positional: string[] = [];
	let tag: string | undefined;
	let skipSmoke = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--tag") {
			tag = argv[++i];
			if (!tag) return { ok: false, errors: ["--tag needs a value"] };
		} else if (arg === "--skip-smoke") {
			skipSmoke = true;
		} else {
			positional.push(arg);
		}
	}
	const [command] = positional;
	if (command !== "local" && command !== "select" && command !== "verify") {
		return { ok: false, errors: [usage()] };
	}
	return { ok: true, command, positional: positional.slice(1), tag, skipSmoke };
}

function main(argv: string[]): number {
	const parsed = parseArgs(argv);
	if (!parsed.ok) return fail(parsed.errors);
	if (parsed.command === "local") return runLocalGate(parsed.skipSmoke);

	const releasesFile = parsed.positional[0];
	if (parsed.tag == null) return fail(["--tag is required (e.g. v1.0.0-beta)"]);
	if (releasesFile == null) return fail([usage()]);
	const repo = loadRepoConfig();
	if (!repo.ok) return fail(repo.errors);
	const versioned = checkVersion(isPlainObject(repo.pkg) ? repo.pkg.version : undefined);
	if (!versioned.ok) return fail(versioned.errors);
	const expectedTag = `v${versioned.version}`;
	if (parsed.tag !== expectedTag) {
		return fail([`tag ${parsed.tag} does not equal "v" + package.json version ("${expectedTag}")`]);
	}
	const releases = loadReleases(releasesFile);
	if (!releases.ok) return fail(releases.errors);
	const expected = expectedAssets(versioned.version);

	if (parsed.command === "select") {
		const selection = selectDraft(releases.releases, parsed.tag, versioned.version);
		if (!selection.ok) return fail(selection.errors);
		for (const warning of selection.warnings) console.error(`WARNING: ${warning}`);
		process.stdout.write(`${JSON.stringify({
			releaseId: selection.release.id,
			tag: parsed.tag,
			matchedTagName: selection.release.tag_name,
			warnings: selection.warnings,
			assets: selection.release.assets.map((a) => ({ id: a.id, name: a.name, size: a.size, state: a.state })),
		}, null, "\t")}\n`);
		return 0;
	}

	const metadataDir = parsed.positional[1];
	if (metadataDir == null) return fail([usage()]);
	const errors: Issues = [];
	const assumptions = verifyConfigAssumptions(repo.config, repo.pkg);
	if (!assumptions.ok) errors.push(...assumptions.errors);
	const selection = selectDraft(releases.releases, parsed.tag, versioned.version);
	if (!selection.ok) return fail([...errors, ...selection.errors]);
	console.log(`draft release #${selection.release.id} — tag "${selection.release.tag_name}"`);
	for (const warning of selection.warnings) console.log(`WARNING: ${warning}`);
	const assets = verifyAssets(selection.release, expected);
	if (!assets.ok) errors.push(...assets.errors);
	const files: Record<string, string> = {};
	try {
		files[expected.win.feed] = fs.readFileSync(path.join(metadataDir, expected.win.feed), "utf8");
	} catch {
		/* verifyMetadataFiles reports missing feed by name */
	}
	const metadata = verifyMetadataFiles(files, selection.release, expected);
	if (!metadata.ok) errors.push(...metadata.errors);
	if (errors.length > 0) return fail(errors);
	console.log(`assets: ${expected.files.length}/${expected.files.length} expected files present, non-zero size, and "uploaded"`);
	console.log(`feed: ${expected.win.feed} parses, carries version ${versioned.version}, and references only ${expected.win.exe}`);
	console.log(`OK: draft for ${parsed.tag} is complete and consistent.`);
	return 0;
}

const invokedAsCli = process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsCli) process.exitCode = main(process.argv.slice(2));
