import { createContext, use } from "react";
import type { NavHistoryEntry } from "./navigation-history";
import { tokenizeForFts, type EnquiryHit, type EnquiryResponse, type EnquiryTarget } from "@/src/core";

export type SearchScopeFilter = "all" | EnquiryTarget;

export const GLOBAL_SEARCH_LISTBOX_ID = "global-search-listbox";

export function globalSearchOptionId(index: number): string {
	return `global-search-opt-${index}`;
}

export const TARGET_ORDER: readonly EnquiryTarget[] = [
	"curriculum",
	"material",
	"sky",
	"chat",
	"side_note",
];

export const ALL_GROUP_PREVIEW_LIMIT = 4;

export const TARGET_LABELS: Record<EnquiryTarget, string> = {
	curriculum: "Curricula",
	material: "Materials",
	sky: "Your Sky",
	chat: "Lessons",
	side_note: "Side Notes",
};

export const SCOPE_OPTIONS: ReadonlyArray<{ id: SearchScopeFilter; label: string }> = [
	{ id: "all", label: "All" },
	{ id: "curriculum", label: "Curricula" },
	{ id: "material", label: "Materials" },
	{ id: "sky", label: "Your Sky" },
	{ id: "chat", label: "Lessons" },
	{ id: "side_note", label: "Side Notes" },
];

export interface RecentRoomItem {
	readonly id: string;
	readonly title: string;
	readonly kind: string;
	readonly href: string;
	readonly updatedAt: string;
	readonly messageCount?: number;
}

export interface GlobalSearchState {
	readonly open: boolean;
	readonly query: string;
	readonly scope: SearchScopeFilter;
	readonly loading: boolean;
	readonly isSearching: boolean;
	readonly error: string | null;
	readonly hits: readonly EnquiryHit[];
	readonly visibleHits: readonly EnquiryHit[];
	readonly countsByTarget: Record<EnquiryTarget, number>;
	readonly allTotalCount: number;
	readonly failedTargets: readonly EnquiryTarget[];
	readonly recentRooms: readonly RecentRoomItem[];
	readonly dedupedRecentRooms: readonly RecentRoomItem[];
	readonly recentVisited: readonly NavHistoryEntry[];
	readonly semanticUsed: boolean;
	readonly degraded: boolean;
	readonly activeIndex: number;
	readonly navigableCount: number;
	readonly isZeroQuery: boolean;
	readonly hasMore: boolean;
	readonly loadingMore: boolean;
	readonly remainingCount: number;
}

export interface GlobalSearchActions {
	readonly setQuery: (next: string) => void;
	readonly setScope: (next: SearchScopeFilter) => void;
	readonly setActiveIndex: (idx: number) => void;
	readonly selectHit: (hit: EnquiryHit) => void;
	readonly openHref: (href: string) => void;
	readonly retrySemantic: () => void;
	readonly loadMore: () => void;
	readonly close: () => void;
}

export interface GlobalSearchMeta {
	readonly inputRef: React.RefObject<HTMLInputElement | null>;
	readonly listRef: React.RefObject<HTMLDivElement | null>;
}

export interface GlobalSearchContextValue {
	readonly state: GlobalSearchState;
	readonly actions: GlobalSearchActions;
	readonly meta: GlobalSearchMeta;
}

export const GlobalSearchContext = createContext<GlobalSearchContextValue | null>(null);

export function useGlobalSearchContext(): GlobalSearchContextValue {
	const ctx = use(GlobalSearchContext);
	if (!ctx) throw new Error("GlobalSearch compound components must render inside <GlobalSearch.Root>");
	return ctx;
}

export function emptyTargetCounts(): Record<EnquiryTarget, number> {
	return { curriculum: 0, material: 0, sky: 0, chat: 0, side_note: 0 };
}

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strip lone unmatched `$` delimiters at snippet boundaries (e.g. when FTS
 * excerpt slicing cuts mid-equation like `...3{:}1$, since $v...`).
 */
export function sanitizeUnmatchedMathDelimiters(text: string): string {
	if (!text || !text.includes("$")) return text;
	// Count unescaped single `$` (ignoring `$$`)
	const positions: number[] = [];
	for (let i = 0; i < text.length; i++) {
		if (text[i] === "$" && text[i - 1] !== "\\" && text[i + 1] !== "$" && text[i - 1] !== "$") {
			positions.push(i);
		}
	}
	if (positions.length % 2 === 0) return text;
	// Odd number of `$` delimiters: if snippet begins with `...` or `…`, the first `$`
	// is likely a closing delimiter of a truncated equation; otherwise the last `$` is an opener.
	const trimmedStart = text.trimStart();
	const dropIdx =
		trimmedStart.startsWith("…") || trimmedStart.startsWith("...")
			? positions[0]!
			: positions[positions.length - 1]!;
	return text.slice(0, dropIdx) + text.slice(dropIdx + 1);
}

/**
 * Pure helper that splits plain (non-math, non-markdown) text into matched and
 * unmatched spans for `<mark>` term highlighting.
 */
export function splitHighlightSegments(
	text: string,
	query: string,
): Array<{ text: string; hit: boolean }> {
	if (!text) return [];
	const rawTokens = tokenizeForFts(query);
	if (rawTokens.length === 0) return [{ text, hit: false }];
	const filtered = rawTokens.length === 1 ? rawTokens : rawTokens.filter((t) => t.length >= 2);
	const unique = [...new Set(filtered.map((t) => t.toLowerCase()))].sort((a, b) => b.length - a.length);
	if (unique.length === 0) return [{ text, hit: false }];

	const re = new RegExp(`(${unique.map(escapeRegExp).join("|")})`, "gi");
	const out: Array<{ text: string; hit: boolean }> = [];
	let lastIndex = 0;
	for (const match of text.matchAll(re)) {
		const m = match[0];
		const idx = match.index ?? 0;
		if (!m) continue;
		if (idx > lastIndex) out.push({ text: text.slice(lastIndex, idx), hit: false });
		out.push({ text: m, hit: true });
		lastIndex = idx + m.length;
	}
	if (lastIndex < text.length) out.push({ text: text.slice(lastIndex), hit: false });
	return out.length > 0 ? out : [{ text, hit: false }];
}

export function buildSnapshotFromResponse(
	query: string,
	data: EnquiryResponse,
	orderedHits: readonly EnquiryHit[],
): { query: string; counts: Record<EnquiryTarget, number>; total: number } {
	const counts = emptyTargetCounts();
	if (data.totalCountsByTarget) {
		for (const t of TARGET_ORDER) {
			const raw = data.totalCountsByTarget[t];
			counts[t] = typeof raw === "number" ? raw : orderedHits.filter((h) => h.target === t).length;
		}
	} else {
		for (const h of orderedHits) counts[h.target] = (counts[h.target] ?? 0) + 1;
	}
	const total = TARGET_ORDER.reduce((sum, t) => sum + counts[t], 0);
	return { query, counts, total };
}
