/**
 * Unified "Bring to the Teacher's Desk" attachment contract — pure, browser-safe.
 * Defines material classes, validation caps, external-drag detection, composition
 * of staged items into turn payloads, and extraction for transcript rendering.
 */
import type { ImageContent } from "@earendil-works/pi-ai";
import { quoteFilePath } from "./file-paths.ts";
import type { PluginPendingAttachment } from "./plugin-submissions.ts";

export const MAX_ATTACHMENTS_PER_TURN = 6;
export const MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024;
export const TARGET_IMAGE_MAX_DIM = 2000;
export const TARGET_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENT_INLINE_CHARS = 120_000;

export const SUPPORTED_IMAGE_MIMES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
] as const;

export const SUPPORTED_IMAGE_EXTENSIONS = [
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
] as const;

export const SKY_IMPORT_EXTENSIONS = [
	"txt",
	"md",
	"markdown",
	"rst",
	"org",
	"adoc",
	"tex",
	"pdf",
	"html",
	"htm",
	"docx",
	"epub",
] as const;

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
	...SKY_IMPORT_EXTENSIONS,
	"csv",
	"tsv",
	"json",
	"yaml",
	"yml",
	"xml",
	"toml",
	"css",
	"js",
	"jsx",
	"ts",
	"tsx",
	"mjs",
	"cjs",
	"py",
	"rb",
	"rs",
	"go",
	"c",
	"h",
	"cc",
	"cpp",
	"hpp",
	"java",
	"kt",
	"cs",
	"swift",
	"sh",
	"bash",
	"zsh",
	"sql",
	"r",
	"lua",
	"php",
	"scala",
	"hs",
	"ml",
	"ex",
	"exs",
	"zig",
	"nim",
] as const;

export const BLOCKED_EXECUTABLE_EXTENSIONS = [
	"exe",
	"dll",
	"so",
	"dylib",
	"msi",
	"dmg",
	"pkg",
	"app",
	"bat",
	"cmd",
	"com",
	"scr",
	"vbs",
	"ps1",
] as const;

export const ATTACHMENT_ACCEPT_IMAGES = [
	...SUPPORTED_IMAGE_MIMES,
	...SUPPORTED_IMAGE_EXTENSIONS.map((ext) => `.${ext}`),
].join(",");

