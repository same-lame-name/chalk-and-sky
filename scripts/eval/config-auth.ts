/**
 * Deterministic eval `auth.json` + `settings.json` loader and secret-safe Startup
 * Provenance Banner (`scripts/eval/config-auth.ts`, `IMP-0b`).
 *
 * Zero invented config formats — uses Chalk & Sky's exact two standard files:
 *  - `brainworkbench/.eval/auth.json`     (or `--auth-file <path>`)
 *  - `brainworkbench/.eval/settings.json` (or `--settings-file <path>`)
 *
 * Simply copy-paste `auth.json` and `settings.json` from AppData into `brainworkbench/.eval/`
 * (gitignored) and tweak model slots whenever you want.
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { AUTH_FILE, ROOT } from "../../config.ts";
import { authEnvRecord } from "../../src/core/auth-env.ts";
import { AUTH_PROVIDER_KEYS } from "../../src/core/auth-keys.ts";
import { sanitizeUserSettings, type UserSettings } from "../../src/core/index.ts";
import { providerKeyPresent } from "../../src/server/keys.ts";

export const DEFAULT_EVAL_DIR = path.join(ROOT, ".eval");
export const DEFAULT_EVAL_AUTH_FILE = path.join(DEFAULT_EVAL_DIR, "auth.json");
export const DEFAULT_EVAL_SETTINGS_FILE = path.join(DEFAULT_EVAL_DIR, "settings.json");

export interface ResolvedEvalAuthSource {
	readonly kind: "cli-flag" | "eval-dir" | "env-var" | "repo-default";
	readonly resolvedPath: string;
	readonly exists: boolean;
}

export interface ResolvedEvalSettingsSource {
	readonly kind: "cli-flag" | "eval-dir" | "none";
	readonly resolvedPath?: string;
	readonly settings: UserSettings | null;
}

/** Resolve which `auth.json` is authoritative for this eval run. */
export function resolveEvalAuthPath(explicitAuthFile?: string): ResolvedEvalAuthSource {
	if (explicitAuthFile) {
		const resolvedPath = path.resolve(explicitAuthFile);
		return { kind: "cli-flag", resolvedPath, exists: fs.existsSync(resolvedPath) };
	}
	if (fs.existsSync(DEFAULT_EVAL_AUTH_FILE)) {
		return { kind: "eval-dir", resolvedPath: DEFAULT_EVAL_AUTH_FILE, exists: true };
	}
	if (process.env.LH_AUTH_FILE) {
		const resolvedPath = path.resolve(process.env.LH_AUTH_FILE);
		return { kind: "env-var", resolvedPath, exists: fs.existsSync(resolvedPath) };
	}
	return { kind: "repo-default", resolvedPath: AUTH_FILE, exists: fs.existsSync(AUTH_FILE) };
}

/** Load and sanitize an optional `settings.json` from `--settings-file` or `brainworkbench/.eval/settings.json`. */
export function loadEvalSettingsFile(explicitSettingsFile?: string): ResolvedEvalSettingsSource {
	const kind: "cli-flag" | "eval-dir" | "none" = explicitSettingsFile
		? "cli-flag"
		: fs.existsSync(DEFAULT_EVAL_SETTINGS_FILE)
			? "eval-dir"
			: "none";
	if (kind === "none") return { kind: "none", settings: null };

	const resolvedPath = path.resolve(explicitSettingsFile ?? DEFAULT_EVAL_SETTINGS_FILE);
	if (!fs.existsSync(resolvedPath)) {
		throw new Error(`Eval settings file not found: ${resolvedPath}`);
	}
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(resolvedPath, "utf8"));
	} catch (err) {
		throw new Error(
			`Failed to parse eval settings.json at ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
	const sanitized = sanitizeUserSettings(raw);
	if (!sanitized) {
		throw new Error(`Invalid eval settings.json at ${resolvedPath}: expected a valid Chalk & Sky settings object`);
	}
	return { kind, resolvedPath, settings: sanitized };
}

export interface AppliedAuthFileResult {
	readonly resolvedPath: string;
	readonly loadedKeys: readonly string[];
	readonly shadowedByEnv: readonly string[];
}

/**
 * Deterministically load an auth JSON file (`--auth-file` or `.eval/auth.json`),
 * clearing any default repo `brainworkbench/auth.json` fill-gap keys first while
 * strictly preserving real shell environment variables (env-wins precedence).
 */
export function applyExplicitAuthFile(authFilePath: string): AppliedAuthFileResult {
	const resolvedPath = path.resolve(authFilePath);
	if (!fs.existsSync(resolvedPath)) {
		throw new Error(`Auth file not found: ${resolvedPath}`);
	}
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(resolvedPath, "utf8"));
	} catch (err) {
		throw new Error(`Failed to parse auth JSON at ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error(`Invalid auth file at ${resolvedPath}: expected a flat { VAR: value } JSON object`);
	}

	const envRec = authEnvRecord();
	for (const name of [...envRec.fillGap]) {
		if (!envRec.realEnv.has(name)) {
			delete process.env[name];
		}
		envRec.fillGap.delete(name);
	}

	const loadedKeys: string[] = [];
	const shadowedByEnv: string[] = [];
	for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof val !== "string" || !val.trim()) continue;
		if (envRec.realEnv.has(key)) {
			shadowedByEnv.push(key);
			continue;
		}
		process.env[key] = val.trim();
		envRec.fillGap.add(key);
		loadedKeys.push(key);
	}

	return { resolvedPath, loadedKeys, shadowedByEnv };
}

