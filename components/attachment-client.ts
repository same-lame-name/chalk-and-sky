"use client";

import {
	TARGET_IMAGE_MAX_BYTES,
	TARGET_IMAGE_MAX_DIM,
	isSupportedImageMime,
	type StagedImageData,
} from "@/src/core";

function readFileAsDataUrl(file: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") resolve(reader.result);
			else reject(new Error("Could not read image."));
		};
		reader.onerror = () => reject(reader.error ?? new Error("Could not read image."));
		reader.readAsDataURL(file);
	});
}

function makeThumbnailUrl(file: File, fallbackDataUrl: string): string {
	try {
		if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
			return URL.createObjectURL(file);
		}
	} catch { /* fall back to data URL in restricted runtimes */ }
	return fallbackDataUrl;
}

function splitDataUrl(dataUrl: string, fallbackMime: string): { mimeType: string; data: string } {
	const comma = dataUrl.indexOf(",");
	const header = comma > 0 ? dataUrl.slice(0, comma) : "";
	const mimeMatch = header.match(/^data:([^;]+);base64$/i);
	const mimeType = mimeMatch?.[1]?.toLowerCase() ?? fallbackMime;
	const data = comma >= 0 ? dataUrl.slice(comma + 1) : "";
	return { mimeType, data };
}

/** Decode and auto-downscale large photos cleanly before turn submission so phone photos never fail 413/dim caps. */
export async function prepareClientImage(file: File): Promise<{
	image: StagedImageData;
	thumbnailUrl: string;
	sizeBytes: number;
}> {
	const rawDataUrl = await readFileAsDataUrl(file);
	const parsed = splitDataUrl(rawDataUrl, isSupportedImageMime(file.type) ? file.type.toLowerCase() : "image/png");
	if (!parsed.data || !isSupportedImageMime(parsed.mimeType)) {
		throw new Error("Could not read that image.");
	}

	const thumbnailUrl = makeThumbnailUrl(file, rawDataUrl);

	if (typeof Image === "undefined" || typeof document === "undefined") {
		return {
			image: { type: "image", mimeType: parsed.mimeType, data: parsed.data },
			thumbnailUrl,
			sizeBytes: file.size,
		};
	}

	const img = new Image();
	img.src = rawDataUrl;
	try {
		await img.decode();
	} catch {
		throw new Error("Could not open that image.");
	}

	const natW = img.naturalWidth || 0;
	const natH = img.naturalHeight || 0;
	const needsScale = natW > TARGET_IMAGE_MAX_DIM || natH > TARGET_IMAGE_MAX_DIM;
	const needsCompress = file.size > TARGET_IMAGE_MAX_BYTES && parsed.mimeType !== "image/gif";

	if (!needsScale && !needsCompress) {
		return {
			image: { type: "image", mimeType: parsed.mimeType, data: parsed.data },
			thumbnailUrl,
			sizeBytes: file.size,
		};
	}

	const scale = Math.min(1, TARGET_IMAGE_MAX_DIM / Math.max(natW, 1), TARGET_IMAGE_MAX_DIM / Math.max(natH, 1));
	const width = Math.max(1, Math.round(natW * scale));
	const height = Math.max(1, Math.round(natH * scale));
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return {
			image: { type: "image", mimeType: parsed.mimeType, data: parsed.data },
			thumbnailUrl,
			sizeBytes: file.size,
		};
	}
	ctx.drawImage(img, 0, 0, width, height);

	const outputMime = parsed.mimeType === "image/png" && !needsCompress ? "image/png" : "image/jpeg";
	const quality = outputMime === "image/jpeg" ? 0.88 : undefined;
	const encoded = canvas.toDataURL(outputMime, quality);
	const out = splitDataUrl(encoded, outputMime);
	if (!out.data) throw new Error("Could not resize image.");
	return {
		image: { type: "image", mimeType: out.mimeType, data: out.data },
		thumbnailUrl,
		sizeBytes: Math.round((out.data.length * 3) / 4),
	};
}

export async function uploadBrowserDocument(
	file: File,
	signalOrOptions?: AbortSignal | { chatId?: string; signal?: AbortSignal },
): Promise<{ text: string; notices: string[]; sourceId?: string; visualOnly?: boolean }> {
	const signal = signalOrOptions instanceof AbortSignal ? signalOrOptions : signalOrOptions?.signal;
	const chatId =
		signalOrOptions && !(signalOrOptions instanceof AbortSignal) && typeof signalOrOptions.chatId === "string"
			? signalOrOptions.chatId.trim()
			: "";
	const form = new FormData();
	form.append("file", file);
	if (chatId) form.append("chatId", chatId);
	const endpoint = chatId
		? `/api/attachments/document?chatId=${encodeURIComponent(chatId)}`
		: "/api/attachments/document";
	const response = await fetch(endpoint, {
		method: "POST",
		body: form,
		signal,
	});
	const body = (await response.json().catch(() => null)) as {
		name?: unknown;
		text?: unknown;
		sourceId?: unknown;
		visualOnly?: unknown;
		notices?: unknown;
		error?: unknown;
	} | null;
	if (!response.ok) {
		const msg = typeof body?.error === "string" ? body.error : "Could not read that file.";
		throw new Error(msg);
	}
	if (!body || typeof body.text !== "string") {
		throw new Error("Could not read that file.");
	}
	const notices = Array.isArray(body.notices) ? body.notices.filter((n): n is string => typeof n === "string") : [];
	return {
		text: body.text,
		notices,
		...(typeof body.sourceId === "string" && body.sourceId.trim() ? { sourceId: body.sourceId.trim() } : {}),
		...(body.visualOnly === true ? { visualOnly: true } : {}),
	};
}

