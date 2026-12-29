/**
 * Shared image omission & 6 MiB per-turn byte-budget enforcement for external
 * bridges (Antigravity ACP and Claude Code CLI).
 *
 * Sync/async boundary:
 *   - `decodedBase64Bytes`, `filterImageContentSync`, and `createImageBudget`
 *     are strictly synchronous so transcript/tool-result mappers stay sync.
 *   - `downscaleMessagesToImageBudget` runs asynchronously BEFORE serialization
 *     only when a multimodal turn's total decoded image bytes exceed the budget.
 */
import type { ImageContent, Message, TextContent } from "@earendil-works/pi-ai";
import { processImage } from "./image-processing/index.ts";

export const MAX_TURN_DECODED_IMAGE_BYTES = 6 * 1024 * 1024;
export const TEXT_ONLY_IMAGE_OMITTED_NOTE = "[Image omitted — selected model is text-only]";
export const IMAGE_BUDGET_OMITTED_NOTE = "[Image omitted — exceeded 6 MiB per-turn image budget]";

export interface ImageBudgetOptions {
	allowImages?: boolean;
	maxImageBytes?: number;
}

export interface ImageBudgetTracker {
	readonly allowImages: boolean;
	remainingBytes: number;
}

export function createImageBudget(options?: ImageBudgetOptions): ImageBudgetTracker {
	return {
		allowImages: options?.allowImages ?? true,
		remainingBytes: Math.max(0, options?.maxImageBytes ?? MAX_TURN_DECODED_IMAGE_BYTES),
	};
}

/** Exact decoded byte size of a base64 string without allocating a Buffer. */
export function decodedBase64Bytes(base64: string): number {
	const cleaned = base64.replace(/\s+/g, "");
	const len = cleaned.length;
	if (len === 0) return 0;
	let padding = 0;
	if (cleaned.endsWith("==")) padding = 2;
	else if (cleaned.endsWith("=")) padding = 1;
	return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

/**
 * Synchronously admit or replace an ImageContent block against the model's
 * vision capability and remaining per-turn decoded byte budget.
 */
export function admitImageBlockSync(
	image: ImageContent,
	tracker: ImageBudgetTracker,
): { admitted: true; image: ImageContent } | { admitted: false; notice: string } {
	if (!tracker.allowImages) {
		return { admitted: false, notice: TEXT_ONLY_IMAGE_OMITTED_NOTE };
	}
	const bytes = decodedBase64Bytes(image.data);
	if (bytes > tracker.remainingBytes) {
		return { admitted: false, notice: IMAGE_BUDGET_OMITTED_NOTE };
	}
	tracker.remainingBytes -= bytes;
	return { admitted: true, image };
}

/** Sum decoded image bytes across all user and toolResult messages in a turn. */
export function totalMessageImageBytes(messages: readonly Message[]): number {
	let total = 0;
	for (const message of messages) {
		if (message.role !== "user" && message.role !== "toolResult") continue;
		if (!Array.isArray(message.content)) continue;
		for (const block of message.content) {
			if (block.type === "image") total += decodedBase64Bytes(block.data);
		}
	}
	return total;
}

/**
 * Async pre-downscale pass run before synchronous serialization when a
 * multimodal turn exceeds `maxBytes`. Normal turns under budget return the
 * original array verbatim with zero allocations.
 */
export async function downscaleMessagesToImageBudget(
	messages: Message[],
	options?: ImageBudgetOptions,
): Promise<Message[]> {
	const allowImages = options?.allowImages ?? true;
	const maxBytes = options?.maxImageBytes ?? MAX_TURN_DECODED_IMAGE_BYTES;
	if (!allowImages) return messages;
	if (totalMessageImageBytes(messages) <= maxBytes) return messages;

	let imageCount = 0;
	for (const message of messages) {
		if ((message.role === "user" || message.role === "toolResult") && Array.isArray(message.content)) {
			for (const block of message.content) {
				if (block.type === "image") imageCount++;
			}
		}
	}
	if (imageCount === 0) return messages;
	const perImageMaxBytes = Math.max(256 * 1024, Math.floor(maxBytes / imageCount));

	const out: Message[] = [];
	for (const message of messages) {
		if ((message.role !== "user" && message.role !== "toolResult") || !Array.isArray(message.content)) {
			out.push(message);
			continue;
		}
		let changed = false;
		const nextContent: Array<TextContent | ImageContent> = [];
		for (const block of message.content) {
			if (block.type !== "image") {
				nextContent.push(block);
				continue;
			}
			const currentBytes = decodedBase64Bytes(block.data);
			if (currentBytes <= perImageMaxBytes) {
				nextContent.push(block);
				continue;
			}
			try {
				const raw = Buffer.from(block.data, "base64");
				const resized = await processImage(new Uint8Array(raw), block.mimeType, {
					autoResizeImages: true,
					resizeOptions: { maxBytes: perImageMaxBytes },
				});
				if (resized.ok && decodedBase64Bytes(resized.data) < currentBytes) {
					nextContent.push({ type: "image", data: resized.data, mimeType: resized.mimeType });
					changed = true;
					continue;
				}
			} catch {
				// Best-effort downscale; synchronous budget gate enforces the hard cap next.
			}
			nextContent.push(block);
		}
		out.push(changed ? ({ ...message, content: nextContent } as Message) : message);
	}
	return out;
}
