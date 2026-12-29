/**
 * SQLite WAL store for compiled corpus artifacts (`workbench.db v10`):
 *  - `corpus_sections` (Tier-1 deterministic tree + Tier-2 summaries/notes)
 *  - `corpus_source_dossiers` (Tier-2 compile-once content-fingerprinted guide)
 *  - `corpus_extracted_problems` (Tier-2 verbatim grounded problem inventory)
 *  - `corpus_vision_pages` (Persistent page-level visual PDF transcriptions)
 */
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	CorpusCompileStatus,
	CorpusExtractedProblem,
	CorpusSection,
	CorpusSectionKind,
	CorpusSectionNotes,
	CorpusSource,
	CorpusSourceDossier,
	CorpusVisionPage,
	CurriculumProblemDifficulty,
	CurriculumProblemKind,
} from "../core/contracts/curriculum.ts";
import { buildCorpusSections, type CorpusSectionChunkInput } from "../core/corpus-structure.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";

export const CURRENT_CORPUS_COMPILER_VERSION = 2;

interface SectionRow {
	id: string;
	corpus_source_id: string;
	section_id: string;
	parent_section_id: string | null;
	order_index: number;
	depth: number;
	title: string;
	section_kind: CorpusSectionKind;
	file_path: string | null;
	page_start: number | null;
	page_end: number | null;
	chunk_start: number;
	chunk_end: number;
	token_estimate: number;
	detected_problem_count: number;
	summary: string | null;
	notes_json: string;
}

interface DossierRow {
	corpus_source_id: string;
	content_fp: string;
	compiler_version: number;
	compile_status: CorpusCompileStatus;
	compile_error: string | null;
	model_id: string | null;
	pedagogical_voice: string;
	overall_arc: string;
	notation_conventions: string;
	windows_total: number;
	windows_done: number;
	extracted_problem_count: number;
	usage_json: string | null;
	compiled_at: string | null;
	updated_at: string;
}

interface ExtractedProblemRow {
	id: string;
	corpus_source_id: string;
	section_id: string | null;
	order_index: number;
	kind: CurriculumProblemKind;
	label: string;
	title: string;
	gist: string;
	full_statement: string | null;
	has_worked_solution: number;
	difficulty_hint: CurriculumProblemDifficulty | null;
	file_path: string | null;
	page_start: number | null;
	page_end: number | null;
	chunk_start: number | null;
	chunk_end: number | null;
	created_at: string;
}

