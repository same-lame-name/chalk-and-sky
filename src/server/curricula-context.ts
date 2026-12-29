/**
 * Curriculum context builders, source-anchor validation, and problem-bank hydration
 * (`Workstream 2 — Pillars 1, 2, 5`).
 *
 * Extracted from `src/server/curricula.ts` to keep every source module well
 * under the 1,000-LOC hygiene ceiling.
 */
import { randomUUID } from "node:crypto";
import { getCachedDerivedGraph } from "../core/graph.ts";
import { stripSkyCitationWrapper, stripSourceCitationWrapper } from "../core/chains.ts";
import { computeUnitDisplayCoords, isUnitRevisitDue } from "../core/curriculum-layout.ts";
import { extractAuthorLabelFromTitle } from "../core/curriculum-watermarks.ts";
import {
	extractUnitLessonHandover,
	formatLessonHandoverForContext,
	type LessonHandoverChatInput,
	type UnitLessonHandover,
} from "../core/curriculum-handover.ts";
import type {
	CurriculumPatchOp,
	CurriculumPedagogicalSpine,
	CurriculumProblem,
	CurriculumProblemInput,
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumSourceAnchor,
	CurriculumSourceAttachment,
	CurriculumUnit,
} from "../core/contracts/curriculum.ts";
import type { CommitPatchProblemMutation } from "../core/ports.ts";
import {
	countExtractedProblems,
	countTranscribedVisionPages,
	ensureCorpusStructureBuilt,
	getCorpusSourceDossier,
	getExtractedProblemsByIds,
	listAllCorpusSections,
} from "../store/corpus-compilation.ts";
import { effectiveSettings, stores } from "./stores.ts";

const INLINE_TINY_MATERIAL_THRESHOLD_CHARS = 1_800;
const FULL_MODE_PREVIEW_CHARS = 1_800;

export function countLinkedSkyStarsForNotesSource(notesSourceId: string | null | undefined): {
	count: number;
	topIds: string[];
} {
	if (!notesSourceId) return { count: 0, topIds: [] };
	const derived = getCachedDerivedGraph(stores.graphStore);
	const matched: string[] = [];
	for (const node of derived.graph.nodes) {
		if (node.provenance.some((p) => p.chatId === notesSourceId)) {
			matched.push(node.id);
		}
	}
	return { count: matched.length, topIds: matched.slice(0, 8) };
}

export function formatSourceAnchor(a: CurriculumSourceAnchor): string {
	const refSuffix =
		a.pageStart !== undefined
			? a.pageEnd && a.pageEnd !== a.pageStart
				? `#p${a.pageStart}-${a.pageEnd}`
				: `#p${a.pageStart}`
			: a.chunkStart !== undefined
				? `#c${a.chunkStart}`
				: "";
	const locBits: string[] = [];
	if (a.filePath) locBits.push(a.filePath);
	if (a.sectionId) locBits.push(`sec:${a.sectionId}`);
	if (a.section) locBits.push(a.section);
	if (a.pageStart !== undefined) {
		locBits.push(
			a.pageEnd && a.pageEnd !== a.pageStart ? `pp. ${a.pageStart}-${a.pageEnd}` : `p. ${a.pageStart}`,
		);
	}
	if (a.chunkStart !== undefined) {
		locBits.push(
			a.chunkEnd !== undefined && a.chunkEnd !== a.chunkStart
				? `chunks ${a.chunkStart}-${a.chunkEnd}`
				: `chunk ${a.chunkStart}`,
		);
	}
	if (a.lineStart !== undefined) {
		locBits.push(
			a.lineEnd !== undefined && a.lineEnd !== a.lineStart
				? `lines ${a.lineStart}-${a.lineEnd}`
				: `line ${a.lineStart}`,
		);
	}
	if (a.kind) locBits.push(`[${a.kind}]`);
	const loc = locBits.join(", ");
	return `[source:${a.sourceId}${refSuffix}]${loc ? ` ${loc}` : ""}${a.note ? ` — ${a.note}` : ""}`;
}

