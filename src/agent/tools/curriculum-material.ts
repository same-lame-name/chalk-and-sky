/**
 * Format-agnostic read-only `read_material` agent tool (`Workstream 2`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 * One invariant 6-action flat `Type.Object` schema from Turn 1 across all rooms:
 *  - `list`: attached materials, compile status, section/problem counts, linked Sky count (+ optional `refresh` for Desktop folders/files)
 *  - `overview`: compiled Source Dossier + paginated hierarchical `corpus_sections` / folder tree (eliminates 60-file cutoff)
 *  - `problems`: paginated `corpus_extracted_problems` catalog (`corpusProblemId`, label, title, location, gist, solution flag)
 *  - `search`: hybrid Porter FTS5 + Float16 cosine retrieval across indexed `corpus_chunks` (incl. transcribed visual PDFs)
 *  - `read`: logical `sectionId`, chunk-indexed (`chunkIndex`/`span <= 16`), page-range (`pageStart`/`pageEnd`), or line-sliced reading (`20,000`-char cap)
 *  - `inspect_page`: synchronous visual inspection of 1-2 PDF pages with cached `corpus_vision_pages` text + non-blocking write-through caching
 */
import { Type, type Static } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { stripSourceCitationWrapper } from "../../core/chains.ts";
import type {
	CorpusCompileStatus,
	CorpusExtractedProblem,
	CorpusSection,
	CorpusSourceDossier,
	CorpusSourceFormat,
	CorpusSourceMeta,
	CorpusVisionPage,
	CurriculumOutlineHeading,
} from "../../core/contracts/curriculum.ts";
import { invalidInputResult, toToolResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";
import { executeInspectPageAction } from "./curriculum-material-vision.ts";
import {
	READ_MATERIAL_MAX_CHARS,
	READ_MATERIAL_MAX_INSPECT_PAGES,
	READ_MATERIAL_MAX_LINES,
	READ_MATERIAL_MAX_SEARCH_HITS,
	READ_MATERIAL_MAX_SPAN,
	READ_MATERIAL_SNIPPET_CHARS,
	formatChunkReadResult,
	formatCitationTag,
	formatProblemLocation,
	formatSectionLocation,
	searchMaterialLines,
	sliceExtractedMarkdown,
} from "./curriculum-material-format.ts";

export {
	READ_MATERIAL_MAX_CHARS,
	READ_MATERIAL_MAX_INSPECT_PAGES,
	READ_MATERIAL_MAX_LINES,
	READ_MATERIAL_MAX_SEARCH_HITS,
	READ_MATERIAL_MAX_SPAN,
	READ_MATERIAL_SNIPPET_CHARS,
};

export interface CurriculumMaterialSummary {
	readonly sourceId: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly pageCount: number | null;
	readonly outline: readonly CurriculumOutlineHeading[];
	readonly hasExtractedText: boolean;
	readonly totalLines: number;
	readonly charCount: number;
	readonly chunkCount?: number;
	readonly localPath?: string | null;
	readonly sourceMeta?: CorpusSourceMeta;
	readonly compileStatus?: CorpusCompileStatus;
	readonly sectionCount?: number;
	readonly extractedProblemCount?: number;
	readonly transcribedPageCount?: number;
	readonly linkedSkyStarCount?: number;
}

export interface CurriculumMaterialRecord extends CurriculumMaterialSummary {
	readonly extractedMarkdown: string | null;
}

export interface CurriculumMaterialChunkHit {
	readonly chunkId: string;
	readonly corpusSourceId: string;
	readonly sourceTitle: string;
	readonly chunkIndex: number;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly lineStart: number;
	readonly lineEnd: number;
	readonly snippet: string;
	readonly score: number;
}

export interface CurriculumMaterialChunkRecord {
	readonly id: string;
	readonly corpusSourceId: string;
	readonly chunkIndex: number;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly lineStart: number;
	readonly lineEnd: number;
	readonly text: string;
	readonly contextualText: string;
}

export interface CurriculumMaterialOverviewResult {
	readonly dossier: CorpusSourceDossier | null;
	readonly sections: readonly CorpusSection[];
	readonly totalSections: number;
	readonly hasMore: boolean;
	readonly extractedProblemCount: number;
	readonly linkedSkyStarCount?: number;
}

export interface CurriculumMaterialProblemsResult {
	readonly problems: readonly CorpusExtractedProblem[];
	readonly total: number;
	readonly hasMore: boolean;
	readonly compileStatus?: CorpusCompileStatus;
}

export interface CurriculumMaterialContext {
	readonly listMaterials: () => readonly CurriculumMaterialRecord[];
	readonly getMaterial: (sourceId: string) => CurriculumMaterialRecord | null;
	/** Optional passive/explicit Desktop refresh hook (`local_folder` / `local_path`). */
	readonly refreshLocalSources?: (options: {
		sourceId?: string;
		force: boolean;
		signal?: AbortSignal;
	}) => Promise<{ checked: number; updated: number; notes?: readonly string[] }>;
	/** Optional compiled dossier + paginated section/folder tree reader (`action='overview'`). */
	readonly getOverview?: (
		sourceId: string,
		options: { parentSectionId?: string; dirPrefix?: string; offset?: number; limit?: number },
	) => CurriculumMaterialOverviewResult;
	/** Optional extracted problem inventory reader (`action='problems'`). */
	readonly listProblems?: (
		sourceId: string,
		options: { sectionId?: string; query?: string; offset?: number; limit?: number },
	) => CurriculumMaterialProblemsResult;
	/** Optional logical section lookup for `action='read'` with `sectionId`. */
	readonly getSection?: (sourceId: string, sectionId: string) => CorpusSection | null;
	/** Optional hybrid FTS5 + vector search over `corpus_chunks`. */
	readonly searchChunks?: (params: {
		query: string;
		sourceIds?: readonly string[];
		filePath?: string;
		limit?: number;
		signal?: AbortSignal;
	}) => Promise<{ hits: readonly CurriculumMaterialChunkHit[]; semanticUsed?: boolean }>;
	/** Optional indexed chunk/page reader over `corpus_chunks`. */
	readonly readChunks?: (
		sourceId: string,
		options: { chunkIndex?: number; span?: number; pageStart?: number; pageEnd?: number; filePath?: string },
	) => { chunks: readonly CurriculumMaterialChunkRecord[]; totalChunks: number };
	/** Optional raw PDF byte loader supporting `local_path`, nested folder PDFs (`filePath`), and SQLite `blob` sources. */
	readonly readPdfBytes?: (sourceId: string, filePath?: string) => Promise<{ bytes: Uint8Array; label: string }>;
	/** Optional persistent Vision page cache lookup (`corpus_vision_pages`). */
	readonly getCachedVisionPages?: (
		sourceId: string,
		filePath: string | undefined,
		pages: readonly number[],
	) => Map<number, CorpusVisionPage>;
	/** Optional non-blocking write-through Vision transcription trigger for uncached pages. */
	readonly queueVisionTranscription?: (
		sourceId: string,
		filePath: string | undefined,
		pages: readonly number[],
	) => void;
	/** Whether the active conversation model accepts image inputs (false => `inspect_page` delegates to vision-slot `pdf` tool). */
	readonly supportsImages?: boolean;
}

export const readMaterialInputSchema = Type.Object({
	action: Type.Enum(["list", "overview", "problems", "search", "read", "inspect_page"], {
		description:
			"'list' (inventory + refresh), 'overview' (dossier + sections/folder), 'problems' (catalog w/ corpusProblemId), 'search' (hybrid), 'read' (sectionId/chunkIndex/pages/lines), 'inspect_page' (1-2 PDF pages).",
	}),
	sourceId: Type.Optional(
		Type.String({ minLength: 1, maxLength: 120, description: "Material sourceId (req: overview/problems/read/inspect_page)." }),
	),
	refresh: Type.Optional(
		Type.Boolean({ description: "action='list': force local disk re-sync." }),
	),
	parentSectionId: Type.Optional(
		Type.String({ minLength: 1, maxLength: 64, description: "action='overview': drill into child sections." }),
	),
	dirPrefix: Type.Optional(
		Type.String({ minLength: 1, maxLength: 200, description: "action='overview': folder subdirectory prefix." }),
	),
	sectionId: Type.Optional(
		Type.String({ minLength: 1, maxLength: 64, description: "Section id for read or problems filter." }),
	),
	filePath: Type.Optional(
		Type.String({ minLength: 1, maxLength: 260, description: "Relative file path inside a folder material." }),
	),
	query: Type.Optional(
		Type.String({ minLength: 1, maxLength: 200, description: "Query for search (req) or problems filter." }),
	),
	chunkIndex: Type.Optional(
		Type.Integer({ minimum: 0, description: "0-indexed chunk for action='read'." }),
	),
	span: Type.Optional(
		Type.Integer({ minimum: 1, maximum: READ_MATERIAL_MAX_SPAN, description: `Consecutive chunks (1-${READ_MATERIAL_MAX_SPAN}, default 3).` }),
	),
	pageStart: Type.Optional(
		Type.Integer({ minimum: 1, description: "1-indexed start page (action='read')." }),
	),
	pageEnd: Type.Optional(
		Type.Integer({ minimum: 1, description: "1-indexed end page inclusive (action='read')." }),
	),
	page: Type.Optional(
		Type.Integer({ minimum: 1, description: "1-indexed PDF page (action='inspect_page')." }),
	),
	pages: Type.Optional(
		Type.Array(Type.Integer({ minimum: 1 }), {
			minItems: 1,
			maxItems: READ_MATERIAL_MAX_INSPECT_PAGES,
			description: `1-${READ_MATERIAL_MAX_INSPECT_PAGES} PDF pages (action='inspect_page').`,
		}),
	),
	dpi: Type.Optional(
		Type.Integer({ minimum: 72, maximum: 220, description: "Render DPI (default 150)." }),
	),
	offset: Type.Optional(
		Type.Integer({ minimum: 0, description: "Pagination offset (0-indexed overview/problems; 1-indexed line slice)." }),
	),
	limit: Type.Optional(
		Type.Integer({ minimum: 1, maximum: READ_MATERIAL_MAX_LINES, description: `Max items/lines (max ${READ_MATERIAL_MAX_LINES}).` }),
	),
});

export type ReadMaterialInput = Static<typeof readMaterialInputSchema>;

function normalizeSourceId(raw: string | undefined): string {
	const trimmed = raw?.trim() ?? "";
	return trimmed ? stripSourceCitationWrapper(trimmed) : "";
}

function autoResolveSingleSourceId(
	ctx: CurriculumMaterialContext,
	explicitSourceId: string,
	predicate?: (m: CurriculumMaterialRecord) => boolean,
): string {
	if (explicitSourceId) return explicitSourceId;
	const candidates = predicate ? ctx.listMaterials().filter(predicate) : ctx.listMaterials();
	return candidates.length === 1 ? candidates[0]!.sourceId : "";
}

export function createReadMaterialTool(
	ctx: CurriculumMaterialContext,
): AgentTool<typeof readMaterialInputSchema> {
	return {
		name: "read_material",
		label: "Read attached material",
		description:
			"Inspect attached study materials (prefer 'overview' and 'problems' before raw reads; use 'inspect_page' for 1-2 visual PDF pages).",
		parameters: readMaterialInputSchema,
		prepareArguments: (args: unknown) => {
			const healed = healEncodedArguments(args, readMaterialInputSchema);
			if (healed && typeof healed === "object" && !Array.isArray(healed)) {
				const rec = healed as Record<string, unknown>;
				if (typeof rec.sourceId === "string") {
					const stripped = stripSourceCitationWrapper(rec.sourceId);
					if (stripped && stripped !== rec.sourceId) {
						return { ...rec, sourceId: stripped } as never;
					}
				}
			}
			return healed as never;
		},
		executionMode: "sequential",
		execute: async (_toolCallId, input, signal) => {
			const resolvedSourceId = normalizeSourceId(input.sourceId);
			if (input.action === "list") {
				let refreshNote = "";
				if (ctx.refreshLocalSources) {
					try {
						const res = await ctx.refreshLocalSources({
							sourceId: resolvedSourceId || undefined,
							force: input.refresh === true,
							signal,
						});
						if (res.updated > 0) {
							refreshNote = `\n[Synced ${res.updated} updated local material${res.updated === 1 ? "" : "s"} from disk.]`;
						} else if (input.refresh === true && res.checked > 0) {
							refreshNote = `\n[Checked ${res.checked} local material${res.checked === 1 ? "" : "s"} — already up to date.]`;
						}
					} catch {
						// Best-effort refresh must never block listing.
					}
				}

				const list = ctx.listMaterials().map((m) => ({
					sourceId: m.sourceId,
					title: m.title,
					format: m.format,
					pageCount: m.pageCount,
					visualOnly: Boolean(m.sourceMeta?.visualOnly),
					transcribedPageCount: m.transcribedPageCount ?? m.sourceMeta?.transcribedPageCount ?? 0,
					compileStatus: m.compileStatus ?? "not_needed",
					sectionCount: m.sectionCount ?? 0,
					extractedProblemCount: m.extractedProblemCount ?? 0,
					linkedSkyStarCount: m.linkedSkyStarCount ?? 0,
					fileCount: m.sourceMeta?.fileCount,
					skippedFileCount: m.sourceMeta?.skippedFileCount,
					hasExtractedText: m.hasExtractedText,
					chunkCount: m.chunkCount ?? 0,
					totalLines: m.totalLines,
					charCount: m.charCount,
					...(m.localPath && !m.hasExtractedText ? { localPath: m.localPath } : {}),
				}));
				if (list.length === 0) {
					return toToolResult({ materials: [], summary: "No materials are attached to this session or curriculum." });
				}
				return toToolResult({
					materials: list,
					summary:
						list
							.map((m) => {
								const pages = m.pageCount ? `, ${m.pageCount} pp.` : "";
								const bits: string[] = [];
								if (m.format === "folder") {
									bits.push(`${m.fileCount ?? 0} files`, `${m.chunkCount} chunks`);
									if (m.skippedFileCount) bits.push(`${m.skippedFileCount} skipped`);
								} else if (m.visualOnly) {
									bits.push(
										m.transcribedPageCount > 0
											? `visual PDF (${m.transcribedPageCount}/${m.pageCount ?? "?"} pp. transcribed)`
											: "visual-only PDF",
									);
								} else if (m.chunkCount > 0) {
									bits.push(`${m.chunkCount} chunks`);
								} else if (m.hasExtractedText) {
									bits.push(`${m.totalLines} lines`);
								}
								if (m.sectionCount > 0) bits.push(`${m.sectionCount} sections`);
								if (m.extractedProblemCount > 0) bits.push(`${m.extractedProblemCount} indexed problems`);
								if (m.compileStatus && m.compileStatus !== "not_needed") bits.push(`index: ${m.compileStatus}`);
								if (m.linkedSkyStarCount > 0) bits.push(`${m.linkedSkyStarCount} existing Sky stars (exposure)`);
								return `- [${m.sourceId}] ${m.title} (${m.format}${pages}; ${bits.join(", ")}) — call action='overview'${m.extractedProblemCount > 0 ? " or action='problems'" : ""}`;
							})
							.join("\n") + refreshNote,
				});
			}

			if (input.action === "overview") {
				const sourceId = autoResolveSingleSourceId(ctx, resolvedSourceId);
				if (!sourceId) {
					const available = ctx.listMaterials().map((m) => m.sourceId);
					return invalidInputResult("read_material", [
						available.length > 0
							? `action 'overview' requires sourceId. Available: ${available.join(", ")}`
							: "action 'overview' requires sourceId (no materials are attached).",
					]);
				}
				if (ctx.refreshLocalSources) {
					try {
						await ctx.refreshLocalSources({ sourceId, force: false, signal });
					} catch {
						// Best-effort passive stat check.
					}
				}
				const mat = ctx.getMaterial(sourceId);
				if (!mat) {
					return invalidInputResult("read_material", [
						`No attached material found with sourceId "${sourceId}". Call action='list' to see attached sourceIds.`,
					]);
				}
				const offset = Math.max(0, Math.floor(input.offset ?? 0));
				const limit = Math.max(1, Math.min(Math.floor(input.limit ?? 40), 80));
				const isOpeningCall = offset === 0 && !input.parentSectionId && !input.dirPrefix;

				if (ctx.getOverview) {
					const ov = ctx.getOverview(sourceId, {
						parentSectionId: input.parentSectionId?.trim() || undefined,
						dirPrefix: input.dirPrefix?.trim() || undefined,
						offset,
						limit,
					});
					const effectiveCompileStatus = ov.dossier?.compileStatus ?? mat.compileStatus ?? "not_needed";
					const lines: string[] = [
						`Material overview: "${mat.title}" [${mat.sourceId}] (${mat.format}${mat.pageCount ? `, ${mat.pageCount} pp.` : ""})`,
					];
					if (isOpeningCall && ov.dossier) {
						lines.push(`Index status: ${ov.dossier.compileStatus} (${ov.dossier.windowsDone}/${ov.dossier.windowsTotal} windows, ${ov.extractedProblemCount} extracted problem(s))`);
						if (ov.dossier.pedagogicalVoice) lines.push(`Author / pedagogical voice: ${ov.dossier.pedagogicalVoice}`);
						if (ov.dossier.overallArc) lines.push(`Overall arc: ${ov.dossier.overallArc}`);
						if (ov.dossier.notationConventions) lines.push(`Notation conventions: ${ov.dossier.notationConventions}`);
					} else if (isOpeningCall) {
						lines.push(
							`Index status: ${effectiveCompileStatus} (${ov.extractedProblemCount} extracted problem(s))`,
						);
					}
					if (
						isOpeningCall &&
						(effectiveCompileStatus === "pending" || effectiveCompileStatus === "running")
					) {
						lines.push(
							"[Indexing in progress — use action='search' or targeted action='read'(pageStart, pageEnd) rather than scraping chunks sequentially.]",
						);
					}
					if (ov.linkedSkyStarCount && ov.linkedSkyStarCount > 0 && isOpeningCall) {
						lines.push(`Linked Sky stars (imported exposure, not verified mastery): ${ov.linkedSkyStarCount}`);
					}

					const scopeDesc = input.parentSectionId
						? `children of ${input.parentSectionId}`
						: input.dirPrefix
							? `under "${input.dirPrefix}"`
							: "structure";
					lines.push(
						`Sections (${scopeDesc}, showing ${ov.sections.length} of ${ov.totalSections}, offset=${offset}):`,
					);
					for (const sec of ov.sections) {
						const indent = sec.depth > 1 ? "  " : "";
						const loc = formatSectionLocation(sec);
						const summaryPart = sec.summary ? ` — ${sec.summary}` : "";
						lines.push(`${indent}- [${sec.sectionId}] (${sec.sectionKind}) ${sec.title}${loc ? ` (${loc})` : ""}${summaryPart}`);
					}
					if (ov.hasMore) {
						lines.push(
							`[More sections available: call action='overview', sourceId='${sourceId}', offset=${offset + ov.sections.length}${input.parentSectionId ? `, parentSectionId='${input.parentSectionId}'` : ""}${input.dirPrefix ? `, dirPrefix='${input.dirPrefix}'` : ""}.]`,
						);
					}
					if (ov.extractedProblemCount > 0 && isOpeningCall) {
						lines.push(
							`[Extracted problem catalog ready (${ov.extractedProblemCount} entries): call action='problems', sourceId='${sourceId}' to inspect and bind by corpusProblemId.]`,
						);
					}
					return toToolResult({
						sourceId,
						title: mat.title,
						dossier: isOpeningCall ? ov.dossier : null,
						sections: ov.sections,
						totalSections: ov.totalSections,
						offset,
						hasMore: ov.hasMore,
						extractedProblemCount: ov.extractedProblemCount,
						summary: lines.join("\n"),
					});
				}

				// Fallback for minimal mock harnesses without `getOverview`.
				const manifest = mat.sourceMeta?.fileManifest ?? [];
				const items =
					manifest.length > 0
						? manifest.slice(offset, offset + limit).map((f) => `- ${f.relPath} (${f.format})`)
						: mat.outline.slice(offset, offset + limit).map((h) => `- ${h.title}${h.page ? ` (p. ${h.page})` : ""}`);
				const total = manifest.length > 0 ? manifest.length : mat.outline.length;
				const hasMore = offset + items.length < total;
				const indexingNote =
					isOpeningCall && (mat.compileStatus === "pending" || mat.compileStatus === "running")
						? ["[Indexing in progress — use action='search' or targeted action='read'(pageStart, pageEnd) rather than scraping chunks sequentially.]"]
						: [];
				return toToolResult({
					sourceId,
					title: mat.title,
					totalSections: total,
					offset,
					hasMore,
					summary: [
						`Material overview: "${mat.title}" [${mat.sourceId}] (${items.length} of ${total})`,
						...indexingNote,
						...items,
					].join("\n"),
				});
			}

			if (input.action === "problems") {
				const sourceId = autoResolveSingleSourceId(ctx, resolvedSourceId);
				if (!sourceId) {
					const available = ctx.listMaterials().map((m) => m.sourceId);
					return invalidInputResult("read_material", [
						available.length > 0
							? `action 'problems' requires sourceId. Available: ${available.join(", ")}`
							: "action 'problems' requires sourceId (no materials are attached).",
					]);
				}
				const mat = ctx.getMaterial(sourceId);
				if (!mat) {
					return invalidInputResult("read_material", [
						`No attached material found with sourceId "${sourceId}". Call action='list' to see attached sourceIds.`,
					]);
				}
				const offset = Math.max(0, Math.floor(input.offset ?? 0));
				const limit = Math.max(1, Math.min(Math.floor(input.limit ?? 20), 40));
				if (!ctx.listProblems) {
					return toToolResult({
						sourceId,
						problems: [],
						total: 0,
						hasMore: false,
						summary: `No compiled problem catalog is available for "${mat.title}" yet. Use action='search' or action='read' to inspect exercises directly.`,
					});
				}
				const res = ctx.listProblems(sourceId, {
					sectionId: input.sectionId?.trim() || undefined,
					query: input.query?.trim() || undefined,
					offset,
					limit,
				});
				if (res.total === 0) {
					const statusHint =
						res.compileStatus === "running" || res.compileStatus === "pending"
							? ` (source indexing is currently ${res.compileStatus}; avoid inventing composite multi-exercise inline problem bundles while indexing completes — draft unit structure or use action='search'/'read' for targeted inspection, and bind extracted corpusProblemIds once indexing is ready)`
							: "";
					return toToolResult({
						sourceId,
						problems: [],
						total: 0,
						hasMore: false,
						compileStatus: res.compileStatus,
						summary: `No extracted problems matched for "${mat.title}"${statusHint}.`,
					});
				}
				const lines = [
					`Extracted problems for "${mat.title}" [${sourceId}] (showing ${res.problems.length} of ${res.total}, offset=${offset}):`,
					...res.problems.map((p) => {
						const loc = formatProblemLocation(p);
						const flags = [
							p.kind,
							p.difficultyHint ? `diff:${p.difficultyHint}` : "",
							p.hasWorkedSolution ? "has worked solution" : "",
						]
							.filter(Boolean)
							.join(", ");
						const head = p.label ? `${p.label} — ${p.title}` : p.title;
						return `- [corpusProblemId: ${p.id}] ${head} (${flags}${loc ? `; ${loc}` : ""})\n  ${p.gist}`;
					}),
				];
				if (res.hasMore) {
					lines.push(
						`[More problems available: call action='problems', sourceId='${sourceId}', offset=${offset + res.problems.length}${input.sectionId ? `, sectionId='${input.sectionId}'` : ""}${input.query ? `, query='${input.query}'` : ""}.]`,
					);
				}
				return toToolResult({
					sourceId,
					problems: res.problems.map((p) => ({
						corpusProblemId: p.id,
						sectionId: p.sectionId,
						kind: p.kind,
						label: p.label,
						title: p.title,
						gist: p.gist,
						hasWorkedSolution: p.hasWorkedSolution,
						difficultyHint: p.difficultyHint,
						location: formatProblemLocation(p),
						filePath: p.filePath,
						pageStart: p.pageStart,
						pageEnd: p.pageEnd,
						chunkStart: p.chunkStart,
						chunkEnd: p.chunkEnd,
					})),
					total: res.total,
					offset,
					hasMore: res.hasMore,
					summary: lines.join("\n"),
				});
			}

			if (input.action === "search") {
				const query = input.query?.trim();
				if (!query) {
					return invalidInputResult("read_material", ["action 'search' requires a non-empty query."]);
				}
				const pool = resolvedSourceId
					? (() => {
							const found = ctx.getMaterial(resolvedSourceId);
							return found ? [found] : [];
						})()
					: ctx.listMaterials();
				if (pool.length === 0) {
					return invalidInputResult("read_material", [
						resolvedSourceId
							? `No attached material found with sourceId "${resolvedSourceId}".`
							: "No materials are attached to this session or curriculum.",
					]);
				}

				if (ctx.searchChunks) {
					const { hits, semanticUsed } = await ctx.searchChunks({
						query,
						sourceIds: pool.map((m) => m.sourceId),
						filePath: input.filePath?.trim() || undefined,
						limit: READ_MATERIAL_MAX_SEARCH_HITS,
						signal,
					});
					if (hits.length > 0) {
						return toToolResult({
							hits: hits.map((h) => ({
								sourceId: h.corpusSourceId,
								title: h.sourceTitle,
								chunkIndex: h.chunkIndex,
								sectionPath: h.sectionPath,
								pageStart: h.pageStart,
								pageEnd: h.pageEnd,
								lineNumber: h.lineStart,
								citation: formatCitationTag(h.corpusSourceId, h.pageStart, h.pageEnd, h.chunkIndex),
								snippet: h.snippet,
							})),
							semanticUsed: Boolean(semanticUsed),
							summary: hits
								.map((h) => {
									const cite = formatCitationTag(h.corpusSourceId, h.pageStart, h.pageEnd, h.chunkIndex);
									const sec = h.sectionPath.length > 0 ? ` · ${h.sectionPath.join(" > ")}` : "";
									return `${cite} ${h.sourceTitle}${sec} (chunk ${h.chunkIndex}, line ${h.lineStart}): ${h.snippet}`;
								})
								.join("\n"),
						});
					}
				}

				const hits = searchMaterialLines(pool, query);
				if (hits.length === 0) {
					return toToolResult({
						hits: [],
						summary: `No matches for "${query}" in the attached material text.`,
					});
				}
				return toToolResult({
					hits,
					summary: hits
						.map((h) => `[${h.sourceId} · ${h.title}, line ${h.lineNumber}]: ${h.snippet}`)
						.join("\n"),
				});
			}

			if (input.action === "inspect_page") {
				const inspectSourceId = autoResolveSingleSourceId(
					ctx,
					resolvedSourceId,
					(m) => m.format === "pdf" || m.format === "folder",
				);
				return executeInspectPageAction(ctx, input, inspectSourceId, signal);
			}

			// action === "read"
			const sourceId = autoResolveSingleSourceId(ctx, resolvedSourceId);
			if (!sourceId) {
				const available = ctx.listMaterials().map((m) => m.sourceId);
				return invalidInputResult("read_material", [
					available.length > 0
						? `action 'read' requires sourceId. Available: ${available.join(", ")}`
						: "action 'read' requires sourceId (no materials are currently attached).",
				]);
			}
			const mat = ctx.getMaterial(sourceId);
			if (!mat) {
				return invalidInputResult("read_material", [
					`No attached material found with sourceId "${sourceId}". Call action='list' to see attached sourceIds.`,
				]);
			}

			// Resolve optional logical sectionId into chunkIndex/span/filePath bounds cleanly.
			let resolvedChunkIndex = input.chunkIndex;
			let resolvedSpan = input.span;
			let resolvedFilePath = input.filePath?.trim() || undefined;
			const sectionId = input.sectionId?.trim() || undefined;
			if (sectionId && ctx.getSection) {
				const sec = ctx.getSection(sourceId, sectionId);
				if (!sec) {
					return invalidInputResult("read_material", [
						`Unknown sectionId "${sectionId}" in "${mat.title}". Call action='overview', sourceId='${sourceId}' to list sectionIds.`,
					]);
				}
				const sectionCount = Math.max(1, sec.chunkEnd - sec.chunkStart + 1);
				resolvedChunkIndex = resolvedChunkIndex ?? sec.chunkStart;
				resolvedSpan = resolvedSpan ?? Math.min(READ_MATERIAL_MAX_SPAN, sectionCount);
				if (!resolvedFilePath && sec.filePath && !sec.filePath.endsWith("/")) {
					resolvedFilePath = sec.filePath;
				}
			}

			const wantsChunks =
				ctx.readChunks !== undefined &&
				(resolvedChunkIndex !== undefined ||
					resolvedFilePath !== undefined ||
					sectionId !== undefined ||
					input.pageStart !== undefined ||
					input.pageEnd !== undefined ||
					(input.offset === undefined && input.limit === undefined && (mat.chunkCount ?? 0) > 0));

			if (wantsChunks && ctx.readChunks) {
				const { chunks, totalChunks } = ctx.readChunks(sourceId, {
					chunkIndex: resolvedChunkIndex,
					span: resolvedSpan,
					pageStart: input.pageStart,
					pageEnd: input.pageEnd,
					filePath: resolvedFilePath,
				});
				if (chunks.length > 0) {
					const text = formatChunkReadResult(mat, chunks, totalChunks);
					return toToolResult({
						text,
						details: {
							sourceId: mat.sourceId,
							title: mat.title,
							format: mat.format,
							...(sectionId ? { sectionId } : {}),
							...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
							chunkIndices: chunks.map((c) => c.chunkIndex),
							totalChunks,
							pageStart: chunks[0]?.pageStart ?? null,
							pageEnd: chunks[chunks.length - 1]?.pageEnd ?? null,
							text,
						},
					});
				}
				if (resolvedFilePath) {
					const manifestEntry = mat.sourceMeta?.fileManifest?.find(
						(f) => f.relPath.toLowerCase() === resolvedFilePath!.toLowerCase(),
					);
					const hint = manifestEntry?.visualOnly
						? `"${resolvedFilePath}" inside "${mat.title}" is a visual-only PDF (${manifestEntry.pageCount ?? "?"} pp.). Use read_material(action='inspect_page', sourceId='${mat.sourceId}', filePath='${manifestEntry.relPath}', page=1) or dispatch the \`pdf\` tool.`
						: `No indexed chunks matched filePath "${resolvedFilePath}" in "${mat.title}". Call action='overview' to inspect the folder tree.`;
					return toToolResult({
						text: hint,
						details: { sourceId: mat.sourceId, title: mat.title, filePath: resolvedFilePath, text: hint },
					});
				}
				if (input.pageStart !== undefined || input.pageEnd !== undefined) {
					// Lazily queue vision transcription for uncached visual PDF pages if available.
					if (mat.format === "pdf" && ctx.queueVisionTranscription) {
						const pStart = Math.max(1, input.pageStart ?? input.pageEnd ?? 1);
						const pEnd = Math.min(pStart + 9, Math.max(pStart, input.pageEnd ?? pStart));
						const targetPages: number[] = [];
						for (let p = pStart; p <= pEnd; p++) targetPages.push(p);
						try {
							ctx.queueVisionTranscription(mat.sourceId, undefined, targetPages);
						} catch {
							// Best-effort lazy trigger.
						}
					}
					const hint =
						mat.format === "pdf"
							? `No extracted text chunks matched pages ${input.pageStart ?? input.pageEnd}-${input.pageEnd ?? input.pageStart} in "${mat.title}". Try action='inspect_page' to inspect those pages visually.`
							: `No chunks matched pages ${input.pageStart ?? input.pageEnd}-${input.pageEnd ?? input.pageStart} in "${mat.title}".`;
					return toToolResult({ text: hint, details: { sourceId: mat.sourceId, title: mat.title, text: hint } });
				}
			}

			if (!mat.extractedMarkdown) {
				const hint =
					mat.format === "pdf"
						? `${mat.sourceMeta?.visualOnly ? "This is a scanned/visual-only PDF" : "This PDF stores its outline only"}; use read_material(action='inspect_page', sourceId='${mat.sourceId}', page=N) or dispatch the \`pdf\` tool with sourceId="${mat.sourceId}".`
						: mat.format === "folder"
							? `Folder "${mat.title}" has no text chunks indexed (may contain only visual-only PDFs). Call action='overview' to see its folder tree and use action='inspect_page' with filePath.`
							: "No extracted text is stored for this material.";
				return toToolResult({
					text: hint,
					details: {
						sourceId: mat.sourceId,
						title: mat.title,
						format: mat.format,
						outline: mat.outline.slice(0, 60),
						text: hint,
					},
				});
			}

			const sliced = sliceExtractedMarkdown(mat.extractedMarkdown, input.offset, input.limit);
			return toToolResult({
				text: sliced.text,
				details: {
					sourceId: mat.sourceId,
					title: mat.title,
					format: mat.format,
					startLine: sliced.startLine,
					endLine: sliced.endLine,
					totalLines: sliced.totalLines,
					hasMore: sliced.hasMore,
					text: sliced.text,
				},
			});
		},
	};
}