/** Describe where a provider's credential comes from without ever printing secret values. */
export function describeProviderCredentialSource(provider: string, activeAuthPath?: string): {
	readonly ready: boolean;
	readonly source: string;
} {
	if (provider === "antigravity") {
		const ready = providerKeyPresent(provider);
		return { ready, source: ready ? "agy-acp(ready)" : "MISSING(agy binary or antigravity.enabled)" };
	}
	if (provider === "claude-code") {
		const ready = providerKeyPresent(provider);
		return { ready, source: ready ? "claude-cli(ready)" : "MISSING(claude binary)" };
	}
	const info = AUTH_PROVIDER_KEYS.find((p) => p.id === provider);
	if (!info) {
		const ready = providerKeyPresent(provider);
		return { ready, source: ready ? "provider-ready" : "MISSING" };
	}
	const envRec = authEnvRecord();
	const envVar = info.envVar;
	const legacy = info.legacyEnvVar;
	const hasRealEnv = envRec.realEnv.has(envVar) || (legacy !== undefined && envRec.realEnv.has(legacy));
	const hasVal = Boolean(process.env[envVar] || (legacy && process.env[legacy]));
	if (hasRealEnv) return { ready: true, source: `env(${envVar})` };
	if (hasVal) {
		const fileLabel = activeAuthPath ? path.basename(activeAuthPath) : path.basename(AUTH_FILE);
		return { ready: true, source: `file(${fileLabel}:${envVar})` };
	}
	const ready = providerKeyPresent(provider);
	return { ready, source: ready ? `file(${envVar})` : `MISSING(${envVar})` };
}

/** Safely resolve the short git HEAD SHA for provenance stamping (never throws). */
export function resolveGitHeadSha(): string | null {
	try {
		const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
			cwd: ROOT,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return sha || null;
	} catch {
		return null;
	}
}

export function formatEvalProvenanceBanner(params: {
	readonly authSource: ResolvedEvalAuthSource;
	readonly settingsSource: ResolvedEvalSettingsSource;
	readonly strongModel: string;
	readonly strongThinkingLevel?: string;
	readonly cheapModel: string;
	readonly visionModel: string;
	readonly judgeModel?: string;
	readonly budgetUsd: number;
	readonly targetsSummary: string;
	readonly repeat: number;
	readonly providers: readonly string[];
}): string {
	const authDesc = `${params.authSource.kind}: ${params.authSource.resolvedPath}${params.authSource.exists ? "" : " (absent — env/ACP only)"}`;
	const settingsDesc = params.settingsSource.resolvedPath
		? `${params.settingsSource.kind}: ${params.settingsSource.resolvedPath}`
		: "none (CLI / defaults)";
	const uniqueProviders = [...new Set(params.providers)];
	const providerBits = uniqueProviders.map((p) => {
		const st = describeProviderCredentialSource(p, params.authSource.resolvedPath);
		return `${p}=${st.source}`;
	});
	const strongLabel = params.strongThinkingLevel
		? `${params.strongModel} (thinking=${params.strongThinkingLevel})`
		: params.strongModel;
	const slotBits = [
		`strong=${strongLabel}`,
		`cheap=${params.cheapModel}`,
		`vision=${params.visionModel}`,
		...(params.judgeModel ? [`judge=${params.judgeModel}`] : []),
	];
	return [
		"----------------------------------------------------------------------",
		" Chalk & Sky Eval Provenance (Secret-Safe)",
		` Auth     : ${authDesc}`,
		` Settings : ${settingsDesc}`,
		` Slots    : ${slotBits.join(" | ")}`,
		` Creds    : ${providerBits.join(" | ")}`,
		` Targets  : ${params.targetsSummary} (repeat=${params.repeat}, budget=$${params.budgetUsd.toFixed(2)})`,
		"----------------------------------------------------------------------",
	].join("\n");
}