function formatSourcesForContext(sources: readonly CurriculumSourceAttachment[], forArchitect: boolean): string {
	const active = sources.filter((s) => s.contextMode !== "off");
	if (active.length === 0) return "";
	const blocks: string[] = ["Attached study materials:"];
	for (const att of active) {
		const src = att.source;
		const sections = ensureCorpusStructureBuilt(src.id);
		const dossier = getCorpusSourceDossier(src.id);
		const problemCount = dossier?.extractedProblemCount ?? countExtractedProblems(src.id);
		const transcribedCount = src.sourceMeta?.transcribedPageCount ?? countTranscribedVisionPages(src.id);
		const linkedSky = countLinkedSkyStarsForNotesSource(src.notesSourceId);

		const metaBits = [
			src.format,
			...(src.pageCount ? [`${src.pageCount} pp.`] : []),
			...(src.sourceMeta?.fileCount ? [`${src.sourceMeta.fileCount} files`] : []),
			...(src.sourceMeta?.visualOnly
				? [
						transcribedCount > 0
							? `visual PDF (${transcribedCount}/${src.pageCount ?? "?"} pp. transcribed)`
							: "visual-only PDF",
					]
				: []),
			...(sections.length > 0 ? [`${sections.length} sections`] : []),
			...(problemCount > 0 ? [`${problemCount} extracted problems`] : []),
			...(dossier && dossier.compileStatus !== "not_needed" ? [`index: ${dossier.compileStatus}`] : []),
		].join(", ");
		blocks.push(`- [sourceId: ${src.id}] ${src.title} (${metaBits})`);

		if (linkedSky.count > 0) {
			blocks.push(
				`  Linked Sky stars (imported exposure, NOT verified mastery — ${linkedSky.count} total): ${linkedSky.topIds.map((id) => `id: ${id}; cite: [sky:${id}]`).join(", ")}${linkedSky.count > linkedSky.topIds.length ? ", …" : ""}`,
			);
		}

		// When compiled dossier is ready, surface the compact ~1-2k token guide + depth-1 chapter map directly!
		if (forArchitect && dossier && dossier.compileStatus === "ready") {
			if (dossier.pedagogicalVoice) blocks.push(`  Author voice: ${dossier.pedagogicalVoice}`);
			if (dossier.overallArc) blocks.push(`  Overall arc: ${dossier.overallArc}`);
			if (dossier.notationConventions) blocks.push(`  Notation: ${dossier.notationConventions}`);
			const topChapters = sections.filter((s) => s.depth === 1);
			if (topChapters.length > 0) {
				blocks.push(`  Top-level structure (${topChapters.length} chapters/groups):`);
				for (const ch of topChapters.slice(0, 24)) {
					const loc = [
						ch.filePath ? ch.filePath : "",
						ch.pageStart !== null
							? `pp. ${ch.pageStart}-${ch.pageEnd ?? ch.pageStart}`
							: "",
						ch.detectedProblemCount > 0 ? `${ch.detectedProblemCount} probs` : "",
					]
						.filter(Boolean)
						.join(", ");
					blocks.push(`  - [${ch.sectionId}] ${ch.title}${loc ? ` (${loc})` : ""}`);
				}
				if (topChapters.length > 24) {
					blocks.push(`  - … (+${topChapters.length - 24} more chapters/groups)`);
				}
			}
			continue;
		}

		// Uncompiled / lightweight source preview: use Tier-1 sections first when available.
		const topSections = sections.filter((s) => s.depth === 1);
		if (topSections.length > 0) {
			for (const sec of topSections.slice(0, 14)) {
				const loc = [
					sec.pageStart !== null ? `pp. ${sec.pageStart}-${sec.pageEnd ?? sec.pageStart}` : "",
					sec.detectedProblemCount > 0 ? `${sec.detectedProblemCount} probs` : "",
				]
					.filter(Boolean)
					.join(", ");
				blocks.push(`  - [${sec.sectionId}] ${sec.title}${loc ? ` (${loc})` : ""}`);
			}
			if (topSections.length > 14) {
				blocks.push(`  - … (+${topSections.length - 14} more sections)`);
			}
		} else if (src.outline.length > 0) {
			for (const h of src.outline.slice(0, 10)) {
				blocks.push(`  - ${h.title}${h.page ? ` (p. ${h.page})` : ""}`);
			}
			if (src.outline.length > 10) {
				blocks.push(`  - … (+${src.outline.length - 10} more headings)`);
			}
		}

		if (src.sourceMeta?.visualOnly && transcribedCount === 0) {
			blocks.push(`  (Visual-only PDF; 0 pages transcribed yet.)`);
		} else if (src.extractedMarkdown) {
			if (src.extractedMarkdown.length <= INLINE_TINY_MATERIAL_THRESHOLD_CHARS) {
				blocks.push(`  Content:\n${src.extractedMarkdown}`);
			} else if (att.contextMode === "full") {
				blocks.push(`  Opening excerpt:\n${src.extractedMarkdown.slice(0, FULL_MODE_PREVIEW_CHARS)}`);
			}
		}
	}
	return blocks.join("\n");
}

function formatPedagogicalSpineBlock(spine: CurriculumPedagogicalSpine | undefined): string {
	if (!spine) return "";
	const parts: string[] = [];
	if (spine.authorLens?.trim()) parts.push(`- Author lens: ${spine.authorLens.trim()}`);
	if (spine.keyDerivations?.length) {
		parts.push(`- Key derivations:\n${spine.keyDerivations.map((d) => `  - ${d}`).join("\n")}`);
	}
	if (spine.commonPitfalls?.length) {
		parts.push(`- Book-specific pitfalls:\n${spine.commonPitfalls.map((p) => `  - ${p}`).join("\n")}`);
	}
	if (spine.notationConventions?.trim()) {
		parts.push(`- Notation conventions: ${spine.notationConventions.trim()}`);
	}
	if (spine.teachingNotes?.trim()) {
		parts.push(`- Architect teaching notes: ${spine.teachingNotes.trim()}`);
	}
	return parts.length > 0 ? `Pedagogical spine for this step:\n${parts.join("\n")}` : "";
}

