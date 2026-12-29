import {
	clampThinkingLevel,
	createModels,
	getSupportedThinkingLevels,
	type Api,
	type AssistantMessage,
	type CacheRetention,
	type Model,
	type Models,
	type MutableModels,
	type Provider,
	type SimpleStreamOptions,
	type StreamFunction,
} from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { lazyApi, lazyStream } from "@earendil-works/pi-ai/api/lazy";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { type ModelRole } from "../../config.ts";
import { detectInlineProviderErrorNotice } from "../core/provider-errors.ts";
import { DEFAULT_THINKING_ORDER } from "../core/settings.ts";
import packageMetadata from "../../package.json" with { type: "json" };
import { capturePreparedBackgroundPayload } from "./background-capture.ts";
import { chatGPTModel } from "./chatgpt-bridge.ts";
import { chatGPTStream } from "./chatgpt-stream.ts";
import type { ChatGPTDispatchLifecycle } from "./chatgpt-request-cycle.ts";
import { createClaudeCodeProvider } from "./claude-code/provider.ts";
import { streamClaudeCode } from "./claude-code/stream.ts";
import { createAntigravityProvider } from "./antigravity/provider.ts";
import { streamAntigravity } from "./antigravity/stream.ts";
import { nativeSubscriptionId, nativeSubscriptionModel } from "./subscription-bridge.ts";
import { nativeSubscriptionStream } from "./subscription-stream.ts";

/** App identity is immutable and shared by Models and every native Agent.
 * Agent's default Pi attribution otherwise overrides the Models identity. */
export const APP_IDENTITY = Object.freeze({
	userAgent: Object.freeze({ custom: `${packageMetadata.name}/${packageMetadata.version}` }),
	attribution: Object.freeze({ name: packageMetadata.name, url: packageMetadata.homepage }),
});

/**
 * The one engine factory every agent's model comes from (the pi-ai swap,
 * docs/archive/pi-engine-swap.md). BYOK ALL THE WAY DOWN (owner, 2026-09-22):
 * there are no factory pins — every engine resolves from a RESOLVED SPEC
 * (the settings chain's output) and the one builder here wires it to
 * pi-ai's federated catalogs.
 *
 * An "engine" is the model + the stream function the agent loop runs on —
 * the two things a test fake replaces. Production engines resolve the model
 * from pi-ai's static catalogs and stream through the same Models
 * collection.
 */

export interface PiEngine {
	model: Model<Api>;
	streamFn: StreamFunction;
	/** The initially resolved (config-or-settings, CLAMPED) thinking level.
	 *  Custom streams re-resolve the original preference per operation. */
	level?: ThinkingLevel;
}

export type { ThinkingLevel };

// Route handlers can have separate module instances in Next.js. All of
// their collections see the same validated overlay and live resolver.
const CATALOG_KEY = Symbol.for("lh.model-catalog-overlay");
const LIVE_RESOLVER_KEY = Symbol.for("lh.live-model-resolver");
type LiveModelResolver = (provider: string, id: string) => Model<Api> | undefined;
const catalogGlobal = globalThis as typeof globalThis & {
	[CATALOG_KEY]?: ReadonlyMap<string, readonly Model<Api>[]>;
	[LIVE_RESOLVER_KEY]?: LiveModelResolver;
};

export function setModelCatalogOverlay(models: ReadonlyMap<string, readonly Model<Api>[]>): void {
	catalogGlobal[CATALOG_KEY] = models;
}

function withCatalogOverlay(provider: Provider): Provider {
	return {
		...provider,
		getModels: () => {
			const extra = catalogGlobal[CATALOG_KEY]?.get(provider.id);
			return extra?.length ? [...provider.getModels(), ...extra] : provider.getModels();
		},
		getAllModels: () => {
			const base = provider.getAllModels?.() ?? provider.getModels();
			const extra = catalogGlobal[CATALOG_KEY]?.get(provider.id);
			return extra?.length ? [...base, ...extra] : base;
		},
	};
}

let collection: ReturnType<typeof createModels> | undefined;
interface ProviderSource {
	sync(models: MutableModels): void;
	isCustom(id: string): boolean;
}
let providerSource: ProviderSource | undefined;

