/**
 * Durable Corpus Indexing of Clean Research & PDF Subagent Briefs (WS-6 Pillar 3 — `P-29`).
 *
 * Persists substantive `research` and `pdf` briefs (>= 200 chars, non-failure) as
 * content-addressed Markdown `corpus_sources` linked strictly via `chat_sources`
 * (NEVER `curriculum_sources` so `CurriculumMaterialsPopover` stays 100% user-attached).
 * Automatically searchable via `read_material` & `Ctrl+K`, and garbage-collected on
 * chat deletion via WS-1's `purgeChatRecordTx()`.
 */
import { createHash } from "node:crypto";
import {
	isSubagentFailure,
	type JobRecord,
	type JobResult,
	type PdfResult,
	type ResearchResult,
} from "../core/contracts.ts";
import { indexCorpusSourceChunks, linkChatSource } from "../store/corpus-chunks.ts";
import { storeBlobBytes } from "../store/sqlite/blobs.ts";
import { withDb } from "../store/sqlite/db.ts";
import { embeddingService } from "./embeddings.ts";
import { stores } from "./stores.ts";

const MIN_BRIEF_CHARS = 200;

function compactTitle(raw: string, maxLen = 88): string {
	const cleaned = raw.replace(/\s+/g, " ").trim();
	if (cleaned.length <= maxLen) return cleaned;
	return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatBriefDocument(job: JobRecord, result: JobResult): { title: string; markdown: string; originJobKind: "research" | "pdf" } | null {
	if (job.kind === "research") {
		if (isSubagentFailure("research", result)) return null;
		const r = result as ResearchResult;
		const brief = typeof r.brief === "string" ? r.brief.trim() : "";
		if (brief.length < MIN_BRIEF_CHARS) return null;
		const input = job.input as { question?: unknown } | undefined;
		const question = typeof input?.question === "string" && input.question.trim() ? input.question.trim() : "Research Brief";
		const sourcesBlock =
			Array.isArray(r.sources) && r.sources.length > 0
				? `\n\n## Sources\n${r.sources.map((s) => `- [${s.title}](${s.url})`).join("\n")}`
				: "";
		const markdown = `# Research Brief: ${question}\n\n${brief}${sourcesBlock}`.trim();
		return {
			title: compactTitle(`Research Brief: ${question}`),
			markdown,
			originJobKind: "research",
		};
	}

	if (job.kind === "pdf") {
		if (isSubagentFailure("pdf", result)) return null;
		const r = result as PdfResult;
		const brief = typeof r.brief === "string" ? r.brief.trim() : "";
		if (brief.length < MIN_BRIEF_CHARS) return null;
		const docPath = typeof r.path === "string" && r.path.trim() ? r.path.trim() : "Document";
		const question = typeof r.question === "string" && r.question.trim() ? r.question.trim() : "Summary";
		const markdown = `# PDF Brief: ${docPath} — ${question}\n\n${brief}`.trim();
		return {
			title: compactTitle(`PDF Brief: ${docPath}`),
			markdown,
			originJobKind: "pdf",
		};
	}

	return null;
}

/**
 * Index a clean Research or PDF subagent brief into `corpus_sources` + `corpus_chunks_fts`
 * and link it to `job.chatId` via `chat_sources`. Returns the corpus source ID when
 * indexed/linked, or `null` when skipped (failure, short brief, or non-brief job).
 */
export function persistJobBriefToChatCorpus(job: JobRecord, result: JobResult): string | null {
	const formatted = formatBriefDocument(job, result);
	if (!formatted) return null;

	const contentFp = createHash("sha256").update(formatted.markdown, "utf8").digest("hex");
	let source = stores.curriculumStore.findCorpusSourceByFingerprint(contentFp);
	let created = false;
	if (!source) {
		const bytes = Buffer.from(formatted.markdown, "utf8");
		const blobId = withDb((db, dataDir) => storeBlobBytes(db, dataDir, bytes, "text/markdown"));
		source = stores.curriculumStore.createCorpusSource({
			title: formatted.title,
			format: "markdown",
			storageKind: "blob",
			blobId,
			fileSizeBytes: bytes.byteLength,
			contentFp,
			extractedMarkdown: formatted.markdown,
			sourceMeta: {
				originJobId: job.id,
				originJobKind: formatted.originJobKind,
			},
		});
		created = true;
	}

	if (created) {
		indexCorpusSourceChunks(source.id, source.title, formatted.markdown);
		embeddingService.enqueueCorpusChunkEmbeddings(source.id);
	}
	linkChatSource(job.chatId, source.id);
	return source.id;
}