function formatUnitProblemsBlock(problems: readonly CurriculumProblem[] | undefined): string {
	if (!problems || problems.length === 0) return "";
	const groups: Array<{ heading: string; items: CurriculumProblem[] }> = [
		{ heading: "Lesson / Worked Examples", items: [] },
		{ heading: "Practice Problems", items: [] },
		{ heading: "Flexible (Lesson or Practice)", items: [] },
	];
	for (const p of problems) {
		if (p.usageHint === "lesson" || p.kind === "worked-example") groups[0]!.items.push(p);
		else if (p.usageHint === "practice") groups[1]!.items.push(p);
		else groups[2]!.items.push(p);
	}
	const lines: string[] = [`Banked problem inventory for this step (${problems.length}):`];
	for (const grp of groups) {
		if (grp.items.length === 0) continue;
		lines.push(`  ${grp.heading}:`);
		for (const p of grp.items) {
			const head = p.label ? `${p.label} — ${p.title}` : p.title;
			const anchorText = p.sourceAnchor ? ` · ${formatSourceAnchor(p.sourceAnchor)}` : "";
			const statusBits: string[] = [p.kind];
			if (p.difficulty) statusBits.push(p.difficulty);
			if (p.usedInLesson) statusBits.push("used in lesson");
			if (p.solvedCleanCount > 0) statusBits.push(`solved clean ${p.solvedCleanCount}x`);
			else if (p.attemptsCount > 0) statusBits.push(`attempted ${p.attemptsCount}x (${p.lastOutcome ?? "in progress"})`);
			const statementPreview =
				p.statement.length > 260 ? `${p.statement.slice(0, 259)}…` : p.statement;
			lines.push(`  - [${p.id}] ${head} (${statusBits.join(", ")})${anchorText}\n    ${statementPreview}`);
		}
	}
	return lines.join("\n");
}

function resolveLessonHandoverForUnit(
	snapshot: CurriculumSnapshot,
	unit: CurriculumUnit,
): UnitLessonHandover | null {
	const lessonLinks = snapshot.sessions.filter((s) => s.unitId === unit.id && s.role === "lesson");
	if (lessonLinks.length === 0) return null;
	const lessonChats: LessonHandoverChatInput[] = [];
	for (const link of lessonLinks) {
		const chat = stores.chatStore.getChat(link.chatId);
		if (!chat) continue;
		lessonChats.push({
			chatId: chat.id,
			tree: chat.tree,
			messages: chat.messages,
			updatedAt: chat.updatedAt,
		});
	}
	if (lessonChats.length === 0) return null;
	return extractUnitLessonHandover({
		unit,
		lessonChats,
		unitProblems: snapshot.problemsByUnit?.[unit.id],
		skyNodeNames: snapshot.skyNodeNames,
	});
}

