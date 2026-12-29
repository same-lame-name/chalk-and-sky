/**
 * Pure formatting, line-slicing, and fallback line-search helpers for `read_material`.
 *
 * Extracted from `src/agent/tools/curriculum-material.ts` to keep every agent
 * tool module well under the 1,000-LOC hygiene ceiling.
 */
import type {
	CorpusExtractedProblem,
	CorpusSection,
} from "../../core/contracts/curriculum.ts";
import type {
	CurriculumMaterialChunkRecord,
	CurriculumMaterialRecord,
} from "./curriculum-material.ts";

export const READ_MATERIAL_MAX_LINES = 250;
export const READ_MATERIAL_MAX_CHARS = 20_000;
export const READ_MATERIAL_MAX_SPAN = 16;
export const READ_MATERIAL_MAX_SEARCH_HITS = 8;
export const READ_MATERIAL_SNIPPET_CHARS = 240;
export const READ_MATERIAL_MAX_INSPECT_PAGES = 2;

export function formatCitationTag(
	sourceId: string,
	pageStart: number | null,
	pageEnd: number | null,
	chunkIndex: number,
): string {
	if (pageStart !== null) {
		const pagePart = pageEnd !== null && pageEnd !== pageStart ? `p${pageStart}-${pageEnd}` : `p${pageStart}`;
		return `[source:${sourceId}#${pagePart}]`;
	}
	return `[source:${sourceId}#c${chunkIndex}]`;
}

export function sliceExtractedMarkdown(
	markdown: string,
	offset: number | undefined,
	limit: number | undefined,
): {
	text: string;
	startLine: number;
	endLine: number;
	totalLines: number;
	hasMore: boolean;
} {
	const allLines = markdown.split(/\r?\n/);
	const totalLines = allLines.length;
	const startIdx = Math.max(0, (offset ?? 1) - 1);
	if (startIdx >= totalLines) {
		return {
			text: `[Offset ${offset} is beyond end of material (${totalLines} lines total).]`,
			startLine: totalLines,
			endLine: totalLines,
			totalLines,
			hasMore: false,
		};
	}
	const maxLines = Math.max(1, Math.min(limit ?? 120, READ_MATERIAL_MAX_LINES));
	const chosen: string[] = [];
	let chars = 0;
	for (let i = startIdx; i < totalLines && chosen.length < maxLines; i++) {
		const line = allLines[i]!;
		const addition = line.length + (chosen.length > 0 ? 1 : 0);
		if (chosen.length > 0 && chars + addition > READ_MATERIAL_MAX_CHARS) break;
		if (chosen.length === 0 && line.length > READ_MATERIAL_MAX_CHARS) {
			chosen.push(`${line.slice(0, READ_MATERIAL_MAX_CHARS - 1)}…`);
			chars = READ_MATERIAL_MAX_CHARS;
			break;
		}
		chosen.push(line);
		chars += addition;
	}
	const endIdx = startIdx + chosen.length;
	const hasMore = endIdx < totalLines;
	const body = chosen.join("\n");
	const footer = hasMore
		? `\n\n[Showing lines ${startIdx + 1}-${endIdx} of ${totalLines}. Use offset=${endIdx + 1} to continue.]`
		: `\n\n[Showing lines ${startIdx + 1}-${endIdx} of ${totalLines} (end of material).]`;
	return {
		text: `${body}${footer}`,
		startLine: startIdx + 1,
		endLine: endIdx,
		totalLines,
		hasMore,
	};
}

