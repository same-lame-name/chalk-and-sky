/**
 * Two-stage content-type-aware document chunker.
 *
 * Pure, browser-safe module used by Sky notes extraction, search/embedding
 * indexing, and Curriculum corpus compilation:
 *   - Stage 1: structure-preserving split on Markdown `#`/`##`/`###` headings
 *     tracking `sectionPath` and PDF page markers (both Chalk & Sky's native
 *     `--- Page N ---` and `<!-- page:N -->`) while never splitting inside
 *     fenced code blocks or `$$...$$` display math.
 *   - Stage 2: recursive token-budget split deducting contextual header tokens
 *     BEFORE splitting (so prepended headers never overflow embedding caps),
 *     with overlap and `MIN_CHUNK_SIZE = 5` filtering.
 */
import { estimateTokens } from "./context-budget.ts";

export const MIN_CHUNK_SIZE = 5;

export type DetectedContentType = "markdown" | "html" | "plain";

export interface DocumentChunk {
	readonly index: number;
	readonly text: string;
	readonly contextualText: string;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly tokenEstimate: number;
}

export interface ChunkDocumentOptions {
	readonly sourceTitle?: string;
	readonly fileName?: string;
	readonly contentType?: DetectedContentType;
	readonly maxTokens?: number;
	readonly overlapRatio?: number;
	readonly minChunkTokens?: number;
}

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/;
const HEADING_RE = /^(#{1,3})\s+(.+?)\s*#*$/;
const NATIVE_PAGE_RE = /^---\s*Page\s+(\d+)\s*---\s*$/i;
const COMMENT_PAGE_RE = /^<!--\s*page\s*:\s*(\d+)\s*-->$/i;
const HTML_TAG_RE = /<(?:!doctype\s+html|html|head|body|article|section|div|span|p|h[1-6]|table|ul|ol|li)\b/gi;
const MD_SIGNAL_RE = /(?:^#{1,6}\s+.+$|^[-*+]\s+.+$|^\d+\.\s+.+$|\[.+?\]\(.+?\))/gm;

const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx", "rst", "org", "adoc", "tex", "pdf"]);
const HTML_EXTS = new Set(["html", "htm", "xhtml"]);

function stripFencedCodeBlocks(sample: string): string {
	const lines = sample.split("\n");
	const kept: string[] = [];
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	for (const line of lines) {
		const m = FENCE_RE.exec(line);
		if (m) {
			const marker = m[1]!;
			const ch = marker[0] as "`" | "~";
			if (fenceChar === null) {
				fenceChar = ch;
				fenceLen = marker.length;
				continue;
			}
			if (fenceChar === ch && marker.length >= fenceLen && line.trim() === marker) {
				fenceChar = null;
				fenceLen = 0;
				continue;
			}
		}
		if (fenceChar === null) kept.push(line);
	}
	return kept.join("\n");
}

/** Detect content type from extension first, then 5,000-char fence-stripped heuristic (confidence >= 0.8). */
export function detectContentType(text: string, fileName?: string): DetectedContentType {
	if (fileName) {
		const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
		if (MARKDOWN_EXTS.has(ext)) return "markdown";
		if (HTML_EXTS.has(ext)) return "html";
	}
	const sample = stripFencedCodeBlocks(text.slice(0, 5000));
	const htmlHits = (sample.match(HTML_TAG_RE) ?? []).length;
	const mdHits = (sample.match(MD_SIGNAL_RE) ?? []).length;
	if (htmlHits >= 4 && htmlHits >= mdHits * 4) {
		const confidence = htmlHits / Math.max(1, htmlHits + mdHits);
		if (confidence >= 0.8) return "html";
	}
	if (mdHits >= 2) {
		const confidence = mdHits / Math.max(1, mdHits + htmlHits);
		if (confidence >= 0.8) return "markdown";
	}
	return "plain";
}

interface RawSection {
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly text: string;
}

function parsePageMarker(trimmedLine: string): number | null {
	const nativeMatch = NATIVE_PAGE_RE.exec(trimmedLine);
	if (nativeMatch) return Number(nativeMatch[1]);
	const commentMatch = COMMENT_PAGE_RE.exec(trimmedLine);
	if (commentMatch) return Number(commentMatch[1]);
	return null;
}

/** Stage 1: structure-preserving heading split with fence/math & PDF page tracking. */
function splitIntoSections(text: string, treatAsMarkdown: boolean): RawSection[] {
	const lines = text.split("\n");
	const sections: RawSection[] = [];
	const pathStack: Array<{ level: number; title: string }> = [];

	let currentLines: string[] = [];
	let currentPath: string[] = [];
	let activePage: number | null = null;
	let sectionPageStart: number | null = null;
	let sectionPageEnd: number | null = null;

	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	let inDisplayMath = false;

	const hasBodyContent = (linesList: readonly string[]): boolean =>
		linesList.some((l) => {
			const t = l.trim();
			return t.length > 0 && !HEADING_RE.test(t);
		});

	const flush = () => {
		const body = currentLines.join("\n").trim();
		if (body && hasBodyContent(currentLines)) {
			sections.push({
				sectionPath: [...currentPath],
				pageStart: sectionPageStart,
				pageEnd: sectionPageEnd,
				text: body,
			});
		}
		currentLines = [];
		sectionPageStart = activePage;
		sectionPageEnd = activePage;
	};

	for (const line of lines) {
		const trimmed = line.trim();

		// Update fence / math state
		if (!inDisplayMath) {
			const fm = FENCE_RE.exec(line);
			if (fm) {
				const marker = fm[1]!;
				const ch = marker[0] as "`" | "~";
				if (fenceChar === null) {
					fenceChar = ch;
					fenceLen = marker.length;
				} else if (fenceChar === ch && marker.length >= fenceLen && trimmed === marker) {
					fenceChar = null;
					fenceLen = 0;
				}
				currentLines.push(line);
				continue;
			}
		}

		if (fenceChar === null) {
			let idx = 0;
			let mathToggles = 0;
			while (idx < line.length) {
				const pos = line.indexOf("$$", idx);
				if (pos < 0) break;
				if (pos > 0 && line[pos - 1] === "\\") {
					idx = pos + 2;
					continue;
				}
				mathToggles++;
				idx = pos + 2;
			}
			if (mathToggles % 2 === 1) {
				inDisplayMath = !inDisplayMath;
				currentLines.push(line);
				continue;
			}
		}

		if (fenceChar !== null || inDisplayMath) {
			currentLines.push(line);
			continue;
		}

		// Track PDF page markers outside fences/math.
		// Never advance sectionPageEnd before content actually appears on the new page,
		// and flush long heading-less page runs so chunks keep tight page bounds.
		const pageNum = parsePageMarker(trimmed);
		if (pageNum !== null) {
			if (currentLines.length > 0 && hasBodyContent(currentLines)) {
				const approxChars = currentLines.reduce((sum, l) => sum + l.length + 1, 0);
				if (approxChars >= 600) {
					flush();
				}
			}
			activePage = pageNum;
			if (currentLines.length === 0) {
				sectionPageStart = pageNum;
				sectionPageEnd = pageNum;
			}
			continue;
		}

		// Split on H1-H3 headings outside fences/math (stripHeaders: false)
		if (treatAsMarkdown) {
			const hm = HEADING_RE.exec(trimmed);
			if (hm) {
				flush();
				const level = hm[1]!.length;
				const title = hm[2]!.trim();
				while (pathStack.length > 0 && pathStack[pathStack.length - 1]!.level >= level) {
					pathStack.pop();
				}
				pathStack.push({ level, title });
				currentPath = pathStack.map((p) => p.title);
				sectionPageStart = activePage;
				sectionPageEnd = activePage;
				currentLines.push(line);
				continue;
			}
		}

		if (activePage !== null) {
			if (sectionPageStart === null) sectionPageStart = activePage;
			sectionPageEnd = activePage;
		}
		currentLines.push(line);
	}

	flush();
	return sections;
}

/**
 * Partition text into atomic units where fenced code blocks and `$$...$$`
 * display-math blocks are kept intact (never split mid-block), while ordinary
 * prose paragraphs remain splittable.
 */
function splitAtomicBlocks(text: string): Array<{ text: string; atomic: boolean }> {
	const lines = text.split("\n");
	const blocks: Array<{ text: string; atomic: boolean }> = [];
	let buf: string[] = [];
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	let inMath = false;

	const flushBuf = (atomic: boolean) => {
		const joined = buf.join("\n");
		if (joined.trim()) blocks.push({ text: joined, atomic });
		buf = [];
	};

	for (const line of lines) {
		const trimmed = line.trim();
		if (!inMath) {
			const fm = FENCE_RE.exec(line);
			if (fm) {
				const marker = fm[1]!;
				const ch = marker[0] as "`" | "~";
				if (fenceChar === null) {
					flushBuf(false);
					fenceChar = ch;
					fenceLen = marker.length;
					buf.push(line);
					continue;
				}
				if (fenceChar === ch && marker.length >= fenceLen && trimmed === marker) {
					buf.push(line);
					flushBuf(true);
					fenceChar = null;
					fenceLen = 0;
					continue;
				}
			}
		}

		if (fenceChar === null) {
			const isSingleLineDisplay = trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4;
			if (!inMath && isSingleLineDisplay) {
				flushBuf(false);
				blocks.push({ text: line, atomic: true });
				continue;
			}
			let toggles = 0;
			let idx = 0;
			while (idx < line.length) {
				const pos = line.indexOf("$$", idx);
				if (pos < 0) break;
				if (pos > 0 && line[pos - 1] === "\\") {
					idx = pos + 2;
					continue;
				}
				toggles++;
				idx = pos + 2;
			}
			if (toggles % 2 === 1) {
				if (!inMath) {
					flushBuf(false);
					inMath = true;
					buf.push(line);
				} else {
					buf.push(line);
					flushBuf(true);
					inMath = false;
				}
				continue;
			}
		}

		buf.push(line);
	}
	flushBuf(fenceChar !== null || inMath);
	return blocks;
}

const RECURSIVE_SEPARATORS = ["\n\n", "\n", ". ", ", ", " ", ""] as const;

function recursiveSplitProse(text: string, maxTokens: number, sepIndex = 0, maxSepIndex = RECURSIVE_SEPARATORS.length - 1): string[] {
	const trimmed = text.trim();
	if (!trimmed) return [];
	if (estimateTokens(trimmed) <= maxTokens) return [trimmed];
	if (sepIndex > maxSepIndex) return [trimmed];
	if (sepIndex >= RECURSIVE_SEPARATORS.length - 1) {
		// Character-level fallback (surrogate-safe)
		const approxChars = Math.max(16, Math.floor(maxTokens * 3));
		const pieces: string[] = [];
		let start = 0;
		while (start < trimmed.length) {
			let end = Math.min(trimmed.length, start + approxChars);
			if (end < trimmed.length) {
				const prev = trimmed.charCodeAt(end - 1);
				if (prev >= 0xd800 && prev <= 0xdbff) end--;
			}
			if (end <= start) end = Math.min(trimmed.length, start + 2);
			pieces.push(trimmed.slice(start, end));
			start = end;
		}
		return pieces;
	}

	const sep = RECURSIVE_SEPARATORS[sepIndex]!;
	const rawParts = trimmed.split(sep);
	if (rawParts.length <= 1) {
		return recursiveSplitProse(trimmed, maxTokens, sepIndex + 1, maxSepIndex);
	}

	const keepTrailing = sep === ". " || sep === ", ";
	const trailingChar = keepTrailing ? sep.trimEnd() : "";
	const joiner = keepTrailing ? " " : sep;
	const pieces: string[] = [];
	let current = "";
	for (let i = 0; i < rawParts.length; i++) {
		const isLast = i === rawParts.length - 1;
		const part = rawParts[i]!;
		const piece = keepTrailing && !isLast ? `${part}${trailingChar}` : part;
		const candidate = current ? `${current}${joiner}${piece}` : piece;
		if (estimateTokens(candidate) <= maxTokens) {
			current = candidate;
		} else {
			if (current.trim()) pieces.push(current.trim());
			if (estimateTokens(piece) > maxTokens && sepIndex < maxSepIndex) {
				pieces.push(...recursiveSplitProse(piece, maxTokens, sepIndex + 1, maxSepIndex));
				current = "";
			} else {
				current = piece;
			}
		}
	}
	if (current.trim()) pieces.push(current.trim());
	return pieces;
}

function splitSectionToBudget(text: string, maxTokens: number, overlapRatio: number): string[] {
	if (estimateTokens(text) <= maxTokens) return [text.trim()];
	const atomicBlocks = splitAtomicBlocks(text);
	const maxSepIndex = maxTokens < 32 ? 1 : RECURSIVE_SEPARATORS.length - 1;
	const units: string[] = [];
	for (const block of atomicBlocks) {
		if (block.atomic || estimateTokens(block.text) <= maxTokens) {
			units.push(block.text.trim());
		} else {
			units.push(...recursiveSplitProse(block.text, maxTokens, 0, maxSepIndex));
		}
	}

	const packed: string[] = [];
	let current = "";
	for (const unit of units) {
		if (!unit) continue;
		const candidate = current ? `${current}\n\n${unit}` : unit;
		if (current && estimateTokens(candidate) > maxTokens) {
			packed.push(current);
			// Compute bounded overlap tail from previous chunk (never exceeding 35% of budget)
			const overlapBudget = Math.min(Math.floor(maxTokens * overlapRatio), Math.floor(maxTokens * 0.35));
			let tail = "";
			if (overlapBudget >= 8 && !current.includes("```") && !current.includes("$$")) {
				const words = current.split(/\s+/);
				for (let i = words.length - 1; i >= 0; i--) {
					const nextTail = tail ? `${words[i]!} ${tail}` : words[i]!;
					if (estimateTokens(nextTail) > overlapBudget) break;
					tail = nextTail;
				}
			}
			const withOverlap = tail && estimateTokens(`${tail}\n\n${unit}`) <= maxTokens ? `${tail}\n\n${unit}` : unit;
			current = withOverlap;
		} else {
			current = candidate;
		}
	}
	if (current.trim()) packed.push(current.trim());
	return packed;
}

function formatContextHeader(
	sourceTitle: string | undefined,
	sectionPath: readonly string[],
	pageStart: number | null,
	pageEnd: number | null,
): string {
	const parts: string[] = [];
	if (sourceTitle?.trim()) parts.push(sourceTitle.trim());
	if (sectionPath.length > 0) parts.push(...sectionPath);
	const pageRange =
		pageStart !== null
			? pageEnd !== null && pageEnd !== pageStart
				? `p. ${pageStart}–${pageEnd}`
				: `p. ${pageStart}`
			: null;
	if (parts.length === 0 && !pageRange) return "";
	const head = parts.join(" > ");
	const label = head && pageRange ? `${head} · ${pageRange}` : head || pageRange!;
	return `[${label}]\n`;
}

/**
 * Chunk a document into structure-preserving, header-contextualized chunks
 * respecting `maxTokens` (after deducting header token overhead) and
 * `MIN_CHUNK_SIZE = 5` tokens.
 */
export function chunkDocument(text: string, options: ChunkDocumentOptions = {}): DocumentChunk[] {
	const normalized = text.replace(/\r\n/g, "\n").trim();
	if (!normalized) return [];

	const maxTokens = Math.max(1, Math.floor(options.maxTokens ?? 400));
	const overlapRatio = Math.min(0.35, Math.max(0, options.overlapRatio ?? 0.15));
	const minChunkTokens = Math.max(1, options.minChunkTokens ?? (maxTokens < 32 ? 1 : MIN_CHUNK_SIZE));
	const detected = options.contentType ?? detectContentType(normalized, options.fileName);
	const sections = splitIntoSections(normalized, detected !== "plain" || normalized.includes("--- Page "));

	const rawChunks: Omit<DocumentChunk, "index">[] = [];
	for (const section of sections) {
		const prefix = formatContextHeader(options.sourceTitle, section.sectionPath, section.pageStart, section.pageEnd);
		const prefixTokens = prefix ? estimateTokens(prefix) : 0;
		const effectiveBodyBudget = maxTokens < 32 ? Math.max(1, maxTokens - prefixTokens) : Math.max(32, maxTokens - prefixTokens);
		const pieces = splitSectionToBudget(section.text, effectiveBodyBudget, overlapRatio);
		for (const piece of pieces) {
			const trimmed = piece.trim();
			if (!trimmed) continue;
			const contextualText = prefix ? `${prefix}${trimmed}` : trimmed;
			rawChunks.push({
				text: trimmed,
				contextualText,
				sectionPath: section.sectionPath,
				pageStart: section.pageStart,
				pageEnd: section.pageEnd,
				tokenEstimate: estimateTokens(contextualText),
			});
		}
	}

	const filtered = rawChunks.filter((c) => estimateTokens(c.text) >= minChunkTokens);
	const finalList = filtered.length > 0 ? filtered : rawChunks.slice(0, 1);

	return finalList.map((chunk, index) => ({
		index,
		...chunk,
	}));
}
