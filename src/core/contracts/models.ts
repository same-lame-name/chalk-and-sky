/**
 * Model-catalog contracts (model-control wave, 2026-09-12) — the client-safe
 * shapes of GET /api/models and PUT /api/chats/[id]/settings responses.
 * Pure types; the server projection lives in src/server/model-catalog.ts
 * (which OWNS these shapes — the contract is defined here only so client
 * components never import from the server band).
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { BackgroundModelRole, ModelSlotName, ModelSlot } from "../settings.ts";

/** One picker row: everything the UI shows about a model, projected from
 *  pi-ai's catalog. Costs are USD per 1M tokens (the same catalog, the same
 *  units as Pi's server-side pricing calculator). */
export interface ModelCatalogEntry {
	id: string;
	name: string;
	provider: string;
	reasoning: boolean;
	input: ("text" | "image")[];
	/** False when live-discovered from a provider `/models` API that does not publish
	 *  input modalities (e.g. OpenAI, Groq, Mistral). Vision pickers float known
	 *  image-capable models first without hiding unknown-modality live models. */
	modalityKnown?: boolean;
	/** Thinking levels accepted by this model, as reported by the host catalog. */
	supportedLevels: ThinkingLevel[];
	/** Null when LearnHarness cannot estimate prices for this connection. */
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
	/** Null for native CLI aliases whose effective limits are session-specific. */
	contextWindow: number | null;
	maxTokens: number | null;
}

/** Conversation default resolved from the strong slot, used for new sessions
 * and as fallback for sessions without their own choices. An omitted thinking
 * level is selected from the host's supported-level preference at engine build. */
export interface CatalogDefaults {
	model: { provider: string; id: string };
	thinkingLevel?: ThinkingLevel;
}

/** Resolved model choice per background role: role override, then its assigned
 * tier slot. Null means no model is configured and work requiring that role
 * is unavailable; there is no implicit factory model fallback. */
export type RolePins = Record<
	BackgroundModelRole,
	{ model: { provider: string; id: string }; thinkingLevel?: ThinkingLevel } | null
>;

/** Resolved model choice for each slot tier. Null means that tier has no model;
 * configured entries include optional thinking and cache-retention preferences. */
export type SlotPins = Record<ModelSlotName, (ModelSlot & { model: { provider: string; id: string } }) | null>;

/** GET /api/models response. */
export interface ModelCatalogResponse {
	models: ModelCatalogEntry[];
	/** Strong-slot conversation default, or null when no default model is
	 * configured. A session's explicit model choice resolves separately. */
	defaults: CatalogDefaults | null;
	/** Resolved background-role models, using the same resolution as execution.
	 * Each unconfigured role is null. */
	rolePins: RolePins;
	/** Resolved strong/cheap/vision slot choices, null for each unset tier.
	 * Per-role overrides are represented in rolePins, not in these slot values. */
	slots: SlotPins;
	/** Provider/connection rows with availability flags, including disconnected
	 * providers where exposed by the host. This is not a guarantee that each
	 * provider has currently selectable models; inspect models and keyPresent. */
	providers: CatalogProvider[];
	/** Per-provider live model discovery warnings (e.g. HTTP 401 invalid key or network timeout). */
	liveErrors?: Record<string, string>;
}

export type ModelCatalogRefreshOutcome = "updated" | "unchanged" | "no-providers";

/** POST /api/models response. */
export interface ModelCatalogRefreshResponse {
	outcome: ModelCatalogRefreshOutcome;
	catalog: ModelCatalogResponse;
}

/** One row of the providers surface. */
export interface CatalogProvider {
	id: string;
	/** Credential environment-variable name; empty for subscription/native CLI routes. */
	envVar: string;
	/** Host credential/connection availability flag, not a remote health check.
	 * Custom keyless connections can be available without an API key. */
	keyPresent: boolean;
}

/** Whether a model is selectable for the Vision slot: known image-capable models,
 *  custom endpoints, or live-discovered models from providers whose `/models` API
 *  does not report modality metadata. Known image-capable models still sort first. */
export function isVisionSelectable(
	model: Pick<ModelCatalogEntry, "input" | "provider" | "modalityKnown">,
	customProviderId = "custom",
): boolean {
	return model.input.includes("image") || model.provider === customProviderId || model.modalityKnown === false;
}