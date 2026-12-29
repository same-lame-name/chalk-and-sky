/**
 * Pure Tier-1 Deterministic Corpus Structure Builder & Window Partitioner (`Workstream 2`).
 *
 * Browser-safe, zero-LLM, zero-Node-IO module:
 *  - Builds a navigable hierarchical `CorpusSection[]` tree for books, PDFs,
 *    Markdown/DOCX/EPUB/URL documents, and multi-file Desktop `local_folder` sources.
 *  - Scans chunk text with bounded deterministic regexes to count named problems /
 *    exercises / MCQs / worked examples at $0.
 *  - Computes `shouldCompileSource()` threshold and partitions leaf sections into
 *    coherent 10k-16k token windows for Tier-2 compile-once map-reduce indexing.
 */
import type {
	CorpusSection,
	CorpusSectionKind,
	CorpusSourceFormat,
	CorpusSourceMeta,
	CorpusSourceStorageKind,
	CurriculumOutlineHeading,
} from "./contracts/curriculum.ts";

export interface CorpusSectionChunkInput {
	readonly chunkIndex: number;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly text: string;
	readonly tokenEstimate: number;
}

export interface BuildCorpusSectionsInput {
	readonly corpusSourceId: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly storageKind: CorpusSourceStorageKind;
	readonly outline?: readonly CurriculumOutlineHeading[];
	readonly sourceMeta?: CorpusSourceMeta;
	readonly chunks: readonly CorpusSectionChunkInput[];
}

export interface CorpusCompilationWindow {
	readonly windowIndex: number;
	readonly sectionIds: readonly string[];
	readonly sections: readonly CorpusSection[];
	readonly tokenEstimate: number;
	readonly kind: "narrative" | "problem-files";
}

export const COMPILE_TOKEN_THRESHOLD = 8_000;
export const COMPILE_FILE_COUNT_THRESHOLD = 10;
export const DEFAULT_WINDOW_TARGET_MIN_TOKENS = 5_000;
export const DEFAULT_WINDOW_TARGET_MAX_TOKENS = 8_000;
export const DEFAULT_MAX_DETECTED_PROBLEMS_PER_WINDOW = 10;
export const DEFAULT_MAX_PROBLEM_FILES_PER_WINDOW = 14;

const VISUAL_TRANSCRIPT_PAGE_RE = /^Page\s+\d+\s+\(Visual Transcript\)$/i;

/**
 * Guard against wrapped-sentence fragments accidentally extracted as Markdown headings
 * (e.g. legacy PDF chunks from heading-less pages before the `pdf-markdown` bodySize fix).
 */
export function isSaneSectionHeading(title: string): boolean {
	const t = title.trim();
	if (!t || t.length > 110) return false;
	if (/^[a-z]/.test(t)) return false;
	if (/^[.,;:)\]]/.test(t)) return false;
	if (/[,;(]$/.test(t)) return false;
	if (/\s+:$|(?:,\s*so|substituting|gives|yields)\s*:$/i.test(t)) return false;
	if (!/\p{L}/u.test(t)) return false;
	return true;
}

const FRONTMATTER_TITLE_RE =
	/^(?:table of contents|contents|preface|foreword|syllabus|acknowledg(?:e)?ments|about this|copyright|index|bibliography|references|notation|glossary)\b/i;

const PROBLEM_SET_TITLE_RE =
	/\b(?:exercises?|problems?|problem\s+set|walkthroughs?|multiple[-\s]choice|mcqs?|puzzles?|drills?|worked\s+examples?|homework|practice\s+questions?|solutions?)\b/i;

const PROBLEM_DIR_RE =
	/(?:^|\/)(?:problems?|exercises?|tasks?|drills?|puzzles?|mcqs?|worksheets?|assignments?)(?:\/|$)/i;

const PROBLEM_FILE_RE =
	/(?:^|\/)(?:prob(?:lem)?|ex(?:ercise)?|task|puzzle|mcq|drill|dp[-_]?[a-z0-9]|p\d+)[-_.\s]/i;