export function buildUnitContextText(
	snapshot: CurriculumSnapshot,
	unit: CurriculumUnit,
	role: CurriculumSessionRole,
	options?: {
		lessonHandover?: UnitLessonHandover | null;
		requestedProblemId?: string | null;
		spacedRevisitsEnabled?: boolean;
		nowMs?: number;
	},
): string {
	const { curriculum, units, sources } = snapshot;
	const spacedRevisitsEnabled =
		options?.spacedRevisitsEnabled ?? effectiveSettings().curricula.spacedRevisits;
	const nowMs = options?.nowMs ?? Date.now();
	const byId = new Map(units.map((u) => [u.id, u]));
	const coords = computeUnitDisplayCoords(curriculum.milestones, units);
	const unitCoord = coords.get(unit.id);
	const derived = getCachedDerivedGraph(stores.graphStore);
	const formatSkyToken = (nid: string): string => {
		const canonical = stores.graphStore.resolveCanonicalNodeId?.(nid) ?? nid;
		const name = derived.byId.get(canonical)?.name ?? snapshot.skyNodeNames?.[canonical];
		return name
			? `${name} (id: ${canonical}; cite: [sky:${canonical}])`
			: `id: ${canonical}; cite: [sky:${canonical}]`;
	};

	const prereqUnits = unit.prereqIds
		.map((pid) => byId.get(pid))
		.filter((p): p is CurriculumUnit => Boolean(p));
	const hasBypassedPrereq = prereqUnits.some((p) => p.status === "bypassed");
	const prereqs = prereqUnits.map((p) => {
		const pCoord = coords.get(p.id);
		const codePrefix = pCoord ? `[${pCoord.stepCode}] ` : "";
		const starTokens = p.skyNodeIds.map(formatSkyToken).slice(0, 6);
		const starSuffix = starTokens.length > 0 ? ` — Sky stars: ${starTokens.join(", ")}` : "";
		return `- ${codePrefix}${p.title} (${p.status})${starSuffix}`;
	});
	const objectives = unit.objectives.map((o) => {
		const parts = [`- [${o.id}] (${o.status}) ${o.text}`];
		if (o.evidence) parts.push(`evidence: ${o.evidence}`);
		if (o.misconception) parts.push(`active misconception: ${o.misconception}`);
		return parts.join(" — ");
	});
	const anchors = (unit.sourceAnchors ?? []).map((a) => `- ${formatSourceAnchor(a)}`);
	const misconceptions = unit.diagnosticState?.misconceptions ?? [];
	const spineBlock = formatPedagogicalSpineBlock(unit.pedagogicalSpine);
	const unitProblems = snapshot.problemsByUnit?.[unit.id] ?? [];
	const problemsBlock = formatUnitProblemsBlock(unitProblems);
	const learnerNotes = unit.learnerNotes.trim();
	const unitSkyTokens = unit.skyNodeIds.map(formatSkyToken).slice(0, 10);

	// R-02: Requested banked problem launch focus (Practice)
	let requestedProblemBlock = "";
	if (role === "practice" && options?.requestedProblemId) {
		const reqProb = unitProblems.find((p) => p.id === options.requestedProblemId);
		if (reqProb) {
			const labelTitle = reqProb.label ? `${reqProb.label} — ${reqProb.title}` : reqProb.title;
			const statementText =
				reqProb.statement.length <= 1_200
					? reqProb.statement
					: `${reqProb.statement.slice(0, 1_199)}… (Read exact passage via read_material before posing.)`;
			const reqLines = [
				"[Requested Problem — Launch Focus]",
				`The learner opened Practice specifically to work banked problem [${reqProb.id}]:`,
				`- Label/Title: ${labelTitle}`,
				`- curriculumProblemId: ${reqProb.id} | objectiveIds: ${reqProb.objectiveIds.join(", ") || "(none)"} | difficulty: ${reqProb.difficulty ?? "unspecified"}`,
				...(reqProb.sourceAnchor ? [`- Source anchor: ${formatSourceAnchor(reqProb.sourceAnchor)}`] : []),
				`- Statement: ${statementText}`,
			];
			requestedProblemBlock = reqLines.join("\n");
		}
	}

	// R-03 & Ruling O-1: Spaced Revisit & Flagged-Gap Return block (strict spacedRevisits opt-in gating)
	let revisitBlock = "";
	if (role === "practice" && isUnitRevisitDue(unit, spacedRevisitsEnabled, nowMs)) {
		const hasStructuralFlag = Boolean(unit.revisitFlaggedReason?.trim());
		const isTimedDue =
			spacedRevisitsEnabled &&
			isUnitRevisitDue({ revisitFlaggedReason: null, revisitDueAt: unit.revisitDueAt }, true, nowMs);
		const modeParts: string[] = [];
		if (hasStructuralFlag) modeParts.push("Flagged-gap return");
		if (isTimedDue) {
			modeParts.push(`Timed Cepeda spaced revisit — stage ${unit.revisitStage}, due ${unit.revisitDueAt}`);
		}
		const solvedClean = unitProblems.filter((p) => p.solvedCleanCount > 0);
		const revLines = ["[Revisit Context]", `- Mode: ${modeParts.join(" + ")}`];
		if (hasStructuralFlag) {
			revLines.push(`- Flagged reason: ${unit.revisitFlaggedReason!.trim()}`);
		}
		if (solvedClean.length > 0) {
			revLines.push(
				`- Already cleanly solved banked problems (avoid repeating these surfaces): ${solvedClean
					.map((p) => `[${p.id}] ${p.label ? `${p.label} — ${p.title}` : p.title}`)
					.join(", ")}`,
			);
		}
		revisitBlock = revLines.join("\n");
	}

	let handoverBlock = "";
	if (role === "practice" || role === "skip_challenge") {
		const handover =
			options?.lessonHandover !== undefined
				? options.lessonHandover
				: resolveLessonHandoverForUnit(snapshot, unit);
		if (handover && handover.lessonCount > 0) {
			handoverBlock = formatLessonHandoverForContext(handover);
		}
	}

	const stepCode = unitCoord?.stepCode ?? unit.slug;
	const stepTag = unitCoord ? `[${unitCoord.stepCode}] ` : "";
	const lines: string[] = [
		`[Curriculum context] Curriculum: "${curriculum.title}" (id: ${curriculum.id}, revision: ${curriculum.currentRevision})`,
		curriculum.goal ? `Overall goal: ${curriculum.goal}` : "",
		`Active step: ${stepTag}"${unit.title}" (unitId: ${unit.id}, slug: ${unit.slug}, status: ${unit.status})`,
		unit.summary ? `Step summary: ${unit.summary}` : "",
		learnerNotes ? `Learner's own notes for this step:\n${learnerNotes}` : "",
		prereqs.length > 0
			? `Prerequisites:${hasBypassedPrereq ? " (bypassed = deferred & unverified; never scold — verify quietly only if needed here)" : ""}\n${prereqs.join("\n")}`
			: "",
		unitSkyTokens.length > 0 ? `Linked Sky stars for this step: ${unitSkyTokens.join(", ")}` : "",
		objectives.length > 0 ? `Verifiable objectives for this step:\n${objectives.join("\n")}` : "",
		spineBlock,
		misconceptions.length > 0
			? `Prior misconceptions / weak spots to address:\n${misconceptions.map((m) => `- ${m}`).join("\n")}`
			: "",
		anchors.length > 0 ? `Grounded source anchors for this step:\n${anchors.join("\n")}` : "",
		problemsBlock,
		requestedProblemBlock,
		revisitBlock,
		handoverBlock,
	].filter(Boolean);

	// R-05: Pure data-only 1-line role headers (behavioral doctrines live in L1/L2 system prompts)
	if (role === "lesson") {
		lines.push(`Session role: Unit Lesson (step [${stepCode}] "${unit.title}", unitId: ${unit.id}).`);
	} else if (role === "practice") {
		lines.push(`Session role: Unit Practice (step [${stepCode}] "${unit.title}", unitId: ${unit.id}).`);
	} else if (role === "skip_challenge") {
		const unverified = unit.objectives.filter((o) => o.status !== "demonstrated");
		lines.push(
			`Session role: Skip Challenge (step [${stepCode}] "${unit.title}", unitId: ${unit.id}).`,
			`Unverified objective IDs to verify: ${unverified.map((o) => o.id).join(", ") || "(none)"}`,
		);
	}

	const sourceText = formatSourcesForContext(sources, false);
	if (sourceText) lines.push("", sourceText);
	return lines.join("\n");
}