export function searchMaterialLines(
	materials: readonly CurriculumMaterialRecord[],
	rawQuery: string,
): Array<{
	sourceId: string;
	title: string;
	lineNumber: number;
	snippet: string;
}> {
	const needle = rawQuery.trim().toLowerCase();
	const tokens = needle.split(/\s+/).filter((t) => t.length >= 2);
	const hits: Array<{
		sourceId: string;
		title: string;
		lineNumber: number;
		snippet: string;
		score: number;
	}> = [];

	for (const mat of materials) {
		if (!mat.extractedMarkdown) continue;
		const lines = mat.extractedMarkdown.split(/\r?\n/);
		let hitsForMaterial = 0;
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]!;
			const lower = line.toLowerCase();
			let score = 0;
			if (lower.includes(needle)) {
				score = 10;
			} else if (tokens.length > 1) {
				let matched = 0;
				for (const tok of tokens) {
					if (lower.includes(tok)) matched++;
				}
				if (matched === tokens.length) score = 5;
				else if (matched >= Math.ceil(tokens.length * 0.6)) score = 2;
			}
			if (score === 0) continue;

			const context = [lines[i - 1], line, lines[i + 1]]
				.filter((s): s is string => Boolean(s && s.trim()))
				.join(" ")
				.replace(/\s+/g, " ")
				.trim();
			const snippet =
				context.length > READ_MATERIAL_SNIPPET_CHARS
					? `${context.slice(0, READ_MATERIAL_SNIPPET_CHARS - 1)}…`
					: context;

			hits.push({
				sourceId: mat.sourceId,
				title: mat.title,
				lineNumber: i + 1,
				snippet,
				score,
			});
			hitsForMaterial++;
			i += 2;
			if (hitsForMaterial >= READ_MATERIAL_MAX_SEARCH_HITS) break;
		}
	}

	return hits
		.sort((a, b) => b.score - a.score || a.lineNumber - b.lineNumber)
		.slice(0, READ_MATERIAL_MAX_SEARCH_HITS)
		.map(({ sourceId, title, lineNumber, snippet }) => ({ sourceId, title, lineNumber, snippet }));
}

export function formatChunkReadResult(
	mat: CurriculumMaterialRecord,
	chunks: readonly CurriculumMaterialChunkRecord[],
	totalChunks: number,
): string {
	const parts: string[] = [];
	let chars = 0;
	let lastIdx = chunks[0]?.chunkIndex ?? 0;
	for (const ch of chunks) {
		const cite = formatCitationTag(mat.sourceId, ch.pageStart, ch.pageEnd, ch.chunkIndex);
		const sec = ch.sectionPath.length > 0 ? ` ${ch.sectionPath.join(" > ")}` : "";
		const header = `${cite}${sec} (chunk ${ch.chunkIndex}/${Math.max(0, totalChunks - 1)}, lines ${ch.lineStart}-${ch.lineEnd})`;
		const block = `${header}\n${ch.text}`;
		if (parts.length > 0 && chars + block.length + 2 > READ_MATERIAL_MAX_CHARS) break;
		parts.push(block);
		chars += block.length + 2;
		lastIdx = ch.chunkIndex;
	}
	const hasMore = lastIdx + 1 < totalChunks;
	const footer = hasMore
		? `\n\n[Showing chunks through #${lastIdx} of ${totalChunks}. Use chunkIndex=${lastIdx + 1} to continue.]`
		: `\n\n[End of material (${totalChunks} indexed chunks total).]`;
	return `${parts.join("\n\n")}${footer}`;
}

export function formatSectionLocation(sec: CorpusSection): string {
	const bits: string[] = [];
	if (sec.filePath) bits.push(sec.filePath);
	if (sec.pageStart !== null) {
		bits.push(
			sec.pageEnd !== null && sec.pageEnd !== sec.pageStart
				? `pp. ${sec.pageStart}-${sec.pageEnd}`
				: `p. ${sec.pageStart}`,
		);
	}
	if (sec.chunkEnd >= sec.chunkStart && sec.tokenEstimate > 0) {
		bits.push(`chunks ${sec.chunkStart}-${sec.chunkEnd}`);
	}
	if (sec.detectedProblemCount > 0) {
		bits.push(`${sec.detectedProblemCount} detected problem${sec.detectedProblemCount === 1 ? "" : "s"}`);
	}
	return bits.join(", ");
}

export function formatProblemLocation(p: CorpusExtractedProblem): string {
	const bits: string[] = [];
	if (p.sectionId) bits.push(`sec:${p.sectionId}`);
	if (p.filePath) bits.push(p.filePath);
	if (p.pageStart !== null) {
		bits.push(
			p.pageEnd !== null && p.pageEnd !== p.pageStart
				? `pp. ${p.pageStart}-${p.pageEnd}`
				: `p. ${p.pageStart}`,
		);
	}
	if (p.chunkStart !== null) {
		bits.push(
			p.chunkEnd !== null && p.chunkEnd !== p.chunkStart
				? `chunks ${p.chunkStart}-${p.chunkEnd}`
				: `chunk ${p.chunkStart}`,
		);
	}
	return bits.join(", ");
}
