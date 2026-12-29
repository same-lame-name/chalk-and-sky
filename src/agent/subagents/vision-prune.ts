/**
 * Cache-aware sliding-window vision image pruner for multi-iteration visual
 * subagents (`visual-maker`, `pdf-reader`) — WS-6 Pillar 4 (`P-30`).
 *
 * Design invariants:
 *  - Pure & immutable: returns the original `messages` array reference when
 *    live prunable images are `<= triggerAbove` (0 mutations = 100% KV cache hit
 *    on the common 1–2 render fast path).
 *  - Protects Turn-0 source image (`protectFirstMessage: true`) and any caller-
 *    designated message indices (`protectedIndices`, e.g. the active `crop_page`
 *    result in `visual-maker`).
 *  - Replaces superseded older `ImageContent` blocks with a concise `TextContent`
 *    note so message structure, alternation, and textual continuity stay intact.
 */
import type { Message } from "@earendil-works/pi-ai";

export interface VisionPruneOptions {
	/** Never prune images in message index 0 (original brief + learnerImage / PDF page). Default: true. */
	readonly protectFirstMessage?: boolean;
	/** Additional message indices whose images must never be pruned (e.g. latest active `crop_page`). */
	readonly protectedIndices?: ReadonlySet<number>;
	/** Keep the newest `keepLatestImages` prunable images intact. */
	readonly keepLatestImages: number;
	/** Optional batch threshold: only prune once live prunable images exceed `triggerAbove` (defaults to `keepLatestImages`). */
	readonly triggerAbove?: number;
	/** Concise replacement note preserving textual continuity when an image block is pruned. */
	readonly replacementNote: (meta: { messageIndex: number; imageOrdinal: number }) => string;
}

export interface VisionPruneResult {
	readonly messages: Message[];
	readonly prunedCount: number;
	readonly remainingPrunableImages: number;
}

/**
 * Prune superseded base64 image blocks from `messages`, keeping the newest
 * `keepLatestImages` prunable images intact and leaving protected indices untouched.
 */
export function pruneSupersededVisionImages(
	messages: readonly Message[],
	options: VisionPruneOptions,
): VisionPruneResult {
	const protectFirst = options.protectFirstMessage ?? true;
	const keepLatest = Math.max(0, Math.floor(options.keepLatestImages));
	const triggerAbove = Math.max(keepLatest, Math.floor(options.triggerAbove ?? keepLatest));
	const protectedIndices = options.protectedIndices;

	const prunableLocations: Array<{ messageIndex: number; blockIndex: number; ordinal: number }> = [];
	let ordinal = 0;

	for (let mIdx = 0; mIdx < messages.length; mIdx++) {
		if (protectFirst && mIdx === 0) continue;
		if (protectedIndices?.has(mIdx)) continue;
		const msg = messages[mIdx]!;
		if (msg.role !== "user" || !Array.isArray(msg.content)) continue;
		for (let bIdx = 0; bIdx < msg.content.length; bIdx++) {
			const block = msg.content[bIdx];
			if (block && typeof block === "object" && block.type === "image") {
				ordinal++;
				prunableLocations.push({ messageIndex: mIdx, blockIndex: bIdx, ordinal });
			}
		}
	}

	if (prunableLocations.length <= triggerAbove) {
		return {
			messages: messages as Message[],
			prunedCount: 0,
			remainingPrunableImages: prunableLocations.length,
		};
	}

	const toPruneCount = Math.max(0, prunableLocations.length - keepLatest);
	const pruneByMsg = new Map<number, Map<number, number>>();
	for (let i = 0; i < toPruneCount; i++) {
		const loc = prunableLocations[i]!;
		let blockMap = pruneByMsg.get(loc.messageIndex);
		if (!blockMap) {
			blockMap = new Map();
			pruneByMsg.set(loc.messageIndex, blockMap);
		}
		blockMap.set(loc.blockIndex, loc.ordinal);
	}

	const nextMessages: Message[] = messages.map((msg, mIdx) => {
		const blockMap = pruneByMsg.get(mIdx);
		if (!blockMap || msg.role !== "user" || !Array.isArray(msg.content)) return msg;
		const nextContent = msg.content.map((block, bIdx) => {
			const imgOrdinal = blockMap.get(bIdx);
			if (imgOrdinal === undefined) return block;
			return {
				type: "text" as const,
				text: options.replacementNote({ messageIndex: mIdx, imageOrdinal: imgOrdinal }),
			};
		});
		return { ...msg, content: nextContent };
	});

	return {
		messages: nextMessages,
		prunedCount: toPruneCount,
		remainingPrunableImages: prunableLocations.length - toPruneCount,
	};
}