/** Attach a Desktop local file or folder into a standalone chat's unified corpus (`POST /api/chats/[id]/sources`). */
export async function attachLocalChatSource(
	chatId: string,
	localPath: string,
	signal?: AbortSignal,
): Promise<{ sourceId: string; text: string; notices: string[]; visualOnly: boolean; skippedFileCount: number }> {
	const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/sources`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ localPath }),
		signal,
	});
	const body = (await response.json().catch(() => null)) as {
		sourceId?: unknown;
		text?: unknown;
		notices?: unknown;
		visualOnly?: unknown;
		skippedFileCount?: unknown;
		error?: unknown;
	} | null;
	if (!response.ok) {
		const msg = typeof body?.error === "string" ? body.error : `Could not attach material (${response.status}).`;
		throw new Error(msg);
	}
	return {
		sourceId: typeof body?.sourceId === "string" ? body.sourceId : "",
		text: typeof body?.text === "string" ? body.text : "",
		notices: Array.isArray(body?.notices) ? body.notices.filter((n): n is string => typeof n === "string") : [],
		visualOnly: body?.visualOnly === true,
		skippedFileCount: typeof body?.skippedFileCount === "number" ? body.skippedFileCount : 0,
	};
}

/** Extract clipboard files + plain text + image flag uniformly across editors and the global paste guard. */
export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): {
	files: File[];
	text: string;
	hasImageFile: boolean;
} {
	const text = clipboardData?.getData?.("text/plain") ?? "";
	const files: File[] = [];
	for (const item of Array.from(clipboardData?.items ?? [])) {
		if (item.kind === "file") {
			const file = item.getAsFile();
			if (file) files.push(file);
		}
	}
	if (files.length === 0 && clipboardData?.files?.length) {
		files.push(...Array.from(clipboardData.files));
	}
	return {
		files,
		text,
		hasImageFile: files.some((file) => file.type.startsWith("image/")),
	};
}

/** Inspect dropped items without traversing folders into chat turns. */
export function inspectDroppedTransfer(dataTransfer: DataTransfer): {
	files: File[];
	directories: boolean[];
} {
	const entries = Array.from(dataTransfer.items ?? []).filter((item) => item.kind === "file");
	const files = Array.from(dataTransfer.files ?? []);
	const directories = files.map((_, index) => {
		try {
			return entries[index]?.webkitGetAsEntry?.()?.isDirectory === true;
		} catch {
			return false;
		}
	});
	return { files, directories };
}

type FsEntryLike = {
	isFile?: boolean;
	isDirectory?: boolean;
	name?: string;
	fullPath?: string;
	file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
	createReader?: () => { readEntries: (cb: (entries: FsEntryLike[]) => void, err?: (e: unknown) => void) => void };
};

async function collectEntryFiles(entry: FsEntryLike, prefix: string, out: File[]): Promise<void> {
	if (entry.isFile && typeof entry.file === "function") {
		const file = await new Promise<File | null>((resolve) => {
			try { entry.file!((f) => resolve(f), () => resolve(null)); }
			catch { resolve(null); }
		});
		if (file) {
			const rel = prefix ? `${prefix}/${file.name}` : file.name;
			if (!file.webkitRelativePath) {
				try {
					Object.defineProperty(file, "webkitRelativePath", { configurable: true, value: rel });
				} catch { /* non-configurable in some engines */ }
			}
			out.push(file);
		}
		return;
	}
	if (entry.isDirectory && typeof entry.createReader === "function") {
		const reader = entry.createReader();
		const nextPrefix = prefix ? `${prefix}/${entry.name ?? ""}` : (entry.name ?? "");
		for (;;) {
			const batch = await new Promise<FsEntryLike[]>((resolve) => {
				try { reader.readEntries((entries) => resolve(entries), () => resolve([])); }
				catch { resolve([]); }
			});
			if (!batch.length) break;
			for (const child of batch) {
				await collectEntryFiles(child, nextPrefix, out);
			}
		}
	}
}

/** Expand dropped files & folders recursively for Sky (`/knowledge`) imports. */
export async function readDroppedDirectoryFiles(dataTransfer: DataTransfer): Promise<File[]> {
	const items = Array.from(dataTransfer.items ?? []).filter((item) => item.kind === "file");
	const files = Array.from(dataTransfer.files ?? []);
	const hasEntries = items.some((item) => typeof item.webkitGetAsEntry === "function");
	if (!hasEntries) return files;

	const collected: File[] = [];
	for (let i = 0; i < Math.max(items.length, files.length); i++) {
		const item = items[i];
		const fallbackFile = files[i];
		let entry: FsEntryLike | null = null;
		try {
			entry = (item?.webkitGetAsEntry?.() as FsEntryLike | null | undefined) ?? null;
		} catch { entry = null; }
		if (entry && (entry.isDirectory || entry.isFile)) {
			await collectEntryFiles(entry, "", collected);
		} else if (fallbackFile) {
			collected.push(fallbackFile);
		}
	}
	return collected;
}