const NAMED_PROBLEM_RE =
	/\b(?:Problem|Exercise|MCQ|Multiple[- ]Choice|Example|Puzzle|Question|Walkthrough)\s+(?:\d+(?:\.\d+)*|[A-Z](?:\.\d+)?)\b/gi;

const SUBHEADING_PROBLEM_RE =
	/^#{2,4}\s+(?:(?:Problem|Exercise|MCQ|Example|Puzzle|Question|Walkthrough)\b[^\n]{0,80}|\d+\.\d+\s+[A-Z][^\n]{3,80})/gim;

const BOLD_PROBLEM_RE =
	/\*\*(?:Problem|Exercise|Puzzle|Example|MCQ)\s*[:#-]?\s*[^*\n]{2,60}\*\*/gi;

/**
 * Deterministic `$0` problem-marker scanner. Deduplicates repeated mentions of
 * the same numbered problem within a section (e.g., statement + solution).
 */
export function countDetectedProblems(text: string): number {
	if (!text) return 0;
	const seen = new Set<string>();
	const scan = (re: RegExp) => {
		re.lastIndex = 0;
		let match: RegExpExecArray | null;
		let guard = 0;
		while ((match = re.exec(text)) !== null && guard < 500) {
			guard++;
			const key = match[0].toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
			if (key) seen.add(key);
		}
	};
	scan(NAMED_PROBLEM_RE);
	scan(SUBHEADING_PROBLEM_RE);
	scan(BOLD_PROBLEM_RE);
	return seen.size;
}

function classifyNarrativeSectionKind(title: string, depth: number, detectedProblemCount: number): CorpusSectionKind {
	const t = title.trim();
	if (FRONTMATTER_TITLE_RE.test(t)) return "frontmatter";
	if (PROBLEM_SET_TITLE_RE.test(t)) return "problem-set";
	if (detectedProblemCount >= 5 && depth >= 2) return "problem-set";
	return depth === 1 ? "chapter" : "section";
}

function isProblemFilePath(relPath: string): boolean {
	const norm = relPath.replace(/\\/g, "/");
	return PROBLEM_DIR_RE.test(norm) || PROBLEM_FILE_RE.test(norm);
}

function minNullable(a: number | null, b: number | null): number | null {
	if (a === null) return b;
	if (b === null) return a;
	return Math.min(a, b);
}

function maxNullable(a: number | null, b: number | null): number | null {
	if (a === null) return b;
	if (b === null) return a;
	return Math.max(a, b);
}

function makeSection(
	corpusSourceId: string,
	sectionId: string,
	parentSectionId: string | null,
	orderIndex: number,
	depth: number,
	title: string,
	sectionKind: CorpusSectionKind,
	filePath: string | null,
	pageStart: number | null,
	pageEnd: number | null,
	chunkStart: number,
	chunkEnd: number,
	tokenEstimate: number,
	detectedProblemCount: number,
): CorpusSection {
	return {
		id: `${corpusSourceId}#sec:${sectionId}`,
		corpusSourceId,
		sectionId,
		parentSectionId,
		orderIndex,
		depth,
		title: title.trim() || sectionId,
		sectionKind,
		filePath,
		pageStart,
		pageEnd,
		chunkStart,
		chunkEnd,
		tokenEstimate,
		detectedProblemCount,
		summary: null,
		notes: {},
	};
}

function buildFolderSections(input: BuildCorpusSectionsInput): CorpusSection[] {
	const { corpusSourceId, sourceMeta, chunks } = input;
	const chunksByFile = new Map<string, CorpusSectionChunkInput[]>();
	for (const ch of chunks) {
		const rel = (ch.sectionPath[0] ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
		if (!rel) continue;
		const list = chunksByFile.get(rel) ?? [];
		list.push(ch);
		chunksByFile.set(rel, list);
	}

	const manifestPaths = (sourceMeta?.fileManifest ?? []).map((f) => f.relPath.replace(/\\/g, "/").replace(/^\/+/, ""));
	const allPaths = [...new Set([...manifestPaths, ...chunksByFile.keys()])].sort((a, b) => a.localeCompare(b));
	if (allPaths.length === 0) return [];

	// Group by top-level directory ("" = root files).
	const rootFiles: string[] = [];
	const byTopDir = new Map<string, string[]>();
	for (const rel of allPaths) {
		const slash = rel.indexOf("/");
		if (slash < 0) {
			rootFiles.push(rel);
		} else {
			const dir = rel.slice(0, slash);
			const list = byTopDir.get(dir) ?? [];
			list.push(rel);
			byTopDir.set(dir, list);
		}
	}

	const sections: CorpusSection[] = [];
	let topIdx = 0;

	const emitFileNode = (
		rel: string,
		sectionId: string,
		parentSectionId: string | null,
		depth: number,
	): CorpusSection => {
		const fileChunks = chunksByFile.get(rel) ?? [];
		let pageStart: number | null = null;
		let pageEnd: number | null = null;
		let tokenEstimate = 0;
		const textParts: string[] = [];
		for (const ch of fileChunks) {
			pageStart = minNullable(pageStart, ch.pageStart);
			pageEnd = maxNullable(pageEnd, ch.pageEnd ?? ch.pageStart);
			tokenEstimate += ch.tokenEstimate;
			textParts.push(ch.text);
		}
		const chunkStart = fileChunks.length > 0 ? fileChunks[0]!.chunkIndex : 0;
		const chunkEnd = fileChunks.length > 0 ? fileChunks[fileChunks.length - 1]!.chunkIndex : 0;
		const rawProblemCount = countDetectedProblems(textParts.join("\n"));
		const problemFile = isProblemFilePath(rel);
		const sectionKind: CorpusSectionKind = problemFile ? "problem-file" : "file";
		const detectedProblemCount = problemFile ? Math.max(1, rawProblemCount) : rawProblemCount;

		const fileSec = makeSection(
			corpusSourceId,
			sectionId,
			parentSectionId,
			sections.length,
			depth,
			rel,
			sectionKind,
			rel,
			pageStart,
			pageEnd,
			chunkStart,
			chunkEnd,
			tokenEstimate,
			detectedProblemCount,
		);
		sections.push(fileSec);

		// Large root files (e.g., 87-chunk article.md) get navigable depth-2 sub-sections by H1/H2 heading.
		if (depth === 1 && !problemFile && fileChunks.length > 12) {
			const subGroups: Array<{ title: string; items: CorpusSectionChunkInput[] }> = [];
			for (const ch of fileChunks) {
				const subTitle = ch.sectionPath[1]?.trim() || "(Opening)";
				const prev = subGroups[subGroups.length - 1];
				if (prev && prev.title === subTitle) {
					prev.items.push(ch);
				} else {
					subGroups.push({ title: subTitle, items: [ch] });
				}
			}
			if (subGroups.length > 1) {
				subGroups.forEach((grp, gIdx) => {
					const subId = `${sectionId}.${gIdx + 1}`;
					let sp: number | null = null;
					let ep: number | null = null;
					let tok = 0;
					const subTexts: string[] = [];
					for (const item of grp.items) {
						sp = minNullable(sp, item.pageStart);
						ep = maxNullable(ep, item.pageEnd ?? item.pageStart);
						tok += item.tokenEstimate;
						subTexts.push(item.text);
					}
					const subProb = countDetectedProblems(subTexts.join("\n"));
					const subKind = classifyNarrativeSectionKind(grp.title, 2, subProb);
					sections.push(
						makeSection(
							corpusSourceId,
							subId,
							sectionId,
							sections.length,
							2,
							grp.title,
							subKind,
							rel,
							sp,
							ep,
							grp.items[0]!.chunkIndex,
							grp.items[grp.items.length - 1]!.chunkIndex,
							tok,
							subProb,
						),
					);
				});
			}
		}

		return fileSec;
	};

	for (const rel of rootFiles) {
		topIdx++;
		emitFileNode(rel, `f${topIdx}`, null, 1);
	}

	const sortedDirs = [...byTopDir.keys()].sort((a, b) => a.localeCompare(b));
	for (const dir of sortedDirs) {
		topIdx++;
		const dirSectionId = `f${topIdx}`;
		const files = byTopDir.get(dir)!;
		const dirPos = sections.length;
		// Reserve placeholder slot so parent precedes its children in orderIndex.
		sections.push(
			makeSection(
				corpusSourceId,
				dirSectionId,
				null,
				dirPos,
				1,
				`${dir}/`,
				PROBLEM_DIR_RE.test(`${dir}/`) ? "problem-set" : "chapter",
				`${dir}/`,
				null,
				null,
				0,
				0,
				0,
				0,
			),
		);

		let dirChunkStart: number | null = null;
		let dirChunkEnd: number | null = null;
		let dirPageStart: number | null = null;
		let dirPageEnd: number | null = null;
		let dirTokens = 0;
		let dirProblems = 0;

		files.forEach((rel, fIdx) => {
			const child = emitFileNode(rel, `${dirSectionId}.${fIdx + 1}`, dirSectionId, 2);
			const hasChunks = (chunksByFile.get(rel)?.length ?? 0) > 0;
			if (hasChunks) {
				dirChunkStart = minNullable(dirChunkStart, child.chunkStart);
				dirChunkEnd = maxNullable(dirChunkEnd, child.chunkEnd);
			}
			dirPageStart = minNullable(dirPageStart, child.pageStart);
			dirPageEnd = maxNullable(dirPageEnd, child.pageEnd);
			dirTokens += child.tokenEstimate;
			dirProblems += child.detectedProblemCount;
		});

		sections[dirPos] = makeSection(
			corpusSourceId,
			dirSectionId,
			null,
			dirPos,
			1,
			`${dir}/`,
			PROBLEM_DIR_RE.test(`${dir}/`) || dirProblems >= files.length ? "problem-set" : "chapter",
			`${dir}/`,
			dirPageStart,
			dirPageEnd,
			dirChunkStart ?? 0,
			dirChunkEnd ?? 0,
			dirTokens,
			dirProblems,
		);
	}

	return sections;
}

interface ResolvedHeading {
	readonly l1: string;
	readonly l2: string | null;
}

function buildOutlinePageResolver(outline: readonly CurriculumOutlineHeading[] | undefined) {
	if (!outline || outline.length === 0) return null;
	const entries = outline
		.filter((h) => typeof h.page === "number" && Number.isFinite(h.page) && h.page >= 1 && h.title.trim())
		.map((h) => ({ title: h.title.trim(), page: h.page!, level: h.level }))
		.sort((a, b) => a.page - b.page || a.level - b.level);
	if (entries.length === 0) return null;

	const minLevel = Math.min(...entries.map((e) => e.level));
	return (pageStart: number | null): ResolvedHeading | null => {
		if (pageStart === null) return null;
		let currentL1: string | null = null;
		let currentL2: string | null = null;
		for (const entry of entries) {
			if (entry.page > pageStart) break;
			if (entry.level <= minLevel) {
				currentL1 = entry.title;
				currentL2 = null;
			} else if (entry.level === minLevel + 1) {
				currentL2 = entry.title;
			}
		}
		if (!currentL1) return null;
		return { l1: currentL1, l2: currentL2 };
	};
}

function buildDocumentSections(input: BuildCorpusSectionsInput): CorpusSection[] {
	const { corpusSourceId, title, outline, chunks } = input;
	if (chunks.length === 0) {
		// Visual-only PDF or outline-only source with 0 chunks yet: materialize outline headings if present.
		if (!outline || outline.length === 0) return [];
		const minLevel = Math.min(...outline.map((h) => h.level));
		const out: CorpusSection[] = [];
		let cIdx = 0;
		let sIdx = 0;
		let activeParent: string | null = null;
		for (const h of outline) {
			const isTop = h.level <= minLevel;
			if (isTop) {
				cIdx++;
				sIdx = 0;
				activeParent = `s${cIdx}`;
				out.push(
					makeSection(
						corpusSourceId,
						activeParent,
						null,
						out.length,
						1,
						h.title,
						classifyNarrativeSectionKind(h.title, 1, 0),
						null,
						h.page ?? null,
						h.page ?? null,
						0,
						0,
						0,
						0,
					),
				);
			} else if (activeParent && h.level === minLevel + 1) {
				sIdx++;
				out.push(
					makeSection(
						corpusSourceId,
						`${activeParent}.${sIdx}`,
						activeParent,
						out.length,
						2,
						h.title,
						classifyNarrativeSectionKind(h.title, 2, 0),
						null,
						h.page ?? null,
						h.page ?? null,
						0,
						0,
						0,
						0,
					),
				);
			}
		}
		return out;
	}

	const outlineResolver = buildOutlinePageResolver(outline);

	// Check if chunks carry heading paths or outline mappings.
	const resolvedPerChunk: ResolvedHeading[] = chunks.map((ch) => {
		if (ch.sectionPath.length > 0 && ch.sectionPath[0]?.trim()) {
			return {
				l1: ch.sectionPath[0]!.trim(),
				l2: ch.sectionPath[1]?.trim() || null,
			};
		}
		const fromOutline = outlineResolver?.(ch.pageStart) ?? null;
		if (fromOutline) return fromOutline;
		return { l1: "", l2: null };
	});

	const hasAnyHeading = resolvedPerChunk.some(
		(r) => r.l1.length > 0 && !VISUAL_TRANSCRIPT_PAGE_RE.test(r.l1),
	);
	if (!hasAnyHeading) {
		// Flat fallback: bucket cleanly by 5-10 page spans (outline-less visual-only PDFs too) or ~15-chunk spans.
		const hasPages = chunks.some((c) => c.pageStart !== null);
		const buckets: Array<{ title: string; items: CorpusSectionChunkInput[] }> = [];
		if (hasPages) {
			const maxPage = Math.max(...chunks.map((c) => c.pageEnd ?? c.pageStart ?? 1));
			const bucketSpan = input.sourceMeta?.visualOnly && maxPage <= 15 ? 5 : 10;
			for (const ch of chunks) {
				const p = ch.pageStart ?? 1;
				const bucketIdx = Math.floor((p - 1) / bucketSpan);
				const startP = bucketIdx * bucketSpan + 1;
				const endP = Math.min(maxPage, startP + bucketSpan - 1);
				const label = `${title} (pp. ${startP}-${endP})`;
				const prev = buckets[buckets.length - 1];
				if (prev && prev.title === label) prev.items.push(ch);
				else buckets.push({ title: label, items: [ch] });
			}
		} else {
			for (let i = 0; i < chunks.length; i += 15) {
				const slice = chunks.slice(i, i + 15);
				const label = chunks.length <= 15 ? title : `${title} (part ${buckets.length + 1})`;
				buckets.push({ title: label, items: slice });
			}
		}
		return buckets.map((b, idx) => {
			let ps: number | null = null;
			let pe: number | null = null;
			let tok = 0;
			const texts: string[] = [];
			for (const ch of b.items) {
				ps = minNullable(ps, ch.pageStart);
				pe = maxNullable(pe, ch.pageEnd ?? ch.pageStart);
				tok += ch.tokenEstimate;
				texts.push(ch.text);
			}
			const probs = countDetectedProblems(texts.join("\n"));
			return makeSection(
				corpusSourceId,
				`s${idx + 1}`,
				null,
				idx,
				1,
				b.title,
				classifyNarrativeSectionKind(b.title, 1, probs),
				null,
				ps,
				pe,
				b.items[0]!.chunkIndex,
				b.items[b.items.length - 1]!.chunkIndex,
				tok,
				probs,
			);
		});
	}

	// Group consecutive chunks into L1 chapters and optional L2 subsections.
	interface L2Group {
		title: string;
		items: CorpusSectionChunkInput[];
	}
	interface L1Group {
		title: string;
		items: CorpusSectionChunkInput[];
		subs: L2Group[];
		lastChunkInSub: boolean;
	}
	const l1Groups: L1Group[] = [];
	for (let i = 0; i < chunks.length; i++) {
		const ch = chunks[i]!;
		const res = resolvedPerChunk[i]!;
		const rawL1 = res.l1 || "Front Matter";
		const validL1 = isSaneSectionHeading(rawL1) || VISUAL_TRANSCRIPT_PAGE_RE.test(rawL1);
		let currentL1 = l1Groups[l1Groups.length - 1];
		if (!currentL1 || (validL1 && currentL1.title !== rawL1)) {
			const l1Title = validL1 ? rawL1 : "Front Matter";
			if (!currentL1 || currentL1.title !== l1Title) {
				currentL1 = { title: l1Title, items: [], subs: [], lastChunkInSub: false };
				l1Groups.push(currentL1);
			}
		}
		currentL1.items.push(ch);
		if (res.l2) {
			if (isSaneSectionHeading(res.l2)) {
				const lastSub = currentL1.subs[currentL1.subs.length - 1];
				if (lastSub && currentL1.lastChunkInSub && lastSub.title === res.l2) {
					lastSub.items.push(ch);
				} else {
					currentL1.subs.push({ title: res.l2, items: [ch] });
				}
				currentL1.lastChunkInSub = true;
			} else if (currentL1.lastChunkInSub && currentL1.subs.length > 0) {
				// Merge invalid wrapped-sentence L2 headings cleanly into their immediately preceding valid L2 section.
				currentL1.subs[currentL1.subs.length - 1]!.items.push(ch);
			} else {
				currentL1.lastChunkInSub = false;
			}
		} else {
			currentL1.lastChunkInSub = false;
		}
	}

	const sections: CorpusSection[] = [];
	l1Groups.forEach((grp, gIdx) => {
		const sId = `s${gIdx + 1}`;
		let ps: number | null = null;
		let pe: number | null = null;
		let tok = 0;
		const texts: string[] = [];
		for (const ch of grp.items) {
			ps = minNullable(ps, ch.pageStart);
			pe = maxNullable(pe, ch.pageEnd ?? ch.pageStart);
			tok += ch.tokenEstimate;
			texts.push(ch.text);
		}
		const probs = countDetectedProblems(texts.join("\n"));
		sections.push(
			makeSection(
				corpusSourceId,
				sId,
				null,
				sections.length,
				1,
				grp.title,
				classifyNarrativeSectionKind(grp.title, 1, probs),
				null,
				ps,
				pe,
				grp.items[0]!.chunkIndex,
				grp.items[grp.items.length - 1]!.chunkIndex,
				tok,
				probs,
			),
		);

		// Emit L2 child sections when the chapter genuinely splits into subsections or has uncovered chunks
		// alongside labeled sub-parts. Generalized E-01: cover 100% of grp.items (leading, interstitial, AND
		// trailing uncovered spans) so partitionSectionsIntoWindows() never drops a single chunk.
		if (grp.subs.length >= 2 || (grp.subs.length === 1 && grp.subs[0]!.items.length < grp.items.length)) {
			const coveredChunkIndices = new Set<number>();
			for (const sub of grp.subs) {
				for (const ch of sub.items) coveredChunkIndices.add(ch.chunkIndex);
			}

			interface ChildLeafPlan {
				sectionId: string;
				title: string;
				items: CorpusSectionChunkInput[];
				firstChunkIndex: number;
			}
			const children: ChildLeafPlan[] = grp.subs.map((sub, subIdx) => ({
				sectionId: `${sId}.${subIdx + 1}`,
				title: sub.title,
				items: sub.items,
				firstChunkIndex: sub.items[0]!.chunkIndex,
			}));

			// Partition all uncovered chunks in grp.items into contiguous spans.
			const uncoveredSpans: CorpusSectionChunkInput[][] = [];
			let activeSpan: CorpusSectionChunkInput[] = [];
			for (const ch of grp.items) {
				if (!coveredChunkIndices.has(ch.chunkIndex)) {
					activeSpan.push(ch);
				} else if (activeSpan.length > 0) {
					uncoveredSpans.push(activeSpan);
					activeSpan = [];
				}
			}
			if (activeSpan.length > 0) uncoveredSpans.push(activeSpan);

			const firstSubChunk = grp.subs[0]!.items[0]!.chunkIndex;
			const lastSub = grp.subs[grp.subs.length - 1]!;
			const lastSubEndChunk = lastSub.items[lastSub.items.length - 1]!.chunkIndex;
			const interstitialCounts = new Map<number, number>();
			let extraOpeningCount = 0;

			for (const span of uncoveredSpans) {
				const startIdx = span[0]!.chunkIndex;
				if (startIdx < firstSubChunk) {
					extraOpeningCount++;
					const id = extraOpeningCount === 1 ? `${sId}.0` : `${sId}.0b${extraOpeningCount}`;
					children.push({
						sectionId: id,
						title: `${grp.title} — Opening`,
						items: span,
						firstChunkIndex: startIdx,
					});
				} else if (startIdx > lastSubEndChunk) {
					children.push({
						sectionId: `${sId}.${grp.subs.length + 1}`,
						title: `${grp.title} — Closing`,
						items: span,
						firstChunkIndex: startIdx,
					});
				} else {
					let prevSubIdx = 0;
					for (let k = 0; k < grp.subs.length; k++) {
						if (grp.subs[k]!.items[0]!.chunkIndex < startIdx) prevSubIdx = k;
					}
					const count = (interstitialCounts.get(prevSubIdx) ?? 0) + 1;
					interstitialCounts.set(prevSubIdx, count);
					const suffix = count === 1 ? "b" : `b${count}`;
					children.push({
						sectionId: `${sId}.${prevSubIdx + 1}${suffix}`,
						title: `${grp.title} — Continued`,
						items: span,
						firstChunkIndex: startIdx,
					});
				}
			}

			children.sort((a, b) => a.firstChunkIndex - b.firstChunkIndex);

			for (const child of children) {
				let sps: number | null = null;
				let spe: number | null = null;
				let stok = 0;
				const stexts: string[] = [];
				for (const ch of child.items) {
					sps = minNullable(sps, ch.pageStart);
					spe = maxNullable(spe, ch.pageEnd ?? ch.pageStart);
					stok += ch.tokenEstimate;
					stexts.push(ch.text);
				}
				const sprobs = countDetectedProblems(stexts.join("\n"));
				sections.push(
					makeSection(
						corpusSourceId,
						child.sectionId,
						sId,
						sections.length,
						2,
						child.title,
						classifyNarrativeSectionKind(child.title, 2, sprobs),
						null,
						sps,
						spe,
						child.items[0]!.chunkIndex,
						child.items[child.items.length - 1]!.chunkIndex,
						stok,
						sprobs,
					),
				);
			}
		}
	});

	return sections;
}

/**
 * Tier-1 deterministic (`$0` LLM, `<100 ms`) hierarchical structure builder.
 */
export function buildCorpusSections(input: BuildCorpusSectionsInput): CorpusSection[] {
	if (input.storageKind === "local_folder" || input.format === "folder") {
		return buildFolderSections(input);
	}
	return buildDocumentSections(input);
}

/**
 * Compilation threshold policy: small self-contained files (`<= 8,000` tokens,
 * `<= 10` files, non-visual-only) do not need Tier-2 map-reduce compilation.
 */
export function shouldCompileSource(params: {
	tokenEstimate: number;
	fileCount?: number;
	visualOnly?: boolean;
}): boolean {
	if (params.visualOnly) return true;
	if ((params.fileCount ?? 1) > COMPILE_FILE_COUNT_THRESHOLD) return true;
	return params.tokenEstimate > COMPILE_TOKEN_THRESHOLD;
}

/**
 * Partition leaf `CorpusSection`s into coherent 5k-8k token windows for
 * Tier-2 compile-once map-reduce compilation:
 *  - Only leaf sections are packed (preventing parent+child double billing).
 *  - Consecutive `"problem-file"` leaves batch up to 14 files per window.
 *  - Narrative leaves flush at `<= 10` detected problems, `<= 8k` tokens, or
 *    depth-1 chapter boundaries once accumulated >= 5k tokens.
 */
export function partitionSectionsIntoWindows(
	sections: readonly CorpusSection[],
	options?: {
		minTokens?: number;
		maxTokens?: number;
		maxProblemFilesPerWindow?: number;
		maxDetectedProblemsPerWindow?: number;
	},
): CorpusCompilationWindow[] {
	const minTokens = Math.max(1_000, options?.minTokens ?? DEFAULT_WINDOW_TARGET_MIN_TOKENS);
	const maxTokens = Math.max(minTokens, options?.maxTokens ?? DEFAULT_WINDOW_TARGET_MAX_TOKENS);
	const maxProblemFiles = Math.max(1, options?.maxProblemFilesPerWindow ?? DEFAULT_MAX_PROBLEM_FILES_PER_WINDOW);
	const maxDetectedProblems = Math.max(
		1,
		options?.maxDetectedProblemsPerWindow ?? DEFAULT_MAX_DETECTED_PROBLEMS_PER_WINDOW,
	);

	const parentIds = new Set<string>();
	for (const sec of sections) {
		if (sec.parentSectionId) parentIds.add(sec.parentSectionId);
	}
	const leaves = sections
		.filter((sec) => !parentIds.has(sec.sectionId) && (sec.tokenEstimate > 0 || sec.chunkEnd >= sec.chunkStart))
		.filter((sec) => sec.tokenEstimate > 0);

	if (leaves.length === 0) return [];

	const windows: CorpusCompilationWindow[] = [];
	let buf: CorpusSection[] = [];
	let bufTokens = 0;
	let bufProblems = 0;
	let bufKind: "narrative" | "problem-files" | null = null;
	let bufRootChapter: string | null = null;

	const flush = () => {
		if (buf.length === 0) return;
		windows.push({
			windowIndex: windows.length,
			sectionIds: buf.map((s) => s.sectionId),
			sections: buf,
			tokenEstimate: bufTokens,
			kind: bufKind ?? "narrative",
		});
		buf = [];
		bufTokens = 0;
		bufProblems = 0;
		bufKind = null;
		bufRootChapter = null;
	};

	for (const sec of leaves) {
		const secKind: "narrative" | "problem-files" = sec.sectionKind === "problem-file" ? "problem-files" : "narrative";
		const rootChapter = sec.parentSectionId ?? sec.sectionId;

		if (buf.length > 0) {
			const kindChanged = bufKind !== secKind;
			const problemCapHit = secKind === "problem-files" && buf.length >= maxProblemFiles;
			const detectedProblemCapHit =
				secKind === "narrative" && bufProblems + sec.detectedProblemCount > maxDetectedProblems;
			const tokenCapHit = bufTokens + sec.tokenEstimate > maxTokens;
			const chapterBreak =
				secKind === "narrative" &&
				bufTokens >= minTokens &&
				bufRootChapter !== null &&
				bufRootChapter !== rootChapter;
			if (kindChanged || problemCapHit || detectedProblemCapHit || tokenCapHit || chapterBreak) {
				flush();
			}
		}

		buf.push(sec);
		bufTokens += sec.tokenEstimate;
		bufProblems += sec.detectedProblemCount;
		bufKind = secKind;
		bufRootChapter = rootChapter;
	}
	flush();
	return windows;
}
