import type { ChatListItem } from "@/src/core";

/**
 * PURE VIRTUALIZATION GEOMETRY FOR SIDEBAR SESSION LISTS (Phase 2B).
 *
 * Keeps the open Lessons / Practice drawer O(viewport) (~30 rows mounted
 * instead of 800+) with zero external dependencies, deterministic SSR
 * framing, exact recency headers, and keyboard-focus scroll targeting.
 */

/** Engage windowing only once a flat/loose/notebook list crosses this size so
 *  short lists pay zero spacer overhead and keep exact legacy markup. */
export const SIDEBAR_VIRTUALIZE_THRESHOLD = 60;

/** Estimated vertical pitch (px) matching `SessionRow` (py-2 + 2 truncated lines + mb-0.5)
 *  and `lessons-group` headers (pt-2.5 + pb-1 + text-xs). */
export const SIDEBAR_SESSION_ROW_HEIGHT_PX = 55;
export const SIDEBAR_GROUP_HEADER_HEIGHT_PX = 30;
export const SIDEBAR_DEFAULT_VIEWPORT_PX = 760;
export const SIDEBAR_DEFAULT_OVERSCAN_ROWS = 10;

export type SidebarVirtualRow =
	| { kind: "group"; key: string; label: string; height: number }
	| { kind: "session"; key: string; chat: ChatListItem; height: number };

export interface SidebarVirtualLayout {
	rows: SidebarVirtualRow[];
	/** Cumulative top offset of each row (`offsets.length === rows.length`). */
	offsets: number[];
	totalHeight: number;
	/** Fast `chatId -> rowIndex` map for O(1) keyboard / active / rename scroll targeting. */
	chatRowIndex: Map<string, number>;
}

/**
 * Build a flat virtual row table (optional recency group headers + sessions)
 * with precomputed cumulative vertical offsets.
 */
export function buildSidebarVirtualLayout(
	list: readonly ChatListItem[],
	options?: {
		includeRecencyGroups?: boolean;
		recencyGroupOf?: (iso: string) => string;
	},
): SidebarVirtualLayout {
	const rows: SidebarVirtualRow[] = [];
	const offsets: number[] = [];
	const chatRowIndex = new Map<string, number>();
	let y = 0;

	const includeGroups = Boolean(options?.includeRecencyGroups && options.recencyGroupOf);
	let prevGroup: string | null = null;

	for (let i = 0; i < list.length; i++) {
		const chat = list[i]!;
		if (includeGroups) {
			const group = options!.recencyGroupOf!(chat.updatedAt);
			if (group !== prevGroup) {
				prevGroup = group;
				offsets.push(y);
				rows.push({
					kind: "group",
					key: `group:${group}:${i}`,
					label: group,
					height: SIDEBAR_GROUP_HEADER_HEIGHT_PX,
				});
				y += SIDEBAR_GROUP_HEADER_HEIGHT_PX;
			}
		}
		chatRowIndex.set(chat.id, rows.length);
		offsets.push(y);
		rows.push({
			kind: "session",
			key: chat.id,
			chat,
			height: SIDEBAR_SESSION_ROW_HEIGHT_PX,
		});
		y += SIDEBAR_SESSION_ROW_HEIGHT_PX;
	}

	return { rows, offsets, totalHeight: y, chatRowIndex };
}

export interface VisibleWindowInput {
	rows: readonly SidebarVirtualRow[];
	offsets: readonly number[];
	totalHeight: number;
	/** Scroll container's current `scrollTop` (px). */
	scrollTop: number;
	/** Scroll container's visible height (`clientHeight`, px). */
	viewportHeight: number;
	/** Top offset of this list container inside the scroll container (px). */
	containerOffsetTop?: number;
	/** Number of extra rows to keep mounted above and below the viewport. */
	overscan?: number;
}

export interface VisibleWindowResult {
	startIndex: number;
	endIndex: number;
	topSpacerPx: number;
	bottomSpacerPx: number;
}