export function buildArchitectContextText(
	snapshot: CurriculumSnapshot,
	options?: { spacedRevisitsEnabled?: boolean; nowMs?: number },
): string {
	const { curriculum, units, sources } = snapshot;
	const spacedRevisitsEnabled =
		options?.spacedRevisitsEnabled ?? effectiveSettings().curricula.spacedRevisits;
	const nowMs = options?.nowMs ?? Date.now();
	const lines: string[] = [
		`[Curriculum context] Curriculum Architect Studio`,
		`Curriculum ID: ${curriculum.id}`,
		`Title: ${curriculum.title}`,
		`Status: ${curriculum.status} | Current structural revision: ${curriculum.currentRevision}`,
		curriculum.goal ? `Goal: ${curriculum.goal}` : "",
	].filter(Boolean);
	if (units.length > 0) {
		const byId = new Map(units.map((u) => [u.id, u]));
		const coords = computeUnitDisplayCoords(curriculum.milestones, units);
		lines.push(
			"",
			`Current units (${units.length}):`,
			...units.map((u) => {
				const c = coords.get(u.id);
				const codeTag = c ? `[${c.stepCode}] ` : "";
				const prereqSlugs = u.prereqIds
					.map((pid) => {
						const p = byId.get(pid);
						if (!p) return null;
						const pc = coords.get(p.id);
						return pc ? `[${pc.stepCode}] ${p.slug}` : p.slug;
					})
					.filter(Boolean)
					.join(", ");
				const unitProbs = snapshot.problemsByUnit?.[u.id] ?? [];
				const lessonCount = unitProbs.filter((p) => p.usageHint === "lesson").length;
				const practiceCount = unitProbs.length - lessonCount;
				const probTag =
					unitProbs.length > 0 ? `, ${unitProbs.length} probs: ${lessonCount}L/${practiceCount}P` : "";
				const flags: string[] = [];
				if (u.status === "bypassed") flags.push("[bypassed]");
				if (u.revisitFlaggedReason) flags.push("[FLAG: structural gap]");
				if (
					spacedRevisitsEnabled &&
					isUnitRevisitDue({ revisitFlaggedReason: null, revisitDueAt: u.revisitDueAt }, true, nowMs)
				) {
					flags.push("[revisit due]");
				}
				const flagSuffix = flags.length > 0 ? ` ${flags.join(" ")}` : "";
				return `- ${codeTag}${u.slug}: "${u.title}" [${u.status}${probTag}]${flagSuffix}${prereqSlugs ? ` (after: ${prereqSlugs})` : ""}`;
			}),
		);
	}
	const sourceText = formatSourcesForContext(sources, true);
	if (sourceText) lines.push("", sourceText);
	return lines.join("\n");
}

// ─── Strict Source-Anchor Validation & Problem Hydration ─────────────────────

