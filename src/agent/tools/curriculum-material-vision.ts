/**
 * Visual PDF page inspection handler for `read_material(action='inspect_page')` (`W-04`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 * Handles PDF page rendering, `corpus_vision_pages` cache hits, text-only model
 * delegation to the `pdf` subagent, and best-effort write-through transcription queueing.
 */
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { CorpusVisionPage } from "../../core/contracts/curriculum.ts";
import { processImage } from "../image-processing/index.ts";
import { renderOpenPdfPage } from "../subagents/headless.ts";
import { openPdfBytes } from "../subagents/pdf-ops.ts";
import { invalidInputResult, toToolResult } from "../tool-execute.ts";
import { READ_MATERIAL_MAX_INSPECT_PAGES } from "./curriculum-material-format.ts";
import type { CurriculumMaterialContext } from "./curriculum-material.ts";

export interface InspectPageInput {
	readonly sourceId?: string;
	readonly filePath?: string;
	readonly page?: number;
	readonly pages?: readonly number[];
	readonly dpi?: number;
}

export async function executeInspectPageAction(
	ctx: CurriculumMaterialContext,
	input: InspectPageInput,
	resolvedSourceId: string,
	signal?: AbortSignal,
) {
	const sourceId = resolvedSourceId;
	const filePath = input.filePath?.trim() || undefined;
	if (!sourceId) {
		const pdfIds = ctx
			.listMaterials()
			.filter((m) => m.format === "pdf" || m.format === "folder")
			.map((m) => m.sourceId);
		return invalidInputResult("read_material", [
			pdfIds.length > 0
				? `action 'inspect_page' requires sourceId. Available PDF/folder materials: ${pdfIds.join(", ")}`
				: "action 'inspect_page' requires sourceId (no PDFs are attached).",
		]);
	}
	const mat = ctx.getMaterial(sourceId);
	if (!mat) {
		return invalidInputResult("read_material", [
			`No attached material found with sourceId "${sourceId}". Call action='list' to see attached sourceIds.`,
		]);
	}
	if (mat.format === "folder") {
		if (!filePath) {
			const nestedPdfs = (mat.sourceMeta?.fileManifest ?? [])
				.filter((f) => f.format === "pdf")
				.map((f) => f.relPath);
			return invalidInputResult("read_material", [
				nestedPdfs.length > 0
					? `Folder "${mat.title}" requires filePath pointing to a nested PDF. Available PDFs: ${nestedPdfs.slice(0, 12).join(", ")}`
					: `Folder "${mat.title}" contains no PDF files to inspect visually.`,
			]);
		}
	} else if (mat.format !== "pdf") {
		return invalidInputResult("read_material", [
			`action 'inspect_page' only supports PDFs (or a PDF filePath inside an attached folder); "${mat.title}" is ${mat.format}. Use action='read' instead.`,
		]);
	}
	const rawPages = input.pages?.length
		? input.pages
		: input.page !== undefined
			? [input.page]
			: [];
	const pages = [...new Set(rawPages)].slice(0, READ_MATERIAL_MAX_INSPECT_PAGES);
	if (pages.length === 0) {
		return invalidInputResult("read_material", [
			"action 'inspect_page' requires `page` (1-indexed integer) or `pages` (1-2 page numbers).",
		]);
	}

	const cachedVision = ctx.getCachedVisionPages?.(sourceId, filePath, pages) ?? new Map<number, CorpusVisionPage>();

	if (ctx.supportsImages === false) {
		// Even when active model is text-only, serve any cached vision transcription cleanly.
		if (cachedVision.size === pages.length) {
			const blocks = pages.map((p) => {
				const vp = cachedVision.get(p)!;
				return `[source:${sourceId}#p${p}] Cached visual transcript for page ${p} of "${mat.title}":\n${vp.markdownText}`;
			});
			return toToolResult({
				text: blocks.join("\n\n"),
				details: { sourceId, ...(filePath ? { filePath } : {}), pages, fromVisionCache: true },
			});
		}
		const delegate = filePath
			? `pdf({ sourceId: "${sourceId}", filePath: "${filePath}", question: "..." })`
			: `pdf({ sourceId: "${sourceId}", question: "..." })`;
		return toToolResult({
			text: `The current conversation model does not accept direct image inputs, so \`inspect_page\` cannot return rendered pages here. Dispatch the vision-capable \`pdf\` subagent instead: ${delegate}.`,
			details: { sourceId, ...(filePath ? { filePath } : {}), visionUnsupported: true },
		});
	}
	if (!ctx.readPdfBytes) {
		return invalidInputResult("read_material", [
			`Visual PDF page inspection is unavailable in this environment for "${mat.title}".`,
		]);
	}
	const dpi = Math.max(72, Math.min(input.dpi ?? 150, 220));
	const { bytes } = await ctx.readPdfBytes(sourceId, filePath);
	signal?.throwIfAborted();
	const { doc, task } = await openPdfBytes(bytes, signal);
	try {
		const numPages = doc.numPages;
		const invalid = pages.filter((p) => !Number.isInteger(p) || p < 1 || p > numPages);
		if (invalid.length > 0) {
			return invalidInputResult("read_material", [
				`PDF "${mat.title}" has ${numPages} page${numPages === 1 ? "" : "s"}; invalid page(s): ${invalid.join(", ")}.`,
			]);
		}
		const content: Array<TextContent | ImageContent> = [];
		const rendered: number[] = [];
		const uncachedPages: number[] = [];
		for (const p of pages) {
			signal?.throwIfAborted();
			const cached = cachedVision.get(p);
			if (!cached) uncachedPages.push(p);
			const pdfPage = await doc.getPage(p);
			const png = await renderOpenPdfPage(pdfPage, { dpi, fitLongSide: 1600 }, signal);
			const processed = await processImage(png, "image/png");
			if (!processed.ok) {
				content.push({
					type: "text",
					text: `[source:${sourceId}#p${p}] Render failed: ${processed.message}`,
				});
				continue;
			}
			rendered.push(p);
			const transcriptHeader = cached
				? `\n[Cached visual transcript]\n${cached.markdownText}`
				: "";
			content.push({
				type: "text",
				text: `[source:${sourceId}#p${p}] Rendered page ${p} of ${numPages} from "${mat.title}" (${dpi} DPI).${transcriptHeader}`,
			});
			content.push({
				type: "image",
				data: processed.data,
				mimeType: processed.mimeType,
			});
		}
		if (uncachedPages.length > 0 && ctx.queueVisionTranscription) {
			try {
				ctx.queueVisionTranscription(sourceId, filePath, uncachedPages);
			} catch {
				// Write-through caching is strictly best-effort.
			}
		}
		return {
			content,
			details: {
				sourceId,
				title: mat.title,
				pages: rendered,
				totalPages: numPages,
				dpi,
				cachedPages: [...cachedVision.keys()],
			},
		};
	} finally {
		await task.destroy().catch(() => {});
	}
}