/** Binary search: first index `i` whose row bottom (`offsets[i] + height`) exceeds `targetY`. */
function findFirstVisibleIndex(
	rows: readonly SidebarVirtualRow[],
	offsets: readonly number[],
	targetY: number,
): number {
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		const bottom = offsets[mid]! + rows[mid]!.height;
		if (bottom <= targetY) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** Binary search: first index `i` whose row top (`offsets[i]`) is at or past `targetY`. */
function findFirstIndexAtOrAfter(offsets: readonly number[], targetY: number): number {
	let lo = 0;
	let hi = offsets.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (offsets[mid]! < targetY) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * Compute `[startIndex, endIndex)` slice and exact top/bottom spacer heights
 * for a virtualized sidebar list (`O(log N)`).
 */
export function computeVisibleWindow(input: VisibleWindowInput): VisibleWindowResult {
	const count = input.rows.length;
	if (count === 0) {
		return { startIndex: 0, endIndex: 0, topSpacerPx: 0, bottomSpacerPx: 0 };
	}

	const viewport =
		Number.isFinite(input.viewportHeight) && input.viewportHeight > 0
			? input.viewportHeight
			: SIDEBAR_DEFAULT_VIEWPORT_PX;
	const scrollTop = Number.isFinite(input.scrollTop) ? Math.max(0, input.scrollTop) : 0;
	const containerTop = Number.isFinite(input.containerOffsetTop) ? Math.max(0, input.containerOffsetTop!) : 0;
	const overscan = Math.max(0, Math.floor(input.overscan ?? SIDEBAR_DEFAULT_OVERSCAN_ROWS));

	const localStartY = Math.max(0, scrollTop - containerTop);
	const localEndY = Math.max(0, scrollTop + viewport - containerTop);

	// Entire list sits below the current viewport: render a minimal leading slice
	// (overscan) so scrolling down reveals rows immediately with zero blank flash.
	if (localEndY <= 0) {
		const endIndex = Math.min(count, Math.max(1, overscan));
		const renderedBottom = endIndex < count ? input.offsets[endIndex]! : input.totalHeight;
		return {
			startIndex: 0,
			endIndex,
			topSpacerPx: 0,
			bottomSpacerPx: Math.max(0, input.totalHeight - renderedBottom),
		};
	}

	// Entire list sits above the current viewport: keep only trailing overscan rows.
	if (localStartY >= input.totalHeight) {
		const startIndex = Math.max(0, count - Math.max(1, overscan));
		return {
			startIndex,
			endIndex: count,
			topSpacerPx: input.offsets[startIndex]!,
			bottomSpacerPx: 0,
		};
	}

	const rawStart = findFirstVisibleIndex(input.rows, input.offsets, localStartY);
	const rawEnd = findFirstIndexAtOrAfter(input.offsets, localEndY);

	const startIndex = Math.max(0, rawStart - overscan);
	const endIndex = Math.min(count, Math.max(rawStart + 1, rawEnd) + overscan);

	const topSpacerPx = startIndex > 0 ? input.offsets[startIndex]! : 0;
	const bottomEdge = endIndex < count ? input.offsets[endIndex]! : input.totalHeight;
	const bottomSpacerPx = Math.max(0, input.totalHeight - bottomEdge);

	return { startIndex, endIndex, topSpacerPx, bottomSpacerPx };
}

/**
 * Compute minimal `"nearest"` scrollTop to bring `rowIndex` fully inside the
 * visible viewport of the sidebar scroller, or `null` if already visible.
 */
export function computeScrollTopForRow(input: {
	rowIndex: number;
	rows: readonly SidebarVirtualRow[];
	offsets: readonly number[];
	scrollTop: number;
	viewportHeight: number;
	containerOffsetTop?: number;
	paddingPx?: number;
}): number | null {
	const row = input.rows[input.rowIndex];
	if (!row || input.viewportHeight <= 0) return null;
	const containerTop = input.containerOffsetTop ?? 0;
	const pad = input.paddingPx ?? 8;
	const rowTop = containerTop + input.offsets[input.rowIndex]!;
	const rowBottom = rowTop + row.height;
	const viewTop = input.scrollTop;
	const viewBottom = input.scrollTop + input.viewportHeight;

	if (rowTop < viewTop + pad) {
		return Math.max(0, Math.floor(rowTop - pad));
	}
	if (rowBottom > viewBottom - pad) {
		return Math.max(0, Math.ceil(rowBottom - input.viewportHeight + pad));
	}
	return null;
}