interface VisionPageRow {
	corpus_source_id: string;
	file_path: string;
	page_number: number;
	page_render_sha256: string;
	vision_model_id: string;
	markdown_text: string;
	has_diagrams: number;
	created_at: string;
	updated_at: string;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToSection(r: SectionRow): CorpusSection {
	return {
		id: r.id,
		corpusSourceId: r.corpus_source_id,
		sectionId: r.section_id,
		parentSectionId: r.parent_section_id,
		orderIndex: r.order_index,
		depth: r.depth,
		title: r.title,
		sectionKind: r.section_kind,
		filePath: r.file_path,
		pageStart: r.page_start,
		pageEnd: r.page_end,
		chunkStart: r.chunk_start,
		chunkEnd: r.chunk_end,
		tokenEstimate: r.token_estimate,
		detectedProblemCount: r.detected_problem_count,
		summary: r.summary,
		notes: safeJson<CorpusSectionNotes>(r.notes_json, {}),
	};
}

function rowToDossier(r: DossierRow): CorpusSourceDossier {
	return {
		corpusSourceId: r.corpus_source_id,
		contentFp: r.content_fp,
		compilerVersion: r.compiler_version,
		compileStatus: r.compile_status,
		compileError: r.compile_error,
		modelId: r.model_id,
		pedagogicalVoice: r.pedagogical_voice,
		overallArc: r.overall_arc,
		notationConventions: r.notation_conventions,
		windowsTotal: r.windows_total,
		windowsDone: r.windows_done,
		extractedProblemCount: r.extracted_problem_count,
		usageJson: r.usage_json,
		compiledAt: r.compiled_at,
		updatedAt: r.updated_at,
	};
}

function rowToExtractedProblem(r: ExtractedProblemRow): CorpusExtractedProblem {
	return {
		id: r.id,
		corpusSourceId: r.corpus_source_id,
		sectionId: r.section_id,
		orderIndex: r.order_index,
		kind: r.kind,
		label: r.label,
		title: r.title,
		gist: r.gist,
		fullStatement: r.full_statement,
		hasWorkedSolution: r.has_worked_solution === 1,
		difficultyHint: r.difficulty_hint,
		filePath: r.file_path,
		pageStart: r.page_start,
		pageEnd: r.page_end,
		chunkStart: r.chunk_start,
		chunkEnd: r.chunk_end,
		createdAt: r.created_at,
	};
}

function rowToVisionPage(r: VisionPageRow): CorpusVisionPage {
	return {
		corpusSourceId: r.corpus_source_id,
		filePath: r.file_path,
		pageNumber: r.page_number,
		pageRenderSha256: r.page_render_sha256,
		visionModelId: r.vision_model_id,
		markdownText: r.markdown_text,
		hasDiagrams: r.has_diagrams === 1,
		createdAt: r.created_at,
		updatedAt: r.updated_at,
	};
}

// ─── Deterministic Problem ID ────────────────────────────────────────────────

export function makeExtractedProblemId(params: {
	corpusSourceId: string;
	sectionId?: string | null;
	label?: string;
	title: string;
	chunkStart?: number | null;
}): string {
	const key = [
		params.corpusSourceId,
		params.sectionId ?? "",
		(params.label ?? "").trim().toLowerCase(),
		params.title.trim().toLowerCase(),
		String(params.chunkStart ?? ""),
	].join("|");
	return `cprob_${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
}

// ─── 1. Corpus Sections ──────────────────────────────────────────────────────

function normSectionTitle(title: string): string {
	return title.trim().toLowerCase().replace(/\s+/g, " ");
}

interface PriorSectionRecord {
	readonly sectionId: string;
	readonly summary: string | null;
	readonly notesJson: string;
}

export function replaceCorpusSectionsTx(
	db: DatabaseSync,
	corpusSourceId: string,
	sections: readonly CorpusSection[],
	options?: { preserveSummaries?: boolean },
): void {
	const priorByFile = new Map<string, PriorSectionRecord>();
	const priorByIdTitle = new Map<string, PriorSectionRecord>();
	const priorByDepthTitlePage = new Map<string, PriorSectionRecord>();
	if (options?.preserveSummaries) {
		const existing = db
			.prepare(
				`SELECT section_id, depth, title, file_path, page_start, summary, notes_json
				 FROM corpus_sections WHERE corpus_source_id = ?`,
			)
			.all(corpusSourceId) as Array<{
			section_id: string;
			depth: number;
			title: string;
			file_path: string | null;
			page_start: number | null;
			summary: string | null;
			notes_json: string;
		}>;
		for (const r of existing) {
			const rec: PriorSectionRecord = { sectionId: r.section_id, summary: r.summary, notesJson: r.notes_json };
			if (r.file_path && !priorByFile.has(r.file_path)) priorByFile.set(r.file_path, rec);
			priorByIdTitle.set(`${r.section_id}:${r.title}`, rec);
			const fallbackKey = `${r.depth}:${normSectionTitle(r.title)}:${r.page_start ?? ""}`;
			if (!priorByDepthTitlePage.has(fallbackKey)) priorByDepthTitlePage.set(fallbackKey, rec);
		}
	}

	db.prepare(`DELETE FROM corpus_sections WHERE corpus_source_id = ?`).run(corpusSourceId);
	if (sections.length === 0) return;

	const remappedSectionIds = new Map<string, string>();
	const ins = db.prepare(
		`INSERT INTO corpus_sections (
			id, corpus_source_id, section_id, parent_section_id, order_index, depth,
			title, section_kind, file_path, page_start, page_end, chunk_start, chunk_end,
			token_estimate, detected_problem_count, summary, notes_json
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	for (const sec of sections) {
		const matched = options?.preserveSummaries
			? ((sec.filePath ? priorByFile.get(sec.filePath) : undefined) ??
				priorByIdTitle.get(`${sec.sectionId}:${sec.title}`) ??
				priorByDepthTitlePage.get(`${sec.depth}:${normSectionTitle(sec.title)}:${sec.pageStart ?? ""}`))
			: undefined;
		if (matched && matched.sectionId !== sec.sectionId && !remappedSectionIds.has(matched.sectionId)) {
			remappedSectionIds.set(matched.sectionId, sec.sectionId);
		}
		const hasPriorNotes = Boolean(matched && (matched.summary || (matched.notesJson && matched.notesJson !== "{}")));
		const summary = sec.summary ?? (hasPriorNotes ? matched!.summary : null);
		const notesJson =
			sec.notes && Object.keys(sec.notes).length > 0
				? JSON.stringify(sec.notes)
				: hasPriorNotes
					? matched!.notesJson
					: "{}";
		ins.run(
			sec.id,
			corpusSourceId,
			sec.sectionId,
			sec.parentSectionId,
			sec.orderIndex,
			sec.depth,
			sec.title,
			sec.sectionKind,
			sec.filePath,
			sec.pageStart,
			sec.pageEnd,
			sec.chunkStart,
			sec.chunkEnd,
			sec.tokenEstimate,
			sec.detectedProblemCount,
			summary,
			notesJson,
		);
	}

	if (remappedSectionIds.size > 0) {
		const probRows = db
			.prepare(
				`SELECT id, section_id FROM corpus_extracted_problems
				 WHERE corpus_source_id = ? AND section_id IS NOT NULL`,
			)
			.all(corpusSourceId) as Array<{ id: string; section_id: string }>;
		const updProb = db.prepare(`UPDATE corpus_extracted_problems SET section_id = ? WHERE id = ?`);
		for (const row of probRows) {
			const nextSectionId = remappedSectionIds.get(row.section_id);
			if (nextSectionId) updProb.run(nextSectionId, row.id);
		}
	}
}

export function replaceCorpusSections(
	corpusSourceId: string,
	sections: readonly CorpusSection[],
	options?: { preserveSummaries?: boolean },
): void {
	withDb((db) => {
		withTransaction(db, () => replaceCorpusSectionsTx(db, corpusSourceId, sections, options));
	});
}

export function rebuildCorpusSectionsTx(
	db: DatabaseSync,
	corpusSourceId: string,
	options?: { preserveSummaries?: boolean },
): CorpusSection[] {
	const src = db
		.prepare(`SELECT id, title, format, storage_kind, outline_json, source_meta_json FROM corpus_sources WHERE id = ?`)
		.get(corpusSourceId) as
		| {
				id: string;
				title: string;
				format: CorpusSource["format"];
				storage_kind: CorpusSource["storageKind"];
				outline_json: string;
				source_meta_json?: string | null;
		  }
		| undefined;
	if (!src) return [];

	const chunkRows = db
		.prepare(
			`SELECT chunk_index, section_path_json, page_start, page_end, text, token_estimate
			 FROM corpus_chunks
			 WHERE corpus_source_id = ?
			 ORDER BY chunk_index ASC`,
		)
		.all(corpusSourceId) as Array<{
		chunk_index: number;
		section_path_json: string;
		page_start: number | null;
		page_end: number | null;
		text: string;
		token_estimate: number;
	}>;

	const chunks: CorpusSectionChunkInput[] = chunkRows.map((c) => ({
		chunkIndex: c.chunk_index,
		sectionPath: safeJson<string[]>(c.section_path_json, []),
		pageStart: c.page_start,
		pageEnd: c.page_end,
		text: c.text,
		tokenEstimate: c.token_estimate,
	}));

	const sections = buildCorpusSections({
		corpusSourceId: src.id,
		title: src.title,
		format: src.format,
		storageKind: src.storage_kind,
		outline: safeJson(src.outline_json, []),
		sourceMeta: safeJson(src.source_meta_json, {}),
		chunks,
	});
	replaceCorpusSectionsTx(db, corpusSourceId, sections, options);
	return sections;
}

/** Lazy Tier-1 backfill for pre-v10 sources or sources whose sections have not yet been materialized. */
export function ensureCorpusStructureBuilt(corpusSourceId: string): CorpusSection[] {
	return withDb((db) => {
		const existing = db
			.prepare(`SELECT * FROM corpus_sections WHERE corpus_source_id = ? ORDER BY order_index ASC`)
			.all(corpusSourceId) as unknown as SectionRow[];
		if (existing.length > 0) return existing.map(rowToSection);
		return withTransaction(db, () => rebuildCorpusSectionsTx(db, corpusSourceId));
	});
}

export function listAllCorpusSections(corpusSourceId: string): CorpusSection[] {
	return withDb((db) => {
		const rows = db
			.prepare(`SELECT * FROM corpus_sections WHERE corpus_source_id = ? ORDER BY order_index ASC`)
			.all(corpusSourceId) as unknown as SectionRow[];
		return rows.map(rowToSection);
	});
}

export function listCorpusSectionsPaginated(
	corpusSourceId: string,
	options: {
		depth?: number;
		parentSectionId?: string | null;
		dirPrefix?: string;
		offset?: number;
		limit?: number;
	} = {},
): { sections: CorpusSection[]; total: number; hasMore: boolean } {
	const offset = Math.max(0, Math.floor(options.offset ?? 0));
	const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 40), 80));
	const dirPrefix = options.dirPrefix?.trim().replace(/\\/g, "/").replace(/^\/+/, "") || null;

	return withDb((db) => {
		const allRows = db
			.prepare(`SELECT * FROM corpus_sections WHERE corpus_source_id = ? ORDER BY order_index ASC`)
			.all(corpusSourceId) as unknown as SectionRow[];
		let filtered = allRows.map(rowToSection);

		if (options.parentSectionId !== undefined) {
			filtered = filtered.filter((s) => s.parentSectionId === options.parentSectionId);
		} else if (dirPrefix) {
			const normPrefix = dirPrefix.endsWith("/") ? dirPrefix : `${dirPrefix}/`;
			const lowerPrefix = normPrefix.toLowerCase();
			filtered = filtered.filter((s) => {
				const fp = (s.filePath ?? "").replace(/\\/g, "/").toLowerCase();
				return fp === dirPrefix.toLowerCase() || fp.startsWith(lowerPrefix);
			});
		} else if (options.depth !== undefined) {
			filtered = filtered.filter((s) => s.depth === options.depth);
		}

		const total = filtered.length;
		const page = filtered.slice(offset, offset + limit);
		return {
			sections: page,
			total,
			hasMore: offset + page.length < total,
		};
	});
}

