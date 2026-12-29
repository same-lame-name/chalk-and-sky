import { FormBodyLimitError, readBoundedFormData } from "../../lib/bounded-form-data.ts";
import { MAX_DOCUMENT_INLINE_CHARS } from "../core/attachments.ts";
import type { CorpusSourceFormat, CurriculumOutlineHeading } from "../core/contracts/curriculum.ts";
import { truncateToTokenBudget } from "../core/context-budget.ts";
import { extractPdfOutline } from "../agent/subagents/pdf-ops.ts";
import { linkChatSource } from "../store/corpus-chunks.ts";
import { enqueueCorpusCompilation } from "./corpus-compiler.ts";
import { flattenPdfOutline } from "./corpus-folder-ingest.ts";
import { ingestUploadedBytesToCorpus } from "./curriculum-sources.ts";
import {
	documentIngestion,
	MAX_DOCUMENT_BODY_BYTES,
	MAX_DOCUMENT_FILE_BYTES,
} from "./document-ingestion.ts";
import { PluginHostError } from "./plugin-host.ts";
import { stores } from "./stores.ts";

/** Approximate token cap matching `MAX_DOCUMENT_INLINE_CHARS` (~30k tokens). */
const MAX_DOCUMENT_INLINE_TOKENS = Math.floor(MAX_DOCUMENT_INLINE_CHARS / 4);
/** Threshold above which chat-linked documents are indexed in `corpus_sources` + `corpus_chunks` instead of dumped inline. */
const CHAT_CORPUS_INDEX_THRESHOLD_CHARS = 4_000;
const SAFE_CHAT_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

export interface ConvertedAttachmentDocument {
	name: string;
	text: string;
	notices: string[];
	truncated: boolean;
	/** Present when indexed into the unified study corpus (`corpus_sources` + `chat_sources`). */
	sourceId?: string;
	chunkCount?: number;
	visualOnly?: boolean;
}

function resolveOptionalChatId(request: Request, form: FormData): string | null {
	const formChatId = form.get("chatId");
	if (typeof formChatId === "string" && SAFE_CHAT_ID_RE.test(formChatId.trim())) {
		return formChatId.trim();
	}
	try {
		const url = new URL(request.url);
		const q = url.searchParams.get("chatId")?.trim();
		if (q && SAFE_CHAT_ID_RE.test(q)) return q;
	} catch {
		// Relative or synthetic Request URL without base.
	}
	return null;
}

export function buildIndexedAttachmentStub(params: {
	sourceId: string;
	title: string;
	format: CorpusSourceFormat;
	pageCount: number | null;
	chunkCount: number;
	visualOnly?: boolean;
	fileCount?: number;
	outline: readonly CurriculumOutlineHeading[];
}): string {
	const meta = [
		`sourceId: ${params.sourceId}`,
		params.format,
		...(params.pageCount ? [`${params.pageCount} pp.`] : []),
		...(params.fileCount ? [`${params.fileCount} files`] : []),
		params.visualOnly ? "visual-only PDF" : `${params.chunkCount} indexed chunks`,
	].join(", ");
	const actionHint = params.visualOnly
		? `Use \`read_material\` with \`sourceId: "${params.sourceId}", action: "inspect_page"\` (or the \`pdf\` tool with \`sourceId: "${params.sourceId}"\`) to inspect pages visually.`
		: `Use \`read_material\` with \`sourceId: "${params.sourceId}"\` to search, read chunks/pages${params.format === "pdf" ? ", or inspect PDF pages visually (`action: 'inspect_page'`)" : ""}.`;
	const lines = [
		`[Attached material indexed: "${params.title}" (${meta})]`,
		actionHint,
	];
	if (params.outline.length > 0) {
		lines.push(
			"Outline:",
			...params.outline
				.slice(0, 8)
				.map((h) => `- ${h.title}${h.page ? ` (p. ${h.page})` : ""}`),
		);
	}
	return lines.join("\n");
}

