/**
 * Process-global extraction run registry, serialized audit mutex, error
 * classification, usage projection, and chunking/aggregation helpers.
 */
import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRole } from "../../../config.ts";
import { ModelsNotConfiguredError, ProviderKeyMissingError } from "../../core/settings.ts";
import { classifyProviderFailure, IncompleteGenerationError } from "../../core/provider-errors.ts";
import { chunkDocument } from "../../core/chunker.ts";
import { isSubscriptionProvider } from "../subscription-connections.ts";
import { chatGPTStreamError } from "../chatgpt-stream.ts";
import { nativeSubscriptionError } from "../subscription-stream.ts";
import type { CallUsage, ExtractionStageUsage } from "../../core/contracts.ts";
import type { EmissionStats } from "../../core/graph.ts";
import { emit } from "../../core/events.ts";

export type ExtractionPhase = "queued" | "extracting" | "waiting" | "auditing" | "merging";

export interface RunningExtraction {
	chatId: string;
	part?: { i: number; n: number };
	kind: "chat" | "notes";
	label?: string;
	phase: ExtractionPhase;
	startedAt: number;
	usage: {
		extractor?: ExtractionStageUsage;
		auditor?: ExtractionStageUsage;
	};
	controller: AbortController;
}

interface LhExtractionGlobal {
	__lhExtractionRuns?: {
		running: Map<string, RunningExtraction>;
		inFlight: Set<string>;
		lastStartedAt: number;
	};
	__lhAuditLock?: { tail: Promise<void> };
	__lhExtractionErrors?: Map<string, string>;
}

const MAX_EXTRACTION_ERRORS = 200;

function extractionErrors(): Map<string, string> {
	const g = globalThis as typeof globalThis & LhExtractionGlobal;
	return (g.__lhExtractionErrors ??= new Map());
}