export function getCorpusSection(corpusSourceId: string, sectionId: string): CorpusSection | null {
	return withDb((db) => {
		const row = db
			.prepare(`SELECT * FROM corpus_sections WHERE corpus_source_id = ? AND section_id = ?`)
			.get(corpusSourceId, sectionId) as SectionRow | undefined;
		return row ? rowToSection(row) : null;
	});
}

export function updateCorpusSectionCompilationTx(
	db: DatabaseSync,
	corpusSourceId: string,
	sectionId: string,
	summary: string | null,
	notes: CorpusSectionNotes,
): void {
	db.prepare(
		`UPDATE corpus_sections
		 SET summary = ?, notes_json = ?
		 WHERE corpus_source_id = ? AND section_id = ?`,
	).run(summary, JSON.stringify(notes ?? {}), corpusSourceId, sectionId);
}

// ─── 2. Corpus Source Dossiers ───────────────────────────────────────────────

export function getCorpusSourceDossier(corpusSourceId: string): CorpusSourceDossier | null {
	return withDb((db) => {
		const row = db
			.prepare(`SELECT * FROM corpus_source_dossiers WHERE corpus_source_id = ?`)
			.get(corpusSourceId) as DossierRow | undefined;
		return row ? rowToDossier(row) : null;
	});
}