/**
 * Convert one uploaded PDF, DOCX, EPUB, HTML, or UTF-8 text/code file.
 *  - Supports scanned/visual-only PDFs cleanly (`allowVisualOnlyPdf: true`) — never fails with "OCR is not supported".
 *  - When `chatId` is provided and the file is a structured document (PDF/DOCX/EPUB)
 *    or >4k chars, it persists into `corpus_sources` + `corpus_chunks` + `chat_sources`
 *    and returns a compact ~150-token structured stub for `read_material`.
 *  - When `chatId` is absent (sessionless staging on `/curricula/new`, `/chat/new`, Home),
 *    returns the preview/extracted text (or visual-only stub) while the caller preserves
 *    the raw `File` for persistence on send.
 */
export async function convertUploadedDocument(
	request: Request,
	signal: AbortSignal,
): Promise<
	| { ok: true; data: ConvertedAttachmentDocument }
	| { ok: false; status: number; error: string }
> {
	try {
		const form = await readBoundedFormData(request, MAX_DOCUMENT_BODY_BYTES, signal);
		const file = form.get("file");
		if (!(file instanceof File)) {
			throw new PluginHostError(400, "Expected a file field in the multipart upload.");
		}
		if (file.size > MAX_DOCUMENT_FILE_BYTES) {
			throw new PluginHostError(413, "File exceeds the 25 MiB upload limit.");
		}
		const chatId = resolveOptionalChatId(request, form);
		const bytes = new Uint8Array(await file.arrayBuffer());
		const hasValidChat =
			chatId !== null && Boolean(stores.chatStore.getChatMeta?.(chatId) ?? stores.chatStore.getChat(chatId));

		const isStructuredExt = /\.(?:pdf|docx|epub)$/i.test(file.name) || file.type === "application/pdf";
		if (hasValidChat && chatId && (isStructuredExt || bytes.byteLength > CHAT_CORPUS_INDEX_THRESHOLD_CHARS)) {
			const { source, chunkCount, notices } = await ingestUploadedBytesToCorpus({
				name: file.name,
				mimeType: file.type || undefined,
				bytes,
				signal,
			});
			linkChatSource(chatId, source.id);
			enqueueCorpusCompilation(source.id);
			const visualOnly = Boolean(source.sourceMeta?.visualOnly);
			return {
				ok: true,
				data: {
					name: file.name,
					text: buildIndexedAttachmentStub({
						sourceId: source.id,
						title: source.title,
						format: source.format,
						pageCount: source.pageCount ?? null,
						chunkCount,
						visualOnly,
						outline: source.outline,
					}),
					notices: [
						...notices,
						visualOnly
							? "Stored as visual-only PDF — pages accessible via read_material(action='inspect_page') and pdf tool."
							: `Indexed into the study corpus (${chunkCount} searchable chunks; full document accessible via read_material).`,
					],
					truncated: false,
					sourceId: source.id,
					chunkCount,
					...(visualOnly ? { visualOnly: true } : {}),
				},
			};
		}

		const isPdfFile =
			/\.pdf$/i.test(file.name) ||
			file.type === "application/pdf" ||
			(bytes.byteLength >= 5 &&
				bytes[0] === 0x25 &&
				bytes[1] === 0x50 &&
				bytes[2] === 0x44 &&
				bytes[3] === 0x46 &&
				bytes[4] === 0x2d);

		let ingested;
		try {
			ingested = await documentIngestion.ingestBytes({
				name: file.name,
				bytes,
				signal,
				includeOutline: true,
				allowVisualOnlyPdf: true,
				maxPdfPages: 2_500,
				maxMarkdownBytes: 16 * 1024 * 1024,
			});
		} catch (err) {
			if (signal.aborted) throw err;
			// Sessionless staging fallback for oversized PDFs (>2,500 pages or >16 MiB markdown):
			// extract lightweight bookmarks/headings (<200 ms) while client keeps raw File for streaming attach.
			if (isPdfFile && err instanceof PluginHostError && (err.status === 413 || /too long/i.test(err.message))) {
				let outlineLines: string[] = [];
				let pageCountStr = "";
				try {
					const outlineRes = await extractPdfOutline(bytes, { signal, fallbackScan: true });
					if (outlineRes.pageCount > 0) pageCountStr = ` (${outlineRes.pageCount} pp.)`;
					const flat = flattenPdfOutline(outlineRes.outline).slice(0, 12);
					if (flat.length > 0) {
						outlineLines = [
							"Outline preview:",
							...flat.map((h) => `- ${h.title}${h.page ? ` (p. ${h.page})` : ""}`),
						];
					}
				} catch {
					// Best-effort outline preview.
				}
				const stub = [
					`[Large PDF staged: "${file.name}"${pageCountStr} — full streaming index will build once attached]`,
					...outlineLines,
				].join("\n");
				return {
					ok: true,
					data: {
						name: file.name,
						text: stub,
						notices: [
							"Large PDF staged via outline preview — full streaming study index will build automatically when sent or attached.",
						],
						truncated: false,
					},
				};
			}
			throw err;
		}

		if (ingested.visualOnly) {
			const pages = ingested.pageCount ? ` (${ingested.pageCount} pp.)` : "";
			return {
				ok: true,
				data: {
					name: ingested.name,
					text: `[Image-only PDF: "${ingested.name}"${pages} — pages will be read visually via read_material / pdf tool once attached.]`,
					notices: ingested.notices,
					truncated: false,
					visualOnly: true,
				},
			};
		}

		if (hasValidChat && chatId && ingested.markdown.length > CHAT_CORPUS_INDEX_THRESHOLD_CHARS) {
			const { source, chunkCount, notices } = await ingestUploadedBytesToCorpus({
				name: file.name,
				mimeType: file.type || undefined,
				bytes,
				signal,
			});
			linkChatSource(chatId, source.id);
			enqueueCorpusCompilation(source.id);
			return {
				ok: true,
				data: {
					name: file.name,
					text: buildIndexedAttachmentStub({
						sourceId: source.id,
						title: source.title,
						format: source.format,
						pageCount: source.pageCount ?? null,
						chunkCount,
						outline: source.outline,
					}),
					notices: [
						...notices,
						`Indexed into the study corpus (${chunkCount} searchable chunks; full document accessible via read_material).`,
					],
					truncated: false,
					sourceId: source.id,
					chunkCount,
				},
			};
		}

		const { name, markdown, notices } = ingested;
		const needsTrim = markdown.length > MAX_DOCUMENT_INLINE_CHARS;
		let text = markdown;
		let truncated = false;
		if (needsTrim) {
			const trimmed = truncateToTokenBudget(markdown, MAX_DOCUMENT_INLINE_TOKENS, {
				notice: "",
			});
			text = trimmed.status === "omitted_budget" ? markdown.slice(0, MAX_DOCUMENT_INLINE_CHARS) : trimmed.text;
			truncated = true;
		}
		return {
			ok: true,
			data: {
				name,
				text,
				notices: truncated
					? [...notices, `Trimmed to fit the ${MAX_DOCUMENT_INLINE_CHARS.toLocaleString()}-character inline budget at a clean boundary.`]
					: notices,
				truncated,
			},
		};
	} catch (error) {
		if (error instanceof FormBodyLimitError) {
			return { ok: false, status: 413, error: "File upload is too large. Max 25 MiB." };
		}
		if (error instanceof PluginHostError) {
			return { ok: false, status: error.status, error: error.message };
		}
		if (signal.aborted) {
			return { ok: false, status: 499, error: "Upload cancelled." };
		}
		return { ok: false, status: 400, error: "Could not read the uploaded file." };
	}
}