export function registerLiveModelResolver(resolver: LiveModelResolver): void {
	catalogGlobal[LIVE_RESOLVER_KEY] = resolver;
}

function resolveLiveModel(provider: string, id: string): Model<Api> | undefined {
	return catalogGlobal[LIVE_RESOLVER_KEY]?.(provider, id);
}

/** Configuration IO is injected by the server; the agent never imports stores. */
export function configureProviderSource(source: ProviderSource): void {
	// Server module re-evaluation can replace the source while this collection
	// survives. Retire only the previous source's routes, not built-ins.
	if (collection && providerSource) {
		for (const provider of collection.getProviders()) {
			if (providerSource.isCustom(provider.id)) collection.deleteProvider(provider.id);
		}
	}
	providerSource = source;
}

/** The process-wide pi-ai Models collection — EVERY builtin provider's
 *  catalog (model slots wave, 2026-09-20): engines and the picker resolve
 *  against all of pi-ai's per-provider catalogs, so a settings slot can pin
 *  any native model id. Auth is resolved per request by pi-ai itself from
 *  the environment (the keys seam reflects file-saved keys into env), and
 *  a provider with no key simply fails its stream with "not configured" —
 *  honest, late, and unreachable through the picker, which gates on
 *  keyPresent. */
export function piModels(options?: { syncCustom?: boolean }) {
	if (!collection) {
		collection = createModels({ identity: APP_IDENTITY });
		for (const provider of builtinProviders()) {
			// Keep the native Bedrock implementation reachable by standalone tracing.
			// Pi's default Node-only loader hides this import from bundlers. Only
			// replace its lazy forwarding; preserve the native factory's auth/catalog.
			collection.setProvider(withCatalogOverlay(provider.id === "amazon-bedrock"
				? { ...provider, ...lazyApi(() => import("@earendil-works/pi-ai/api/bedrock-converse-stream")) }
				: provider));
		}
		collection.setProvider(createClaudeCodeProvider(streamClaudeCode));
		collection.setProvider(createAntigravityProvider(streamAntigravity));
	}
	if (options?.syncCustom !== false) providerSource?.sync(collection);
	return collection;
}

export function refreshAntigravityProvider(): void {
	if (collection) {
		collection.setProvider(createAntigravityProvider(streamAntigravity));
	}
}

/** OpenRouter API key (BYOK); tests never read this — they inject engines. */
export function openRouterApiKey(): string | undefined {
	return process.env.OPENROUTER_API_KEY || undefined;
}

/** A fully-resolved model pin — the shape every engine now comes from:
 *  the settings-resolution chain's output (role override → slot, or the
 *  chat's conversation chain). thinkingLevel is OPTIONAL: unset means
 *  the baked default resolves here (owner 2026-09-22) — the first entry
 *  of DEFAULT_THINKING_ORDER the model supports. */
export interface ResolvedModelSpec {
	provider: string;
	id: string;
	thinkingLevel?: ThinkingLevel;
}

/** The first entry of the baked default order the model supports (owner,
 *  2026-09-22). A non-reasoning model reports exactly ["off"], so the
 *  order walk lands there naturally. */
function defaultThinkingLevel(model: Model<Api>): ThinkingLevel {
	const supported = getSupportedThinkingLevels(model);
	for (const level of DEFAULT_THINKING_ORDER) {
		if (supported.includes(level)) return level;
	}
	return supported[0] ?? "off";
}

const GEMINI_SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Gemini 3+ requires a signature on the first function call of each model
 * step. Pi strips foreign signatures in `google-shared.js`; use Google's
 * documented migration sentinel, leaving parallel siblings and native
 * signatures untouched (including signatures on text or thinking parts).
 * https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures
 */
export function ensureGeminiFunctionCallSignatures(payload: unknown): unknown {
	if (!isPlainRecord(payload) || !Array.isArray(payload.contents)) return payload;
	let contentsChanged = false;
	const nextContents = payload.contents.map((entry) => {
		if (!isPlainRecord(entry) || entry.role !== "model" || !Array.isArray(entry.parts)) return entry;
		const firstCall = entry.parts.findIndex((part) => isPlainRecord(part) && part.functionCall != null);
		if (firstCall === -1) return entry;
		const part = entry.parts[firstCall];
		if (typeof part.thoughtSignature === "string" && part.thoughtSignature.length > 0) return entry;
		const nextParts = entry.parts.slice();
		nextParts[firstCall] = { ...part, thoughtSignature: GEMINI_SKIP_THOUGHT_SIGNATURE };
		contentsChanged = true;
		return { ...entry, parts: nextParts };
	});
	return contentsChanged ? { ...payload, contents: nextContents } : payload;
}