export function upsertCorpusSourceDossier(input: {
	corpusSourceId: string;
	contentFp: string;
	compilerVersion?: number;
	compileStatus: CorpusCompileStatus;
	compileError?: string | null;
	modelId?: string | null;
	pedagogicalVoice?: string;
	overallArc?: string;
	notationConventions?: string;
	windowsTotal?: number;
	windowsDone?: number;
	extractedProblemCount?: number;
	usageJson?: string | null;
	compiledAt?: string | null;
}): CorpusSourceDossier {
	const now = new Date().toISOString();
	return withDb((db) => {
		db.prepare(
			`INSERT INTO corpus_source_dossiers (
				corpus_source_id, content_fp, compiler_version, compile_status, compile_error,
				model_id, pedagogical_voice, overall_arc, notation_conventions,
				windows_total, windows_done, extracted_problem_count, usage_json,
				compiled_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(corpus_source_id) DO UPDATE SET
				content_fp = excluded.content_fp,
				compiler_version = excluded.compiler_version,
				compile_status = excluded.compile_status,
				compile_error = excluded.compile_error,
				model_id = COALESCE(excluded.model_id, corpus_source_dossiers.model_id),
				pedagogical_voice = excluded.pedagogical_voice,
				overall_arc = excluded.overall_arc,
				notation_conventions = excluded.notation_conventions,
				windows_total = excluded.windows_total,
				windows_done = excluded.windows_done,
				extracted_problem_count = excluded.extracted_problem_count,
				usage_json = COALESCE(excluded.usage_json, corpus_source_dossiers.usage_json),
				compiled_at = COALESCE(excluded.compiled_at, corpus_source_dossiers.compiled_at),
				updated_at = excluded.updated_at`,
		).run(
			input.corpusSourceId,
			input.contentFp,
			input.compilerVersion ?? CURRENT_CORPUS_COMPILER_VERSION,
			input.compileStatus,
			input.compileError ?? null,
			input.modelId ?? null,
			input.pedagogicalVoice ?? "",
			input.overallArc ?? "",
			input.notationConventions ?? "",
			input.windowsTotal ?? 0,
			input.windowsDone ?? 0,
			input.extractedProblemCount ?? 0,
			input.usageJson ?? null,
			input.compiledAt ?? null,
			now,
		);
		const row = db
			.prepare(`SELECT * FROM corpus_source_dossiers WHERE corpus_source_id = ?`)
			.get(input.corpusSourceId) as unknown as DossierRow;
		return rowToDossier(row);
	});
}