export const ATTACHMENT_ACCEPT_CHAT = [
	ATTACHMENT_ACCEPT_IMAGES,
	...SUPPORTED_DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`),
].join(",");

const IMAGE_MIME_SET = new Set<string>(SUPPORTED_IMAGE_MIMES);
const IMAGE_EXT_SET = new Set<string>(SUPPORTED_IMAGE_EXTENSIONS);
const SKY_EXT_SET = new Set<string>(SKY_IMPORT_EXTENSIONS);
const DOC_EXT_SET = new Set<string>(SUPPORTED_DOCUMENT_EXTENSIONS);
const EXECUTABLE_EXT_SET = new Set<string>(BLOCKED_EXECUTABLE_EXTENSIONS);

/** Internal drag MIME types (Sidebar notebooks, Sky folder tree) that must NEVER trigger file drop halos. */
const INTERNAL_DRAG_MIMES = [
	"application/x-lh-session",
	"application/x-lh-source-item",
] as const;

export type AttachmentSurfaceMode = "chat" | "images-only" | "sky";
export type StagedAttachmentKind = "image" | "document" | "path" | "folder";
export type StagedAttachmentStatus = "preparing" | "ready" | "error";

export type StagedImageData = ImageContent;

export interface StagedAttachment {
	readonly id: string;
	readonly kind: StagedAttachmentKind;
	readonly name: string;
	readonly mimeType?: string;
	readonly sizeBytes?: number;
	readonly fingerprint?: string;
	readonly status: StagedAttachmentStatus;
	readonly statusLabel?: string;
	readonly error?: string;
	readonly image?: StagedImageData;
	readonly thumbnailUrl?: string;
	readonly extractedText?: string;
	readonly sourceId?: string;
	readonly notices?: readonly string[];
	readonly localPath?: string;
}

export type TrayItem =
	| { source: "staged"; item: StagedAttachment }
	| { source: "plugin"; item: PluginPendingAttachment };

function fileExtension(name: string): string {
	const base = name.trim().split(/[\\/]/).at(-1) ?? "";
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function isSupportedImageMime(mime: string): boolean {
	return IMAGE_MIME_SET.has(mime.trim().toLowerCase());
}

export function isSupportedImageFilename(name: string): boolean {
	return IMAGE_EXT_SET.has(fileExtension(name));
}

export function isSupportedDocumentFilename(name: string): boolean {
	return DOC_EXT_SET.has(fileExtension(name));
}

export function isBlockedExecutableFilename(name: string): boolean {
	return EXECUTABLE_EXT_SET.has(fileExtension(name));
}

export function classifyAttachmentCandidate(
	candidate: { name: string; type?: string; size: number; isDirectory?: boolean },
	opts: { mode: AttachmentSurfaceMode; desktop: boolean },
): { ok: true; kind: StagedAttachmentKind } | { ok: false; reason: string } {
	const ext = fileExtension(candidate.name);
	const mime = (candidate.type ?? "").trim().toLowerCase();
	const isImage = mime ? isSupportedImageMime(mime) : isSupportedImageFilename(candidate.name);

	if (!candidate.isDirectory && isBlockedExecutableFilename(candidate.name)) {
		return { ok: false, reason: "Unsupported executable file." };
	}

	if (opts.mode === "sky") {
		if (candidate.isDirectory) return { ok: true, kind: "folder" };
		if (isImage) {
			return { ok: false, reason: "Your Sky reads text, Markdown, and PDF notes — attach images in a lesson instead." };
		}
		if (!SKY_EXT_SET.has(ext)) {
			return { ok: false, reason: "This file type isn't supported. Use text, Markdown, or PDF." };
		}
		if (candidate.size > MAX_DOCUMENT_BYTES) {
			return { ok: false, reason: "File is larger than 25 MB." };
		}
		return { ok: true, kind: "document" };
	}

	if (opts.mode === "images-only") {
		if (candidate.isDirectory) {
			return { ok: false, reason: "Only PNG, JPEG, WebP, or GIF images can be attached here." };
		}
		if (!isImage) {
			return { ok: false, reason: "Only PNG, JPEG, WebP, or GIF images can be attached here." };
		}
		if (candidate.size > MAX_RAW_IMAGE_BYTES) {
			return { ok: false, reason: "Image is larger than 15 MB." };
		}
		return { ok: true, kind: "image" };
	}

	// "chat" mode (Main Composer, Docks, Home, New Session)
	if (candidate.isDirectory) {
		return opts.desktop
			? { ok: true, kind: "folder" }
			: { ok: false, reason: "Folders require the desktop app — drop individual files here instead." };
	}
	if (isImage) {
		if (candidate.size > MAX_RAW_IMAGE_BYTES) {
			return { ok: false, reason: "Image is larger than 15 MB." };
		}
		return { ok: true, kind: "image" };
	}
	if (opts.desktop) {
		return { ok: true, kind: "path" };
	}
	if (isSupportedDocumentFilename(candidate.name) || mime.startsWith("text/") || mime === "application/pdf") {
		if (candidate.size > MAX_DOCUMENT_BYTES) {
			return { ok: false, reason: "File is larger than 25 MB." };
		}
		return { ok: true, kind: "document" };
	}
	return { ok: false, reason: "Unsupported file type." };
}

export function attachmentFingerprint(file: { name: string; size: number; lastModified?: number }): string {
	return `${file.name}\u0000${file.size}\u0000${file.lastModified ?? 0}`;
}

export function formatAttachmentSize(bytes?: number): string {
	if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMixedDropNotice(skipped: readonly { name: string; reason: string }[]): string | null {
	if (!skipped.length) return null;
	if (skipped.length === 1) {
		const item = skipped[0]!;
		return item.name ? `Skipped ${item.name} — ${item.reason}` : item.reason;
	}
	return `Skipped ${skipped.length} items — ${skipped[0]!.reason}`;
}

export function hasExternalFiles(
	dataTransfer: { types?: ArrayLike<string>; files?: ArrayLike<unknown> } | null | undefined,
): boolean {
	if (!dataTransfer) return false;
	const types = Array.from(dataTransfer.types ?? []);
	for (const internal of INTERNAL_DRAG_MIMES) {
		if (types.includes(internal)) return false;
	}
	return types.includes("Files") || (dataTransfer.files?.length ?? 0) > 0;
}

function escapeAttr(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function unescapeAttr(value: string): string {
	return value.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function clipAttachedDocumentText(content: string): string {
	if (content.length <= MAX_DOCUMENT_INLINE_CHARS) return content;
	const note = "\n\n[Truncated at 120,000 characters]";
	return `${content.slice(0, Math.max(0, MAX_DOCUMENT_INLINE_CHARS - note.length))}${note}`;
}

/** Combine learner prose with staged tray attachments for submission. */
export function composeTurnWithAttachments(
	text: string,
	attachments: readonly StagedAttachment[],
): { text: string; images: StagedImageData[] } {
	const images: StagedImageData[] = [];
	const pathTokens: string[] = [];
	const docBlocks: string[] = [];

	for (const item of attachments) {
		if (item.status !== "ready") continue;
		if (item.kind === "image" && item.image) {
			images.push({ ...item.image });
		} else if (item.sourceId && item.extractedText) {
			docBlocks.push(`<attached-file name="${escapeAttr(item.name)}">\n${clipAttachedDocumentText(item.extractedText)}\n</attached-file>`);
		} else if ((item.kind === "path" || item.kind === "folder") && item.localPath) {
			try {
				const token = quoteFilePath(item.localPath);
				if (!text.includes(token) && !pathTokens.includes(token)) {
					pathTokens.push(token);
				}
			} catch { /* ignore invalid local paths */ }
		} else if (item.kind === "document" && item.extractedText) {
			docBlocks.push(`<attached-file name="${escapeAttr(item.name)}">\n${clipAttachedDocumentText(item.extractedText)}\n</attached-file>`);
		}
	}

	const sections: string[] = [];
	const trimmed = text.trim();
	if (pathTokens.length > 0) {
		sections.push(pathTokens.join(" "));
	}
	if (trimmed) {
		sections.push(trimmed);
	}
	if (docBlocks.length > 0) {
		sections.push(docBlocks.join("\n\n"));
	}

	return {
		text: sections.join("\n\n"),
		images,
	};
}

const ATTACHED_FILE_RE = /<attached-file\s+name="([^"]*)">\n?([\s\S]*?)\n?<\/attached-file>/g;

/** Extract `<attached-file>` blocks so transcript views render calm pills instead of dumping extracted text. */
export function splitAttachedFileBlocks(text: string): {
	text: string;
	attachedFiles: { name: string; content: string }[];
} {
	const attachedFiles: { name: string; content: string }[] = [];
	let match: RegExpExecArray | null;
	ATTACHED_FILE_RE.lastIndex = 0;
	let remaining = "";
	let lastIndex = 0;
	while ((match = ATTACHED_FILE_RE.exec(text)) !== null) {
		remaining += text.slice(lastIndex, match.index);
		attachedFiles.push({
			name: unescapeAttr(match[1] ?? "Document"),
			content: match[2] ?? "",
		});
		lastIndex = match.index + match[0].length;
	}
	if (attachedFiles.length === 0) return { text, attachedFiles };
	remaining += text.slice(lastIndex);
	return {
		text: remaining.replace(/\n{3,}/g, "\n\n").trim(),
		attachedFiles,
	};
}