export function sanitizePedagogicalSpine(
	raw: CurriculumPedagogicalSpine | undefined,
): CurriculumPedagogicalSpine | undefined {
	if (!raw) return undefined;
	const out: {
		authorLens?: string;
		keyDerivations?: string[];
		commonPitfalls?: string[];
		notationConventions?: string;
		teachingNotes?: string;
	} = {};
	if (raw.authorLens?.trim()) out.authorLens = raw.authorLens.trim().slice(0, 400);
	if (raw.keyDerivations?.length) {
		const clean = raw.keyDerivations.map((s) => s.trim().slice(0, 200)).filter(Boolean).slice(0, 8);
		if (clean.length > 0) out.keyDerivations = clean;
	}
	if (raw.commonPitfalls?.length) {
		const clean = raw.commonPitfalls.map((s) => s.trim().slice(0, 200)).filter(Boolean).slice(0, 8);
		if (clean.length > 0) out.commonPitfalls = clean;
	}
	if (raw.notationConventions?.trim()) out.notationConventions = raw.notationConventions.trim().slice(0, 300);
	if (raw.teachingNotes?.trim()) out.teachingNotes = raw.teachingNotes.trim().slice(0, 1_200);
	return Object.keys(out).length > 0 ? out : undefined;
}

export function validateAndCanonicalizeSkyNodeIds(
	unitSlug: string,
	rawIds: readonly string[] | undefined,
): { canonicalIds: string[]; errors: string[] } {
	if (!rawIds || rawIds.length === 0) return { canonicalIds: [], errors: [] };
	const derived = getCachedDerivedGraph(stores.graphStore);
	const canonicalIds: string[] = [];
	const seen = new Set<string>();
	const errors: string[] = [];

	for (const raw of rawIds) {
		const trimmed = stripSkyCitationWrapper(raw);
		if (!trimmed) continue;
		const canonical = stores.graphStore.resolveCanonicalNodeId?.(trimmed) ?? trimmed;
		if (!derived.byId.has(canonical)) {
			errors.push(
				`Unit "${unitSlug}" references unknown Sky node "${trimmed}". Use exact Sky idea IDs returned by sky_search or sky_inspect.`,
			);
			continue;
		}
		if (!seen.has(canonical)) {
			seen.add(canonical);
			canonicalIds.push(canonical);
		}
	}
	return { canonicalIds, errors };
}

export function validateSourceAnchors(
	unitSlug: string,
	anchors: readonly CurriculumSourceAnchor[] | undefined,
	attachedSources: readonly CurriculumSourceAttachment[],
): string[] {
	if (!anchors || anchors.length === 0) return [];
	const errors: string[] = [];
	const sourceById = new Map(attachedSources.map((a) => [a.source.id, a.source]));

	for (const anchor of anchors) {
		const cleanSourceId = stripSourceCitationWrapper(anchor.sourceId);
		const src = sourceById.get(cleanSourceId);
		if (!src) {
			const validIds = [...sourceById.keys()].join(", ") || "(none attached)";
			errors.push(
				`Unit "${unitSlug}" anchor references unknown sourceId "${anchor.sourceId}". Attached sourceIds: ${validIds}.`,
			);
			continue;
		}
		if (src.format === "folder" && anchor.filePath) {
			const norm = anchor.filePath.trim().replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
			const manifest = src.sourceMeta?.fileManifest ?? [];
			const found = manifest.some((f) => f.relPath.replace(/\\/g, "/").toLowerCase() === norm);
			if (!found) {
				errors.push(
					`Unit "${unitSlug}" anchor references nonexistent filePath "${anchor.filePath}" in folder "${src.title}" (${src.id}).`,
				);
			}
		}
		if (
			typeof src.pageCount === "number" &&
			src.pageCount > 0 &&
			anchor.pageStart !== undefined &&
			anchor.pageStart > src.pageCount
		) {
			errors.push(
				`Unit "${unitSlug}" anchor pageStart=${anchor.pageStart} exceeds "${src.title}" page count (valid range: 1-${src.pageCount}).`,
			);
		}
		if (
			typeof src.pageCount === "number" &&
			src.pageCount > 0 &&
			anchor.pageEnd !== undefined &&
			anchor.pageEnd > src.pageCount
		) {
			errors.push(
				`Unit "${unitSlug}" anchor pageEnd=${anchor.pageEnd} exceeds "${src.title}" page count (valid range: 1-${src.pageCount}).`,
			);
		}
		if (anchor.sectionId) {
			const sections = listAllCorpusSections(src.id);
			if (sections.length > 0 && !sections.some((s) => s.sectionId === anchor.sectionId)) {
				errors.push(
					`Unit "${unitSlug}" anchor references unknown sectionId "${anchor.sectionId}" in "${src.title}".`,
				);
			}
		}
	}
	return errors;
}

