/**
 * Pure, browser-safe contract and utilities for Chalk & Sky's unified
 * cross-app Enquiry engine (Sky stars, Lessons, Side Notes, and future
 * Curriculum / Study Notes targets).
 */

export { buildSafeFtsQuery, tokenizeForFts } from "./fts-query.ts";
export { compactReferenceMarkers } from "./remark-citations.ts";

export const ENQUIRY_TARGETS = ["sky", "curriculum", "material", "chat", "side_note"] as const;
export type EnquiryTarget = (typeof ENQUIRY_TARGETS)[number];

export interface EnquiryScope {
	readonly folderIds?: readonly string[];
	readonly chatIds?: readonly string[];
	readonly curriculumId?: string;
	/** Include the curriculum's Architect `Discuss` chat (`architectChatId`) when `curriculumId` is scoped. Defaults to `false` (Ctrl+K excludes internal architect chats). */
	readonly includeArchitect?: boolean;
	readonly origin?: "all" | "lesson" | "notes";
}

export interface EnquiryRequest {
	readonly query: string;
	readonly targets: readonly EnquiryTarget[];
	readonly scope?: EnquiryScope;
	readonly limit?: number;
	readonly useSemantic?: boolean;
	/** Explicit user retry: bypass any active short-lived semantic cooldown and probe once. */
	readonly bypassSemanticCooldown?: boolean;
}

export interface EnquiryHit {
	readonly target: EnquiryTarget;
	readonly entityId: string;
	readonly title: string;
	readonly snippet: string;
	readonly href: string;
	readonly score: number;
	readonly matchKind: "lexical" | "semantic" | "hybrid";
	/** Optional contextual metadata for UI cards & agent tools. */
	readonly chatId?: string;
	readonly messageId?: string;
	readonly threadId?: string;
	readonly anchorMessageId?: string;
	readonly corpusSourceId?: string;
	readonly chunkIndex?: number;
	readonly pageStart?: number | null;
	readonly curriculumId?: string;
	readonly sourceLabel?: string;
	readonly connectionCount?: number;
}

export interface EnquiryResponse {
	readonly query: string;
	readonly hits: readonly EnquiryHit[];
	readonly semanticUsed: boolean;
	readonly degraded?: boolean;
	/** Targets whose local search threw an unexpected error; surviving targets still return cleanly. */
	readonly failedTargets?: readonly EnquiryTarget[];
	/** Per-target candidate match counts before final multi-target slicing (powers accurate Ctrl+K tab badges). */
	readonly totalCountsByTarget?: Partial<Record<EnquiryTarget, number>>;
}

/** Narrow read-only port injected into agent tools (respects layer boundaries). */
export interface EnquiryPort {
	enquire(request: EnquiryRequest, options?: { signal?: AbortSignal }): Promise<EnquiryResponse>;
}

/**
 * Expand a multi-concept query into up to `maxSubQueries` sub-queries for
 * multi-concept RRF fusion (always includes the original full query first).
 */
export function expandEnquiryQueries(query: string, maxSubQueries = 3): string[] {
	const trimmed = query.trim();
	if (!trimmed) return [];
	const cap = Math.max(1, Math.min(maxSubQueries, 5));
	const results: string[] = [trimmed];
	if (cap === 1) return results;

	const parts = trimmed
		.split(/\s+(?:vs\.?|versus|and)\s+|[,;]+/i)
		.map((p) => p.trim())
		.filter((p) => p.length >= 3 && p.toLowerCase() !== trimmed.toLowerCase());

	const seen = new Set<string>([trimmed.toLowerCase()]);
	for (const part of parts) {
		const key = part.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		results.push(part);
		if (results.length >= cap) break;
	}
	return results;
}