function withGoogleSignatureGuard(
	model: Model<Api>,
	requestOptions: SimpleStreamOptions,
): SimpleStreamOptions {
	if (model.api !== "google-generative-ai" && model.api !== "google-vertex") {
		return requestOptions;
	}
	// Gemini 2.5 and earlier do not require signatures. Moving aliases may
	// resolve to Gemini 3 or later; do not apply this repair to Gemma or other
	// models that merely share a Google transport.
	const id = model.id.toLowerCase();
	const major = id.match(/^gemini-(\d+)/)?.[1];
	if (!(major && Number(major) >= 3) && !/^gemini-(?:flash|flash-lite|pro)-latest$/.test(id)) {
		return requestOptions;
	}
	const callerOnPayload = requestOptions.onPayload;
	return {
		...requestOptions,
		onPayload: async (payload, targetModel) => {
			const replaced = await callerOnPayload?.(payload, targetModel);
			const prepared = replaced !== undefined ? replaced : payload;
			const repaired = ensureGeminiFunctionCallSignatures(prepared);
			if (repaired !== prepared) capturePreparedBackgroundPayload(repaired, targetModel);
			return repaired;
		},
	};
}

function visibleAssistantText(message: { content: ReadonlyArray<{ type: string; text?: string }> }): string {
	let out = "";
	for (const block of message.content) {
		if (block.type === "text" && typeof block.text === "string") out += block.text;
	}
	return out;
}

const OPEN_THINK_TAGS = ["<think>", "<thought>"] as const;
const CLOSE_THINK_TAGS = ["</think>", "</thought>"] as const;
const ALL_THINK_TAGS = [...OPEN_THINK_TAGS, ...CLOSE_THINK_TAGS] as const;

function partialTagSuffixLength(text: string, tags: readonly string[]): number {
	const lower = text.toLowerCase();
	let maxHold = 0;
	for (const tag of tags) {
		const limit = Math.min(lower.length, tag.length - 1);
		for (let len = limit; len >= 1; len--) {
			if (lower.endsWith(tag.slice(0, len))) {
				if (len > maxHold) maxHold = len;
				break;
			}
		}
	}
	return maxHold;
}

/**
 * Pure incremental XML `<think>...</think>` / `<thought>...</thought>` splitter.
 * Supports both paired tags and prompt-prefixed models (DeepSeek-R1/Qwen/vLLM)
 * that emit reasoning followed by an orphan `</think>` or `</thought>`.
 * NEVER matches bare words like "thinking" and holds back 0 chars on normal prose
 * without `<`.
 */
export class StreamingThinkingTagSplitter {
	#inThinking = false;
	#activeCloseTag = "</think>";
	#pending = "";
	#hadTags = false;
	#orphanClosed = false;

	get hadThinkingTags(): boolean {
		return this.#hadTags;
	}

	get inThinking(): boolean {
		return this.#inThinking;
	}

	get orphanClosed(): boolean {
		return this.#orphanClosed;
	}