function resolveProblemObjectiveIds(
	unitSlug: string,
	raw: CurriculumProblemInput,
	unitObjectives: readonly { id: string }[] | undefined,
): { objectiveIds: string[]; errors: string[] } {
	const errors: string[] = [];
	const resolved: string[] = [];
	const seen = new Set<string>();
	const knownIds = unitObjectives ? new Set(unitObjectives.map((o) => o.id)) : null;

	for (const rawId of raw.objectiveIds ?? []) {
		const id = rawId.trim();
		if (!id) continue;
		if (knownIds && knownIds.size > 0 && !knownIds.has(id)) {
			errors.push(
				`Unit "${unitSlug}" problem references unknown objectiveId "${id}". Valid objectiveIds: ${[...knownIds].join(", ")}.`,
			);
			continue;
		}
		if (!seen.has(id)) {
			seen.add(id);
			resolved.push(id);
		}
	}

	if (raw.objectiveIndices && raw.objectiveIndices.length > 0) {
		if (!unitObjectives || unitObjectives.length === 0) {
			errors.push(`Unit "${unitSlug}" problem supplied objectiveIndices but the unit has no objectives.`);
		} else {
			for (const idx of raw.objectiveIndices) {
				if (!Number.isInteger(idx) || idx < 1 || idx > unitObjectives.length) {
					errors.push(
						`Unit "${unitSlug}" problem objectiveIndex ${idx} is out of range (valid 1-based indices: 1..${unitObjectives.length}).`,
					);
					continue;
				}
				const targetId = unitObjectives[idx - 1]!.id;
				if (!seen.has(targetId)) {
					seen.add(targetId);
					resolved.push(targetId);
				}
			}
		}
	}

	return { objectiveIds: resolved, errors };
}

