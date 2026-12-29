/**
 * Model slot contracts, BYOK/provider-key refusal envelopes, and custom
 * OpenAI-compatible provider helpers extracted from `src/core/settings.ts`.
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { CacheRetention } from "@earendil-works/pi-ai";
import { AUTH_PROVIDER_KEYS } from "./auth-keys.ts";
import { CLAUDE_CODE_PROVIDER } from "./contracts/claude-code.ts";
import { ANTIGRAVITY_PROVIDER } from "./contracts/antigravity.ts";
import type { ModelRole } from "../../config.ts";

export const MODEL_SLOTS = ["strong", "cheap", "vision"] as const;
export type ModelSlotName = (typeof MODEL_SLOTS)[number];

export const DEFAULT_THINKING_ORDER = [
	"medium",
	"low",
	"high",
	"minimal",
	"xhigh",
	"max",
] as const satisfies readonly ThinkingLevel[];

export const MODELS_NOT_CONFIGURED_CODE = "models_not_configured" as const;
export interface ModelsNotConfigured {
	error: string;
	code: typeof MODELS_NOT_CONFIGURED_CODE;
	missing: ModelSlotName[];
}
export function modelsNotConfigured(missing: ModelSlotName[]): ModelsNotConfigured {
	return {
		error: "No model configured — set up your models first",
		code: MODELS_NOT_CONFIGURED_CODE,
		missing,
	};
}

export function isModelsRefusal(error: string | undefined): boolean {
	return !!error && error.startsWith(modelsNotConfigured([]).error);
}

export class ModelsNotConfiguredError extends Error {
	readonly envelope: ModelsNotConfigured;
	constructor(missing: ModelSlotName[]) {
		super(modelsNotConfigured(missing).error);
		this.name = "ModelsNotConfiguredError";
		this.envelope = modelsNotConfigured(missing);
	}
}

export const PROVIDER_KEY_MISSING_CODE = "provider_key_missing" as const;
export interface ProviderKeyMissing {
	error: string;
	code: typeof PROVIDER_KEY_MISSING_CODE;
	provider: string;
	slots: ModelSlotName[];
}

const PROVIDER_KEY_MISSING_TAIL = "key is set — add one in Settings → Providers";
const LEGACY_PROVIDER_KEY_MISSING_TAIL = "key is set — add one in Settings → Keys";
const CLAUDE_CODE_UNAVAILABLE = "Claude Code is unavailable. Enable and set it up in Settings → Providers.";
const ANTIGRAVITY_UNAVAILABLE = "Antigravity (ACP) is unavailable. Enable and set it up in Settings → Providers.";

export function providerKeyMissing(provider: string, slots: ModelSlotName[]): ProviderKeyMissing {
	const label = AUTH_PROVIDER_KEYS.find((p) => p.id === provider)?.label ?? provider;
	return {
		error: provider === CLAUDE_CODE_PROVIDER
			? CLAUDE_CODE_UNAVAILABLE
			: provider === ANTIGRAVITY_PROVIDER
				? ANTIGRAVITY_UNAVAILABLE
				: `No ${label} ${PROVIDER_KEY_MISSING_TAIL}`,
		code: PROVIDER_KEY_MISSING_CODE,
		provider,
		slots,
	};
}

export function isProviderKeyRefusal(error: string | undefined): boolean {
	return !!error && (
		error.endsWith(PROVIDER_KEY_MISSING_TAIL) ||
		error.endsWith(LEGACY_PROVIDER_KEY_MISSING_TAIL) ||
		error === CLAUDE_CODE_UNAVAILABLE ||
		error === ANTIGRAVITY_UNAVAILABLE
	);
}

export class ProviderKeyMissingError extends Error {
	readonly envelope: ProviderKeyMissing;
	constructor(provider: string, slots: ModelSlotName[]) {
		const envelope = providerKeyMissing(provider, slots);
		super(envelope.error);
		this.name = "ProviderKeyMissingError";
		this.envelope = envelope;
	}
}

export const CACHE_RETENTIONS = ["none", "short", "long"] as const satisfies readonly CacheRetention[];

export interface ModelSlot {
	cacheRetention?: CacheRetention;
	model?: { provider: string; id: string };
	thinkingLevel?: ThinkingLevel;
}

export interface ModelsSettings {
	strong?: ModelSlot;
	cheap?: ModelSlot;
	vision?: ModelSlot;
}

export const CUSTOM_MODEL_DEFAULT_CONTEXT_WINDOW = 8192;
export const CUSTOM_MODEL_DEFAULT_MAX_TOKENS = 4096;
export const CUSTOM_MODEL_PIN_FLOOR = 1;

export interface CustomModel {
	id: string;
	image?: boolean;
	reasoning?: boolean;
	context?: number;
	maxTokens?: number;
}

export interface CustomModelOverride {
	context?: number;
	maxTokens?: number;
	reasoning?: boolean;
}

export interface CustomProviderSettings {
	credentialBindingId?: string;
	authMode?: "keyless" | "apiKey";
	baseUrl?: string;
	models?: CustomModel[];
	overrides?: Record<string, CustomModelOverride>;
	manualModels?: string[];
}

export function parseModelIds(raw: unknown): string[] {
	const items = typeof raw === "string" ? raw.split(/[\s,]+/) : Array.isArray(raw) ? raw : [];
	const ids = items.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean);
	return [...new Set(ids)];
}

export function normalizeBaseUrl(raw: string): string {
	const value = raw.trim();
	if (!value) return "";
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return "";
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return "";
	if (url.username || url.password || url.search || url.hash || value.includes("?") || value.includes("#")) return "";
	return url.toString().replace(/\/+$/, "");
}

export function customProviderUsable(
	cp: CustomProviderSettings | undefined,
): cp is CustomProviderSettings & { baseUrl: string } {
	return Boolean(cp?.baseUrl);
}

export function slotsConfigured(models: ModelsSettings | undefined): boolean {
	return Boolean(models?.strong?.model && models?.cheap?.model && models?.vision?.model);
}

export const ROLE_SLOT: Readonly<Record<ModelRole, ModelSlotName>> = {
	prober: "strong",
	teacher: "strong",
	researcher: "cheap",
	demoBuilder: "cheap",
	extractor: "cheap",
	auditor: "cheap",
	visualMaker: "vision",
	pdfReader: "vision",
	sideQuestion: "strong",
	titler: "cheap",
	corpusCompiler: "cheap",
};
