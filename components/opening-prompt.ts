import type { StagedImageData } from "@/src/core";
import {
	readSessionPrefRaw,
	SESSION_PREF_KEYS,
	writeSessionPrefRaw,
} from "@/components/platform/client-prefs";

/**
 * Same-tab handover of a new session's full opening text (and optional staged images).
 * Never put the message in the navigation URL: long query payloads can be rejected before
 * the chat page loads. Storage is required for automatic delivery, not an
 * optional best-effort side effect of navigating away from the source draft.
 */
export const OPENING_PROMPT_FAILURE = "Couldn’t open the session. Your message is still here. Try sending again.";

export interface OpeningPrompt {
	text: string;
	/** Written BEFORE sending. A later mount restores a draft, never reposts. */
	attempted: boolean;
	images?: StagedImageData[];
}

const keyFor = (id: string) => `${SESSION_PREF_KEYS.openingPromptPrefix}${id}`;
const inMemoryOpeningImages = new Map<string, StagedImageData[]>();

export function stashOpeningPrompt(
	id: string,
	text: string,
	attempted = false,
	images?: readonly StagedImageData[],
): boolean {
	const imageCopy = images?.length ? images.map((img) => ({ ...img })) : undefined;
	if (imageCopy) inMemoryOpeningImages.set(id, imageCopy);
	else inMemoryOpeningImages.delete(id);

	const fullValue = JSON.stringify({
		text,
		attempted,
		...(imageCopy ? { images: imageCopy } : {}),
	} satisfies OpeningPrompt);
	if (writeSessionPrefRaw(keyFor(id), fullValue)) return true;
	// QuotaExceededError for large multi-MB images: store text/flag in sessionStorage and keep images in same-tab memory.
	const slimValue = JSON.stringify({ text, attempted } satisfies OpeningPrompt);
	return writeSessionPrefRaw(keyFor(id), slimValue);
}

export function readOpeningPromptEntry(id: string): OpeningPrompt | undefined {
	const value = readSessionPrefRaw(keyFor(id));
	if (!value) return undefined;
	const fallbackImages = inMemoryOpeningImages.get(id);
	try {
		const entry: unknown = JSON.parse(value);
		if (entry && typeof entry === "object" && "text" in entry && typeof entry.text === "string" &&
			entry.text.length > 0 && "attempted" in entry && typeof entry.attempted === "boolean") {
			const rawImages = "images" in entry && Array.isArray(entry.images) ? (entry.images as StagedImageData[]) : fallbackImages;
			return {
				text: entry.text,
				attempted: entry.attempted,
				...(rawImages?.length ? { images: rawImages } : {}),
			};
		}
	} catch { /* Old raw-text stashes have no proof that sending never began. */ }
	return { text: value, attempted: true, ...(fallbackImages?.length ? { images: fallbackImages } : {}) };
}

export function readOpeningPrompt(id: string): string | undefined {
	return readOpeningPromptEntry(id)?.text;
}

export function clearOpeningPrompt(id: string): boolean {
	inMemoryOpeningImages.delete(id);
	return writeSessionPrefRaw(keyFor(id), null);
}