export function hydrateUnitProblemInputs(params: {
	curriculumId: string;
	unitId: string;
	unitSlug: string;
	problems: readonly CurriculumProblemInput[] | undefined;
	unitObjectives?: readonly { id: string }[];
	attachedSources: readonly CurriculumSourceAttachment[];
	nowIso: string;
}): { problems: CurriculumProblem[]; errors: string[] } {
	const { curriculumId, unitId, unitSlug, problems, unitObjectives, attachedSources, nowIso } = params;
	if (!problems || problems.length === 0) return { problems: [], errors: [] };
	if (problems.length > 25) {
		return { problems: [], errors: [`Unit "${unitSlug}" supports at most 25 banked problems.`] };
	}

	const attachedSourceIds = new Set(attachedSources.map((s) => s.source.id));
	const corpusProbIds = problems
		.map((p) => p.corpusProblemId?.trim())
		.filter((id): id is string => Boolean(id));
	const corpusProbMap = getExtractedProblemsByIds(corpusProbIds);

	const errors: string[] = [];
	const hydrated: CurriculumProblem[] = [];

	problems.forEach((raw, idx) => {
		const cleanAnchor = raw.sourceAnchor
			? { ...raw.sourceAnchor, sourceId: stripSourceCitationWrapper(raw.sourceAnchor.sourceId) }
			: undefined;
		if (cleanAnchor) {
			errors.push(...validateSourceAnchors(unitSlug, [cleanAnchor], attachedSources));
		}
		const objRes = resolveProblemObjectiveIds(unitSlug, raw, unitObjectives);
		errors.push(...objRes.errors);

		const corpusId = raw.corpusProblemId?.trim() || null;
		if (corpusId) {
			const cprob = corpusProbMap.get(corpusId);
			if (!cprob) {
				errors.push(
					`Unit "${unitSlug}" problem references unknown corpusProblemId "${corpusId}". Call read_material(action='problems') for valid IDs.`,
				);
				return;
			}
			if (!attachedSourceIds.has(cprob.corpusSourceId)) {
				errors.push(
					`Unit "${unitSlug}" problem corpusProblemId "${corpusId}" belongs to a source not attached to this curriculum.`,
				);
				return;
			}
			const derivedAnchor: CurriculumSourceAnchor = cleanAnchor ?? {
				sourceId: cprob.corpusSourceId,
				...(cprob.filePath ? { filePath: cprob.filePath } : {}),
				...(cprob.sectionId ? { sectionId: cprob.sectionId } : {}),
				...(cprob.pageStart !== null ? { pageStart: cprob.pageStart } : {}),
				...(cprob.pageEnd !== null ? { pageEnd: cprob.pageEnd } : {}),
				...(cprob.chunkStart !== null ? { chunkStart: cprob.chunkStart } : {}),
				...(cprob.chunkEnd !== null ? { chunkEnd: cprob.chunkEnd } : {}),
				kind: cprob.kind === "worked-example" ? "worked-example" : "problem-set",
			};
			hydrated.push({
				id: raw.id?.trim() || `uprob_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
				curriculumId,
				unitId,
				origin: "banked",
				kind: raw.kind ?? cprob.kind,
				label: (raw.label ?? cprob.label).trim(),
				title: (raw.title ?? cprob.title).trim(),
				statement: (raw.statement ?? cprob.fullStatement ?? cprob.gist).trim(),
				mode: raw.mode ?? "recall",
				difficulty: raw.difficulty ?? cprob.difficultyHint ?? null,
				usageHint: raw.usageHint ?? (cprob.kind === "worked-example" ? "lesson" : "either"),
				modelSolution: (raw.modelSolution ?? "").trim(),
				sourceId: cprob.corpusSourceId,
				corpusProblemId: cprob.id,
				sourceAnchor: derivedAnchor,
				objectiveIds: objRes.objectiveIds,
				orderIndex: idx,
				usedInLesson: false,
				attemptsCount: 0,
				solvedCleanCount: 0,
				lastOutcome: null,
				lastRung: null,
				lastMissClass: null,
				lastAttemptedAt: null,
				createdAt: nowIso,
				updatedAt: nowIso,
			});
			return;
		}

		// Inline problem binding path
		const title = (raw.title ?? "").trim();
		const statement = (raw.statement ?? "").trim();
		if (!title || !statement) {
			errors.push(
				`Unit "${unitSlug}" inline problem #${idx + 1} must provide either corpusProblemId OR both non-empty title and statement.`,
			);
			return;
		}
		const rawInlineLabel = (raw.label ?? "").trim();
		const resolvedInlineLabel = rawInlineLabel || (extractAuthorLabelFromTitle(title) ?? "");
		hydrated.push({
			id: raw.id?.trim() || `uprob_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
			curriculumId,
			unitId,
			origin: "banked",
			kind: raw.kind ?? "problem",
			label: resolvedInlineLabel,
			title,
			statement,
			mode: raw.mode ?? "recall",
			difficulty: raw.difficulty ?? null,
			usageHint: raw.usageHint ?? "either",
			modelSolution: (raw.modelSolution ?? "").trim(),
			sourceId: cleanAnchor?.sourceId ?? null,
			corpusProblemId: null,
			...(cleanAnchor ? { sourceAnchor: cleanAnchor } : {}),
			objectiveIds: objRes.objectiveIds,
			orderIndex: idx,
			usedInLesson: false,
			attemptsCount: 0,
			solvedCleanCount: 0,
			lastOutcome: null,
			lastRung: null,
			lastMissClass: null,
			lastAttemptedAt: null,
			createdAt: nowIso,
			updatedAt: nowIso,
		});
	});

	return { problems: hydrated, errors };
}

/** Validate anchors and hydrate problem mutations across patch operations. */
export function buildPatchProblemMutations(params: {
	curriculumId: string;
	operations: readonly CurriculumPatchOp[];
	simulatedUnits: readonly CurriculumUnit[];
	attachedSources: readonly CurriculumSourceAttachment[];
	nowIso: string;
}): { mutations: CommitPatchProblemMutation[]; errors: string[] } {
	const unitBySlug = new Map(params.simulatedUnits.map((u) => [u.slug, u]));
	const errors: string[] = [];
	const mutations: CommitPatchProblemMutation[] = [];

	for (const op of params.operations) {
		if (op.op === "add_unit" || op.op === "update_unit") {
			if (op.sourceAnchors) {
				errors.push(...validateSourceAnchors(op.slug, op.sourceAnchors, params.attachedSources));
			}
		}
		if (op.op === "add_unit" && op.problems?.length) {
			const unit = unitBySlug.get(op.slug.trim().toLowerCase());
			if (!unit) continue;
			const hydrated = hydrateUnitProblemInputs({
				curriculumId: params.curriculumId,
				unitId: unit.id,
				unitSlug: unit.slug,
				problems: op.problems,
				unitObjectives: unit.objectives,
				attachedSources: params.attachedSources,
				nowIso: params.nowIso,
			});
			errors.push(...hydrated.errors);
			if (hydrated.problems.length > 0) {
				mutations.push({ unitId: unit.id, upsert: hydrated.problems, replaceAll: true });
			}
		} else if (op.op === "upsert_unit_problems") {
			const unit = unitBySlug.get(op.slug.trim().toLowerCase());
			if (!unit) continue;
			const hydrated = hydrateUnitProblemInputs({
				curriculumId: params.curriculumId,
				unitId: unit.id,
				unitSlug: unit.slug,
				problems: op.problems,
				unitObjectives: unit.objectives,
				attachedSources: params.attachedSources,
				nowIso: params.nowIso,
			});
			errors.push(...hydrated.errors);
			if (hydrated.problems.length > 0) {
				mutations.push({
					unitId: unit.id,
					upsert: hydrated.problems,
					replaceAll: op.replaceAll === true,
				});
			}
		} else if (op.op === "remove_unit_problems") {
			const unit = unitBySlug.get(op.slug.trim().toLowerCase());
			if (!unit) continue;
			mutations.push({ unitId: unit.id, removeProblemIds: op.problemIds });
		}
	}

	return { mutations, errors };
}