export function setExtractionError(chatId: string, message: string): void {
	const map = extractionErrors();
	if (map.has(chatId)) map.delete(chatId);
	map.set(chatId, message);
	while (map.size > MAX_EXTRACTION_ERRORS) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

export function extractionError(chatId: string): string | null {
	return extractionErrors().get(chatId) ?? null;
}

export function clearExtractionError(chatId: string): void {
	extractionErrors().delete(chatId);
}

export function extractionRunRegistry(): NonNullable<LhExtractionGlobal["__lhExtractionRuns"]> {
	const g = globalThis as typeof globalThis & LhExtractionGlobal;
	return (g.__lhExtractionRuns ??= { running: new Map(), inFlight: new Set(), lastStartedAt: 0 });
}

export function isChatExtractionRunning(chatId: string): boolean {
	const r = extractionRunRegistry();
	if (r.inFlight.has(chatId)) return true;
	for (const run of r.running.values()) {
		if (run.kind === "chat" && run.chatId === chatId) return true;
	}
	return false;
}

export function extractionStatuses(): RunningExtraction[] {
	return [...extractionRunRegistry().running.values()].sort((a, b) => a.startedAt - b.startedAt);
}

export function abortExtraction(chatId: string): boolean {
	let found = false;
	for (const run of extractionRunRegistry().running.values()) {
		if (run.chatId !== chatId) continue;
		run.controller.abort();
		found = true;
	}
	return found;
}

function unavailableStageMessage(provider: string | undefined): string {
	if (provider === "chatgpt") return chatGPTStreamError("model catalog");
	if (isSubscriptionProvider(provider)) return nativeSubscriptionError(provider!, "model catalog");
	return "The selected extraction model is unavailable. Check your model settings.";
}

export class ExtractionStageUnavailableError extends Error {
	constructor(
		public readonly role: ModelRole,
		public readonly provider: string | undefined,
		options?: ErrorOptions,
	) {
		super(unavailableStageMessage(provider), options);
		this.name = "ExtractionStageUnavailableError";
	}
}

export class NotesImportError extends Error {
	constructor(
		public readonly outcome: "failed" | "partial" | "aborted" | "busy",
		public readonly partialStats: EmissionStats,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "NotesImportError";
	}
}

const EXTRACTION_ERROR_FALLBACK = "Extraction failed. Check the server logs for details.";

export function formatExtractionError(err: unknown): string {
	if (err instanceof ModelsNotConfiguredError) return err.envelope.error;
	if (err instanceof ProviderKeyMissingError) return err.envelope.error;
	if (err instanceof ExtractionStageUnavailableError) return err.message;
	const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
	if (/background use (?:is off|disabled)/i.test(raw)) {
		return "Extraction requires background use. Enable it for the selected connection in Providers.";
	}
	if (/never submitted findings/i.test(raw)) {
		return "The extractor did not submit findings. Try running extraction again.";
	}
	if (/never submitted a review/i.test(raw)) {
		return "The auditor did not submit a review. Try running extraction again.";
	}
	if (err instanceof IncompleteGenerationError) {
		return "Extraction stopped early at the model's output limit. Try lowering the extraction chunk size or switching models.";
	}
	const classified = classifyProviderFailure(err);
	if (classified.kind === "billing") {
		return "Extraction failed because provider credits are exhausted. Check billing or switch models in Settings.";
	}
	if (classified.kind === "quota_exhausted") {
		return classified.resetLabel
			? `Extraction hit your provider usage limit (resets in ${classified.resetLabel}). Switch models in Settings or try later.`
			: "Extraction hit your provider usage limit. Switch models in Settings or try again later.";
	}
	if (classified.kind === "rate_limit") {
		return "Extraction was rate-limited by the provider. Try again in a moment.";
	}
	if (classified.kind === "auth" || /(?:403|forbidden)/i.test(raw)) {
		return "Extraction authentication failed. Check your provider credentials in Settings.";
	}
	if (classified.kind === "incomplete_generation") {
		return "Extraction stopped early at the model's output limit. Try lowering the extraction chunk size or switching models.";
	}
	if (classified.kind === "context_length") {
		return "Extraction exceeded the model's context limit. Try lowering the extraction chunk size.";
	}
	if (classified.kind === "network") {
		return "Extraction failed due to a network or provider timeout. Try again.";
	}
	if (/(?:model.*not found|unknown model|catalog|unavailable)/i.test(raw)) {
		return "The selected extraction model is unavailable. Check your model settings.";
	}
	return EXTRACTION_ERROR_FALLBACK;
}

export function callUsage(usage: Usage): CallUsage {
	return {
		inputTokens: usage.input,
		outputTokens: usage.output,
		cacheReadTokens: usage.cacheRead,
		cacheWriteTokens: usage.cacheWrite,
		cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
		reasoningTokens: usage.reasoning ?? 0,
	};
}

export function setExtractionPhase(
	jobKey: string,
	phase: ExtractionPhase,
	kind: "chat" | "notes",
	label?: string,
	part?: { i: number; n: number },
): void {
	const R = extractionRunRegistry();
	const prev = R.running.get(jobKey);
	if (!prev) R.lastStartedAt = Math.max(Date.now(), R.lastStartedAt + 1);
	R.running.set(jobKey, {
		chatId: prev?.chatId ?? jobKey.split("#")[0]!,
		part: prev?.part ?? part,
		kind,
		label: prev?.label ?? label,
		phase,
		startedAt: prev?.startedAt ?? R.lastStartedAt,
		usage: prev?.usage ?? {},
		controller: prev?.controller ?? new AbortController(),
	});
	emit("activity-changed", {});
}

export function finishExtractionJob(jobKey: string): void {
	extractionRunRegistry().running.delete(jobKey);
	emit("activity-changed", {});
}

export function clearChatRunningEntries(chatId: string): void {
	const running = extractionRunRegistry().running;
	for (const [key, run] of running.entries()) {
		if (run.kind === "chat" && run.chatId === chatId) running.delete(key);
	}
}

export function initExtractionStageModel(
	jobKey: string,
	stage: "extractor" | "auditor",
	model: string,
): void {
	const run = extractionRunRegistry().running.get(jobKey);
	if (!run || !model) return;
	const existing = run.usage[stage];
	if (!existing) {
		run.usage[stage] = { model, steps: [] };
	} else if (existing.model === "unknown") {
		existing.model = model;
	}
}

export function recordExtractionStep(
	jobKey: string,
	stage: "extractor" | "auditor",
	usage: CallUsage,
	model: string,
): void {
	const run = extractionRunRegistry().running.get(jobKey);
	if (!run) return;
	if (!run.usage[stage]) {
		run.usage[stage] = { model, steps: [] };
	} else if (model && run.usage[stage]!.model === "unknown") {
		run.usage[stage]!.model = model;
	}
	run.usage[stage]!.steps.push(usage);
}

/** Process-wide FIFO audit+merge critical section, abort-aware on both sides. */
export async function withAuditLock<T>(
	jobKey: string,
	kind: "chat" | "notes",
	label: string | undefined,
	critical: () => Promise<T>,
): Promise<T> {
	setExtractionPhase(jobKey, "waiting", kind, label);
	const g = globalThis as typeof globalThis & LhExtractionGlobal;
	const lock = (g.__lhAuditLock ??= { tail: Promise.resolve() });
	const prev = lock.tail;
	let release!: () => void;
	lock.tail = new Promise<void>((resolve) => (release = resolve));
	const signal = extractionRunRegistry().running.get(jobKey)?.controller.signal;
	let onAbort: (() => void) | undefined;
	const aborted = new Promise<never>((_, reject) => {
		if (!signal) return;
		onAbort = () => {
			const err = new Error("extraction aborted while waiting for the audit gate");
			err.name = "AbortError";
			reject(err);
		};
		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		await Promise.race([prev, aborted]);
		signal?.throwIfAborted();
		return await critical();
	} finally {
		if (onAbort && signal && !signal.aborted) signal.removeEventListener("abort", onAbort);
		void prev.then(release, release);
	}
}

export function aggregateExtractionJobs(
	sourceId: string,
	settled: PromiseSettledResult<EmissionStats>[],
): EmissionStats {
	const stats: EmissionStats = { nodes: 0, chains: 0 };
	let aborted = false;
	let failed = 0;
	for (const result of settled) {
		if (result.status === "fulfilled") {
			stats.nodes += result.value.nodes;
			stats.chains! += result.value.chains ?? 0;
			if (result.value.droppedChains) {
				stats.droppedChains = (stats.droppedChains ?? 0) + result.value.droppedChains;
			}
			continue;
		}
		const err = result.reason;
		if (err instanceof Error && err.name === "AbortError") aborted = true;
		else {
			failed++;
			console.error(`[extraction ${sourceId}] job failed (isolated):`, err);
		}
	}
	if (aborted) {
		console.info(
			`[extraction ${sourceId}] aborted — merged chunks keep their coverage, the rest stay uncovered for the next run`,
		);
	}
	if (failed > 0) {
		console.error(`[extraction ${sourceId}] ${failed} job(s) failed; successful jobs still merged`);
	}
	return stats;
}

export function notesView(input: { filePath: string; text: string; part?: { i: number; n: number } }): string {
	const part = input.part && input.part.n > 1 ? ` (part ${input.part.i}/${input.part.n})` : "";
	return `SOURCE (the author's personal notes): ${input.filePath}${part}\n\n${input.text}`;
}

export function chunkNotes(text: string, budget: number, options?: { sourceTitle?: string; fileName?: string }): string[] {
	if (text.trim().length === 0) return [];
	const chunks = chunkDocument(text, {
		maxTokens: Math.max(1, Math.floor(budget)),
		overlapRatio: 0.15,
		sourceTitle: options?.sourceTitle,
		fileName: options?.fileName,
	});
	return chunks.map((chunk) => chunk.contextualText);
}