	push(chunk: string): { thinkingDelta: string; textDelta: string; orphanClosedNow: boolean } {
		if (!chunk) return { thinkingDelta: "", textDelta: "", orphanClosedNow: false };
		this.#pending += chunk;
		let thinkingDelta = "";
		let textDelta = "";
		let orphanClosedNow = false;

		while (this.#pending.length > 0) {
			const lower = this.#pending.toLowerCase();
			if (this.#inThinking) {
				const closeIdx = lower.indexOf(this.#activeCloseTag);
				if (closeIdx >= 0) {
					thinkingDelta += this.#pending.slice(0, closeIdx);
					this.#pending = this.#pending.slice(closeIdx + this.#activeCloseTag.length);
					this.#inThinking = false;
					continue;
				}
				const hold = partialTagSuffixLength(this.#pending, [this.#activeCloseTag]);
				const safeLen = this.#pending.length - hold;
				if (safeLen > 0) {
					thinkingDelta += this.#pending.slice(0, safeLen);
					this.#pending = this.#pending.slice(safeLen);
				}
				break;
			}

			let bestOpenIdx = -1;
			let bestOpenTag = "";
			for (const tag of OPEN_THINK_TAGS) {
				const idx = lower.indexOf(tag);
				if (idx >= 0 && (bestOpenIdx === -1 || idx < bestOpenIdx)) {
					bestOpenIdx = idx;
					bestOpenTag = tag;
				}
			}
			let bestCloseIdx = -1;
			let bestCloseTag = "";
			for (const tag of CLOSE_THINK_TAGS) {
				const idx = lower.indexOf(tag);
				if (idx >= 0 && (bestCloseIdx === -1 || idx < bestCloseIdx)) {
					bestCloseIdx = idx;
					bestCloseTag = tag;
				}
			}

			// Orphan closing tag (prompt-prefixed DeepSeek-R1/Qwen/vLLM): ONLY before any
			// opening think tag has been seen (`!this.#hadTags`), so visible prose that
			// later discusses `</think>` after a normal `<think>...</think>` is never re-parsed.
			if (!this.#hadTags && bestCloseIdx >= 0 && (bestOpenIdx === -1 || bestCloseIdx < bestOpenIdx)) {
				this.#hadTags = true;
				thinkingDelta += textDelta + this.#pending.slice(0, bestCloseIdx);
				textDelta = "";
				this.#orphanClosed = true;
				orphanClosedNow = true;
				this.#pending = this.#pending.slice(bestCloseIdx + bestCloseTag.length);
				continue;
			}

			if (bestOpenIdx >= 0) {
				this.#hadTags = true;
				textDelta += this.#pending.slice(0, bestOpenIdx);
				this.#pending = this.#pending.slice(bestOpenIdx + bestOpenTag.length);
				this.#inThinking = true;
				this.#activeCloseTag = bestOpenTag === "<thought>" ? "</thought>" : "</think>";
				continue;
			}

			const hold = partialTagSuffixLength(this.#pending, this.#hadTags ? OPEN_THINK_TAGS : ALL_THINK_TAGS);
			const safeLen = this.#pending.length - hold;
			if (safeLen > 0) {
				textDelta += this.#pending.slice(0, safeLen);
				this.#pending = this.#pending.slice(safeLen);
			}
			break;
		}
		return { thinkingDelta, textDelta, orphanClosedNow };
	}

	flush(): { thinkingDelta: string; textDelta: string } {
		if (!this.#pending) return { thinkingDelta: "", textDelta: "" };
		const remainder = this.#pending;
		this.#pending = "";
		// Unterminated <think>... routes remainder into thinking so raw tags never leak to visible text.
		return this.#inThinking
			? { thinkingDelta: remainder, textDelta: "" }
			: { thinkingDelta: "", textDelta: remainder };
	}
}

/** Split a full text string containing `<think>...</think>` / `<thought>...</thought>` (or orphan `</think>`) into clean blocks. */
export function splitThinkingTaggedText(text: string): { thinking: string; text: string; hadThinkingTags: boolean } {
	if (!text.includes("<")) return { thinking: "", text, hadThinkingTags: false };
	const splitter = new StreamingThinkingTagSplitter();
	const a = splitter.push(text);
	const b = splitter.flush();
	const thinking = (a.thinkingDelta + b.thinkingDelta).trim();
	const visible = (a.textDelta + b.textDelta).replace(/^\s+/, "");
	return { thinking, text: visible, hadThinkingTags: splitter.hadThinkingTags };
}

function normalizeMessageThinkingTags(message: AssistantMessage): AssistantMessage {
	let changed = false;
	const nextContent: AssistantMessage["content"] = [];
	for (const block of message.content) {
		if (block.type === "text" && block.text.includes("<")) {
			const split = splitThinkingTaggedText(block.text);
			if (split.hadThinkingTags) {
				changed = true;
				if (split.thinking) nextContent.push({ type: "thinking", thinking: split.thinking });
				if (split.text) nextContent.push({ ...block, text: split.text });
				continue;
			}
		}
		nextContent.push(block);
	}
	return changed ? { ...message, content: nextContent } : message;
}

function lastContentIndexOfType(message: AssistantMessage, type: "thinking" | "text", fallback: number): number {
	for (let i = message.content.length - 1; i >= 0; i--) {
		if (message.content[i]?.type === type) return i;
	}
	return fallback;
}

/**
 * Custom OpenAI-compatible transport normalizer: converts inline `<think>...</think>`,
 * `<thought>...</thought>`, and prompt-prefixed orphan `</think>`/`</thought>` blocks
 * emitted inside `text_delta` into structured `{ type: "thinking" }` blocks BEFORE
 * `pi-agent-core` appends them to `agent.state.messages` or persists them to `workbench.db`.
 *
 * Normal turns without think tags forward every event verbatim with 0-char holdback.
 */
export function withThinkingTagNormalizer(
	source: ReturnType<StreamFunction>,
	fallbackModel: Model<Api>,
	signal?: AbortSignal,
): AssistantMessageEventStream {
	const output = new AssistantMessageEventStream();
	void (async () => {
		const splitter = new StreamingThinkingTagSplitter();
		let sawTaggedDelta = false;
		let thinkingStarted = false;
		let thinkingAccumulated = "";
		let thinkingContentIndex = 0;
		let preTagTextAccumulated = "";
		try {
			const stream = await source;
			for await (const event of stream) {
				if (event.type === "text_delta") {
					const { thinkingDelta, textDelta, orphanClosedNow } = splitter.push(event.delta);
					if (!splitter.hadThinkingTags && !sawTaggedDelta) {
						preTagTextAccumulated += textDelta;
						if (textDelta === event.delta) {
							output.push(event);
							continue;
						}
						if (textDelta) {
							output.push({
								...event,
								delta: textDelta,
							});
						}
						continue;
					}
					sawTaggedDelta = true;
					const normalizedPartial = normalizeMessageThinkingTags(event.partial);
					const combinedThinkingDelta = orphanClosedNow && preTagTextAccumulated
						? preTagTextAccumulated + thinkingDelta
						: thinkingDelta;
					if (orphanClosedNow) preTagTextAccumulated = "";
					if (combinedThinkingDelta) {
						if (!thinkingStarted) {
							thinkingStarted = true;
							thinkingContentIndex = lastContentIndexOfType(normalizedPartial, "thinking", event.contentIndex);
							output.push({
								type: "thinking_start",
								contentIndex: thinkingContentIndex,
								partial: normalizedPartial,
							});
						}
						thinkingAccumulated += combinedThinkingDelta;
						output.push({
							type: "thinking_delta",
							contentIndex: thinkingContentIndex,
							delta: combinedThinkingDelta,
							partial: normalizedPartial,
						});
					}
					if (thinkingStarted && !splitter.inThinking) {
						thinkingStarted = false;
						output.push({
							type: "thinking_end",
							contentIndex: thinkingContentIndex,
							content: thinkingAccumulated,
							partial: normalizedPartial,
						});
						thinkingAccumulated = "";
					}
					if (textDelta) {
						const textIdx = lastContentIndexOfType(normalizedPartial, "text", event.contentIndex);
						output.push({
							...event,
							contentIndex: textIdx,
							delta: textDelta,
							partial: normalizedPartial,
						});
					}
					continue;
				}
				if (event.type === "text_end") {
					const flushed = splitter.flush();
					if (!splitter.hadThinkingTags && !sawTaggedDelta) {
						output.push(event);
						continue;
					}
					const normalizedPartial = normalizeMessageThinkingTags(event.partial);
					if (flushed.thinkingDelta) {
						if (!thinkingStarted) {
							thinkingStarted = true;
							thinkingContentIndex = lastContentIndexOfType(normalizedPartial, "thinking", event.contentIndex);
							output.push({
								type: "thinking_start",
								contentIndex: thinkingContentIndex,
								partial: normalizedPartial,
							});
						}
						thinkingAccumulated += flushed.thinkingDelta;
						output.push({
							type: "thinking_delta",
							contentIndex: thinkingContentIndex,
							delta: flushed.thinkingDelta,
							partial: normalizedPartial,
						});
					}
					if (thinkingStarted) {
						thinkingStarted = false;
						output.push({
							type: "thinking_end",
							contentIndex: thinkingContentIndex,
							content: thinkingAccumulated,
							partial: normalizedPartial,
						});
						thinkingAccumulated = "";
					}
					const cleaned = splitThinkingTaggedText(event.content);
					const textIdx = lastContentIndexOfType(normalizedPartial, "text", event.contentIndex);
					output.push({
						...event,
						contentIndex: textIdx,
						content: cleaned.text,
						partial: normalizedPartial,
					});
					continue;
				}
				if (event.type === "done") {
					const normalizedMessage = normalizeMessageThinkingTags(event.message);
					output.push(normalizedMessage === event.message ? event : { ...event, message: normalizedMessage });
					continue;
				}
				output.push(event);
			}
		} catch (err) {
			const aborted = Boolean(signal?.aborted);
			output.push({
				type: "error",
				reason: aborted ? "aborted" : "error",
				error: {
					role: "assistant",
					api: fallbackModel.api,
					provider: fallbackModel.provider,
					model: fallbackModel.id,
					content: [],
					stopReason: aborted ? "aborted" : "error",
					errorMessage: err instanceof Error ? err.message : String(err),
					timestamp: Date.now(),
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
				},
			});
		} finally {
			output.end();
		}
	})();
	return output;
}

/**
 * Custom-proxy transport guard: intercepts short, standalone provider
 * quota/billing error envelopes emitted inside ordinary `stopReason: "stop"`
 * assistant prose and converts them into clean `stopReason: "error"` events
 * with empty content so they never pollute saved lesson transcripts.
 *
 * Scoped strictly to custom/proxy transports (ACP already runs its own check
 * in `acp-session.ts`) so direct built-in providers never risk censoring
 * tutoring discussions about HTTP 429 or API quotas.
 */
export function withInlineProviderErrorGuard(
	source: ReturnType<StreamFunction>,
	fallbackModel: Model<Api>,
	signal?: AbortSignal,
): AssistantMessageEventStream {
	const output = new AssistantMessageEventStream();
	void (async () => {
		try {
			const stream = await source;
			for await (const event of stream) {
				if (
					event.type === "done" &&
					event.message.stopReason === "stop" &&
					!event.message.content.some((block) => block.type === "toolCall")
				) {
					const notice = detectInlineProviderErrorNotice(visibleAssistantText(event.message));
					if (notice) {
						const failed = {
							...event.message,
							content: [],
							stopReason: "error" as const,
							errorMessage: notice,
						};
						output.push({ type: "error", reason: "error", error: failed });
						return;
					}
				}
				output.push(event);
			}
		} catch (err) {
			const aborted = Boolean(signal?.aborted);
			output.push({
				type: "error",
				reason: aborted ? "aborted" : "error",
				error: {
					role: "assistant",
					api: fallbackModel.api,
					provider: fallbackModel.provider,
					model: fallbackModel.id,
					content: [],
					stopReason: aborted ? "aborted" : "error",
					errorMessage: err instanceof Error ? err.message : String(err),
					timestamp: Date.now(),
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
				},
			});
		} finally {
			output.end();
		}
	})();
	return output;
}

/** The production engine for a RESOLVED spec (model slots wave,
 *  2026-09-20): provider-aware catalog lookup + thinking clamp. The API
 *  key is resolved by pi-ai itself from the environment per request (the
 *  keys seam reflects file-saved keys into env), so the engine never
 *  hardcodes OpenRouter's. */
export function piEngineForSpec(spec: ResolvedModelSpec, background: boolean | (() => boolean) = true, lifecycle?: ChatGPTDispatchLifecycle, cacheRetention?: () => CacheRetention | undefined): PiEngine {
	const models: Models = piModels();
	const nativeId = nativeSubscriptionId(spec.provider);
	const registeredModel = spec.provider === "chatgpt"
		? chatGPTModel(spec.id)
		: nativeId
			? nativeSubscriptionModel(spec.provider, spec.id)
			: (resolveLiveModel(spec.provider, spec.id) ?? models.getModel(spec.provider, spec.id));
	const custom = providerSource?.isCustom(spec.provider) ?? false;
	// Custom endpoint owners authorize image attempts independently of sparse
	// discovery metadata. Never promote the registered/catalog capabilities.
	const permitImages = (value: Model<Api>): Model<Api> => ({ ...value, input: ["text", "image"] });
	const model = custom && registeredModel ? permitImages(registeredModel) : registeredModel;
	if (!model) {
		throw new Error(`${spec.provider} catalog has no model ${spec.id}`);
	}
	// UNSET level → the baked default order (first entry the model
	// supports); SET level → pi's native nearest-clamp (model swaps keep
	// the user's intent and adapt honestly).
	const thinkingPreference = spec.thinkingLevel;
	const level = thinkingPreference
		? clampThinkingLevel(model, thinkingPreference)
		: defaultThinkingLevel(model);
	// A lesson's agent loop can stay alive through many tool calls. Remember
	// only that this is a custom route, never its configuration for that run.
	return {
		model,
		level,
		// The agent loop forwards state.thinkingLevel as `reasoning` (undefined
		// = off on pi-ai's scale). Built-ins keep the factory clamp; custom
		// requests re-resolve thinking against their current metadata below.
		streamFn: (requestModel, context, options) => {
			// Read the slot preference for every operation, not just engine creation.
			// Unset adds NOTHING: native defaults/env and explicit caller options survive.
			const retention = cacheRetention?.();
			const requestOptions: SimpleStreamOptions = {
				...options,
				...(retention !== undefined ? { cacheRetention: retention } : {}),
				reasoning: level === "off" ? undefined : level,
			};
			if (custom) {
				// Revalidate before EVERY upstream model operation, including later
				// tool-loop steps. Resolve thinking from the ORIGINAL preference (or
				// existing default order), not a previous metadata snapshot's clamp.
				// Pi retains the setup of an operation already in flight.
				const current = piModels();
				const currentModel = current.getModel(spec.provider, spec.id);
				if (!currentModel) return lazyStream(requestModel, async () => { throw new Error("The selected custom model is unavailable."); });
				const currentLevel = thinkingPreference
					? clampThinkingLevel(currentModel, thinkingPreference)
					: defaultThinkingLevel(currentModel);
				// Prevent pi-ai from emitting unsupported `prompt_cache_retention: "24h"`
				// on arbitrary custom OpenAI-compatible servers (vLLM/Ollama/LM Studio).
				const baseCustomModel = permitImages(currentModel);
				const customModel: Model<Api> =
					baseCustomModel.api === "openai-completions"
						? ({ ...baseCustomModel, compat: { ...(baseCustomModel as { compat?: Record<string, unknown> }).compat, supportsLongCacheRetention: false } } as Model<Api>)
						: baseCustomModel;
				return withInlineProviderErrorGuard(
					withThinkingTagNormalizer(
						current.streamSimple(customModel, context, { ...requestOptions, reasoning: currentLevel === "off" ? undefined : currentLevel }),
						customModel,
						requestOptions.signal,
					),
					customModel,
					requestOptions.signal,
				);
			}
			const purpose = typeof background === "function" ? background : () => background;
			const stream = spec.provider === "chatgpt" ? chatGPTStream(purpose, lifecycle) : nativeId ? nativeSubscriptionStream(models.getProvider(nativeId)!, purpose, lifecycle) : models.streamSimple.bind(models);
			// Direct Anthropic auth is resolved per request. Keep full replay: Pi's
			// message-thread fingerprint does not include that rotating credential.
			const wireModel = requestModel.provider === "anthropic" && requestModel.api === "anthropic-messages"
				? { ...requestModel, compat: { ...requestModel.compat, supportsMessageThreads: false } }
				: requestModel;
			return stream(wireModel, context, withGoogleSignatureGuard(wireModel, requestOptions));
		},
	};
}

/** The LEGACY role entry point — BYOK made it an honest THROWER (owner,
 *  2026-09-22): no factory pins exist to fall back to, and this module
 *  cannot read settings (architecture law — the agent layer never
 *  imports the server layer). Production resolves the chain in
 *  chat-handler and ALWAYS injects engines; reaching this means a
 *  wiring bug, so it fails loudly instead of guessing a model. */
export function piEngineFor(role: ModelRole): PiEngine {
	throw new Error(
		`no configured model for role "${role}" — set your model slots (settings → models)`,
	);
}