export function findReusableCompiledDossierByFp(
	contentFp: string,
	excludeSourceId: string,
	compilerVersion = CURRENT_CORPUS_COMPILER_VERSION,
): CorpusSourceDossier | null {
	if (!contentFp) return null;
	return withDb((db) => {
		const row = db
			.prepare(
				`SELECT * FROM corpus_source_dossiers
				 WHERE content_fp = ?
				   AND corpus_source_id != ?
				   AND compiler_version = ?
				   AND compile_status = 'ready'
				 LIMIT 1`,
			)
			.get(contentFp, excludeSourceId, compilerVersion) as DossierRow | undefined;
		return row ? rowToDossier(row) : null;
	});
}

/** Clone an already-compiled dossier + section summaries + extracted problems for identical `content_fp` at $0. */
export function cloneCompiledArtifactsFromSource(fromSourceId: string, toSourceId: string, contentFp: string): boolean {
	return withDb((db) =>
		withTransaction(db, () => {
			const srcDossier = db
				.prepare(`SELECT * FROM corpus_source_dossiers WHERE corpus_source_id = ? AND compile_status = 'ready'`)
				.get(fromSourceId) as DossierRow | undefined;
			if (!srcDossier) return false;
			const now = new Date().toISOString();

			const fromSections = db
				.prepare(`SELECT section_id, summary, notes_json FROM corpus_sections WHERE corpus_source_id = ?`)
				.all(fromSourceId) as Array<{ section_id: string; summary: string | null; notes_json: string }>;
			const updSec = db.prepare(
				`UPDATE corpus_sections SET summary = ?, notes_json = ? WHERE corpus_source_id = ? AND section_id = ?`,
			);
			for (const s of fromSections) {
				updSec.run(s.summary, s.notes_json, toSourceId, s.section_id);
			}

			const fromProbs = db
				.prepare(`SELECT * FROM corpus_extracted_problems WHERE corpus_source_id = ? ORDER BY order_index ASC`)
				.all(fromSourceId) as unknown as ExtractedProblemRow[];
			db.prepare(`DELETE FROM corpus_extracted_problems WHERE corpus_source_id = ?`).run(toSourceId);
			const insProb = db.prepare(
				`INSERT OR REPLACE INTO corpus_extracted_problems (
					id, corpus_source_id, section_id, order_index, kind, label, title, gist,
					full_statement, has_worked_solution, difficulty_hint, file_path,
					page_start, page_end, chunk_start, chunk_end, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
			for (const p of fromProbs) {
				const newId = makeExtractedProblemId({
					corpusSourceId: toSourceId,
					sectionId: p.section_id,
					label: p.label,
					title: p.title,
					chunkStart: p.chunk_start,
				});
				insProb.run(
					newId,
					toSourceId,
					p.section_id,
					p.order_index,
					p.kind,
					p.label,
					p.title,
					p.gist,
					p.full_statement,
					p.has_worked_solution,
					p.difficulty_hint,
					p.file_path,
					p.page_start,
					p.page_end,
					p.chunk_start,
					p.chunk_end,
					now,
				);
			}

			db.prepare(
				`INSERT INTO corpus_source_dossiers (
					corpus_source_id, content_fp, compiler_version, compile_status, compile_error,
					model_id, pedagogical_voice, overall_arc, notation_conventions,
					windows_total, windows_done, extracted_problem_count, usage_json,
					compiled_at, updated_at
				) VALUES (?, ?, ?, 'ready', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(corpus_source_id) DO UPDATE SET
					content_fp = excluded.content_fp,
					compiler_version = excluded.compiler_version,
					compile_status = 'ready',
					compile_error = NULL,
					model_id = excluded.model_id,
					pedagogical_voice = excluded.pedagogical_voice,
					overall_arc = excluded.overall_arc,
					notation_conventions = excluded.notation_conventions,
					windows_total = excluded.windows_total,
					windows_done = excluded.windows_done,
					extracted_problem_count = excluded.extracted_problem_count,
					usage_json = excluded.usage_json,
					compiled_at = excluded.compiled_at,
					updated_at = excluded.updated_at`,
			).run(
				toSourceId,
				contentFp,
				srcDossier.compiler_version,
				srcDossier.model_id,
				srcDossier.pedagogical_voice,
				srcDossier.overall_arc,
				srcDossier.notation_conventions,
				srcDossier.windows_total,
				srcDossier.windows_done,
				fromProbs.length,
				srcDossier.usage_json,
				now,
				now,
			);
			return true;
		}),
	);
}

// ─── 3. Extracted Problems Inventory ─────────────────────────────────────────

export interface UpsertExtractedProblemInput {
	readonly sectionId?: string | null;
	readonly orderIndex: number;
	readonly kind: CurriculumProblemKind;
	readonly label?: string;
	readonly title: string;
	readonly gist: string;
	readonly fullStatement?: string | null;
	readonly hasWorkedSolution?: boolean;
	readonly difficultyHint?: CurriculumProblemDifficulty | null;
	readonly filePath?: string | null;
	readonly pageStart?: number | null;
	readonly pageEnd?: number | null;
	readonly chunkStart?: number | null;
	readonly chunkEnd?: number | null;
}

export function commitCompiledWindowTx(
	db: DatabaseSync,
	params: {
		corpusSourceId: string;
		sectionUpdates: ReadonlyArray<{
			sectionId: string;
			summary: string | null;
			notes: CorpusSectionNotes;
		}>;
		problems: readonly UpsertExtractedProblemInput[];
		windowSectionIds: readonly string[];
	},
): { insertedProblems: number; totalProblems: number } {
	const now = new Date().toISOString();
	for (const su of params.sectionUpdates) {
		updateCorpusSectionCompilationTx(db, params.corpusSourceId, su.sectionId, su.summary, su.notes);
	}

	if (params.windowSectionIds.length > 0) {
		const delBySec = db.prepare(
			`DELETE FROM corpus_extracted_problems WHERE corpus_source_id = ? AND section_id = ?`,
		);
		for (const secId of params.windowSectionIds) {
			delBySec.run(params.corpusSourceId, secId);
		}
	}

	const ins = db.prepare(
		`INSERT OR REPLACE INTO corpus_extracted_problems (
			id, corpus_source_id, section_id, order_index, kind, label, title, gist,
			full_statement, has_worked_solution, difficulty_hint, file_path,
			page_start, page_end, chunk_start, chunk_end, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);

	for (const p of params.problems) {
		const id = makeExtractedProblemId({
			corpusSourceId: params.corpusSourceId,
			sectionId: p.sectionId ?? null,
			label: p.label ?? "",
			title: p.title,
			chunkStart: p.chunkStart ?? null,
		});
		ins.run(
			id,
			params.corpusSourceId,
			p.sectionId ?? null,
			p.orderIndex,
			p.kind,
			(p.label ?? "").trim(),
			p.title.trim(),
			p.gist.trim(),
			p.fullStatement ? p.fullStatement.trim().slice(0, 1_800) : null,
			p.hasWorkedSolution ? 1 : 0,
			p.difficultyHint ?? null,
			p.filePath ?? null,
			p.pageStart ?? null,
			p.pageEnd ?? null,
			p.chunkStart ?? null,
			p.chunkEnd ?? null,
			now,
		);
	}

	// Refresh `corpus_sections.detected_problem_count` from actual extracted problem rows (`N11`).
	const touchedSectionIds = new Set<string>(params.windowSectionIds);
	for (const p of params.problems) {
		if (p.sectionId) touchedSectionIds.add(p.sectionId);
	}
	if (touchedSectionIds.size > 0) {
		const refreshSecCount = db.prepare(
			`UPDATE corpus_sections
			 SET detected_problem_count = (
				SELECT COUNT(*) FROM corpus_extracted_problems p
				WHERE p.corpus_source_id = corpus_sections.corpus_source_id
				  AND p.section_id = corpus_sections.section_id
			 )
			 WHERE corpus_source_id = ? AND section_id = ?`,
		);
		for (const secId of touchedSectionIds) {
			refreshSecCount.run(params.corpusSourceId, secId);
		}
	}

	const countRow = db
		.prepare(`SELECT COUNT(*) AS n FROM corpus_extracted_problems WHERE corpus_source_id = ?`)
		.get(params.corpusSourceId) as { n?: number } | undefined;
	const totalProblems = Number(countRow?.n ?? 0);

	db.prepare(
		`UPDATE corpus_source_dossiers
		 SET windows_done = windows_done + 1,
		     extracted_problem_count = ?,
		     updated_at = ?
		 WHERE corpus_source_id = ?`,
	).run(totalProblems, now, params.corpusSourceId);

	return { insertedProblems: params.problems.length, totalProblems };
}

export function listExtractedProblems(
	corpusSourceId: string,
	options: {
		sectionId?: string;
		query?: string;
		offset?: number;
		limit?: number;
	} = {},
): { problems: CorpusExtractedProblem[]; total: number; hasMore: boolean } {
	const offset = Math.max(0, Math.floor(options.offset ?? 0));
	const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 20), 40));
	const sec = options.sectionId?.trim() || null;
	const q = options.query?.trim().toLowerCase() || null;

	return withDb((db) => {
		const rows = sec
			? (db
					.prepare(
						`SELECT * FROM corpus_extracted_problems
						 WHERE corpus_source_id = ? AND (section_id = ? OR section_id LIKE ?)
						 ORDER BY order_index ASC, id ASC`,
					)
					.all(corpusSourceId, sec, `${sec}.%`) as unknown as ExtractedProblemRow[])
			: (db
					.prepare(
						`SELECT * FROM corpus_extracted_problems
						 WHERE corpus_source_id = ?
						 ORDER BY order_index ASC, id ASC`,
					)
					.all(corpusSourceId) as unknown as ExtractedProblemRow[]);

		let mapped = rows.map(rowToExtractedProblem);
		if (q) {
			const terms = q.split(/\s+/).filter(Boolean);
			mapped = mapped.filter((p) => {
				const hay = `${p.label} ${p.title} ${p.gist} ${p.filePath ?? ""}`.toLowerCase();
				return terms.every((t) => hay.includes(t));
			});
		}

		const total = mapped.length;
		const page = mapped.slice(offset, offset + limit);
		return {
			problems: page,
			total,
			hasMore: offset + page.length < total,
		};
	});
}

export function getExtractedProblemById(problemId: string): CorpusExtractedProblem | null {
	return withDb((db) => {
		const row = db
			.prepare(`SELECT * FROM corpus_extracted_problems WHERE id = ?`)
			.get(problemId) as ExtractedProblemRow | undefined;
		return row ? rowToExtractedProblem(row) : null;
	});
}

export function getExtractedProblemsByIds(problemIds: readonly string[]): Map<string, CorpusExtractedProblem> {
	const clean = [...new Set(problemIds.filter(Boolean))];
	const out = new Map<string, CorpusExtractedProblem>();
	if (clean.length === 0) return out;
	return withDb((db) => {
		const placeholders = clean.map(() => "?").join(", ");
		const rows = db
			.prepare(`SELECT * FROM corpus_extracted_problems WHERE id IN (${placeholders})`)
			.all(...clean) as unknown as ExtractedProblemRow[];
		for (const r of rows) out.set(r.id, rowToExtractedProblem(r));
		return out;
	});
}

export function countExtractedProblems(corpusSourceId: string): number {
	return withDb((db) => {
		const row = db
			.prepare(`SELECT COUNT(*) AS n FROM corpus_extracted_problems WHERE corpus_source_id = ?`)
			.get(corpusSourceId) as { n?: number } | undefined;
		return Number(row?.n ?? 0);
	});
}

// ─── 4. Persistent Visual-PDF Transcription Cache ────────────────────────────

export function getVisionPages(
	corpusSourceId: string,
	filePath = "",
	pageNumbers?: readonly number[],
): CorpusVisionPage[] {
	const normPath = filePath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
	return withDb((db) => {
		if (pageNumbers && pageNumbers.length > 0) {
			const clean = [...new Set(pageNumbers.filter((n) => Number.isInteger(n) && n >= 1))];
			if (clean.length === 0) return [];
			const placeholders = clean.map(() => "?").join(", ");
			const rows = db
				.prepare(
					`SELECT * FROM corpus_vision_pages
					 WHERE corpus_source_id = ? AND file_path = ? AND page_number IN (${placeholders})
					 ORDER BY page_number ASC`,
				)
				.all(corpusSourceId, normPath, ...clean) as unknown as VisionPageRow[];
			return rows.map(rowToVisionPage);
		}
		const rows = db
			.prepare(
				`SELECT * FROM corpus_vision_pages
				 WHERE corpus_source_id = ? AND file_path = ?
				 ORDER BY page_number ASC`,
			)
			.all(corpusSourceId, normPath) as unknown as VisionPageRow[];
		return rows.map(rowToVisionPage);
	});
}

export function getVisionPageMap(
	corpusSourceId: string,
	filePath = "",
	pageNumbers?: readonly number[],
): Map<number, CorpusVisionPage> {
	const map = new Map<number, CorpusVisionPage>();
	for (const p of getVisionPages(corpusSourceId, filePath, pageNumbers)) {
		map.set(p.pageNumber, p);
	}
	return map;
}

export function countTranscribedVisionPages(corpusSourceId: string, filePath?: string): number {
	return withDb((db) => {
		if (filePath !== undefined) {
			const normPath = filePath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
			const row = db
				.prepare(`SELECT COUNT(*) AS n FROM corpus_vision_pages WHERE corpus_source_id = ? AND file_path = ?`)
				.get(corpusSourceId, normPath) as { n?: number } | undefined;
			return Number(row?.n ?? 0);
		}
		const row = db
			.prepare(`SELECT COUNT(*) AS n FROM corpus_vision_pages WHERE corpus_source_id = ?`)
			.get(corpusSourceId) as { n?: number } | undefined;
		return Number(row?.n ?? 0);
	});
}

export function upsertVisionPagesTx(
	db: DatabaseSync,
	pages: ReadonlyArray<{
		corpusSourceId: string;
		filePath?: string;
		pageNumber: number;
		pageRenderSha256: string;
		visionModelId: string;
		markdownText: string;
		hasDiagrams?: boolean;
	}>,
): void {
	if (pages.length === 0) return;
	const now = new Date().toISOString();
	const stmt = db.prepare(
		`INSERT INTO corpus_vision_pages (
			corpus_source_id, file_path, page_number, page_render_sha256,
			vision_model_id, markdown_text, has_diagrams, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(corpus_source_id, file_path, page_number) DO UPDATE SET
			page_render_sha256 = excluded.page_render_sha256,
			vision_model_id = excluded.vision_model_id,
			markdown_text = excluded.markdown_text,
			has_diagrams = excluded.has_diagrams,
			updated_at = excluded.updated_at`,
	);
	for (const p of pages) {
		const normPath = (p.filePath ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
		stmt.run(
			p.corpusSourceId,
			normPath,
			p.pageNumber,
			p.pageRenderSha256,
			p.visionModelId,
			p.markdownText,
			p.hasDiagrams ? 1 : 0,
			now,
			now,
		);
	}
}
