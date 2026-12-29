/**
 * Pure KV-Cache-Safe Living Room Sync Engine (`Workstream 3 — Pillar 1`).
 *
 * Computes deterministic watermarks over curriculum, unit, problem-bank,
 * source, and sibling-progress state and emits bounded (`<= 1,600` chars)
 * append-only `curriculum-delta` markers ONLY when external state changed.
 *
 * Zero Node/IO imports — browser-safe and testable in complete isolation.
 */
import type {
	CurriculumProblem,
	CurriculumSnapshot,
	CurriculumSourceAnchor,
	CurriculumUnit,
	UnitStatus,
} from "./contracts/curriculum.ts";
import type { CompactionDetails } from "./compaction.ts";
import { computeUnitDisplayCoords } from "./curriculum-layout.ts";
import type {
	CurriculumContextMarkerDetails,
	CurriculumDeltaArea,
	CurriculumDeltaMarkerDetails,
	CurriculumSyncWatermark,
	LhMarkerMessage,
	LhMessage,
} from "./native-message-constructors.ts";

export const CURRICULUM_DELTA_MAX_CHARS = 1_600;
const LEGACY_SOURCES_FINGERPRINT = "__legacy__";

// ─── Pure Browser-Safe SHA-256 (12-char short digest) ────────────────────────

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(str: string): Uint8Array {
	if (typeof TextEncoder !== "undefined") {
		return new TextEncoder().encode(str);
	}
	const out: number[] = [];
	for (let i = 0; i < str.length; i++) {
		const c = str.charCodeAt(i);
		if (c < 0x80) out.push(c);
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
	}
	return new Uint8Array(out);
}

export function sha256Short(input: string): string {
	const bytes = utf8Bytes(input);
	const bitLen = bytes.length * 8;
	const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
	const buf = new Uint8Array(paddedLen);
	buf.set(bytes);
	buf[bytes.length] = 0x80;
	const view = new DataView(buf.buffer);
	view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
	view.setUint32(paddedLen - 4, bitLen >>> 0, false);

	let h0 = 0x6a09e667;
	let h1 = 0xbb67ae85;
	let h2 = 0x3c6ef372;
	let h3 = 0xa54ff53a;
	let h4 = 0x510e527f;
	let h5 = 0x9b05688c;
	let h6 = 0x1f83d9ab;
	let h7 = 0x5be0cd19;

	const w = new Uint32Array(64);
	for (let offset = 0; offset < paddedLen; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = ((w[i - 15]! >>> 7) | (w[i - 15]! << 25)) ^ ((w[i - 15]! >>> 18) | (w[i - 15]! << 14)) ^ (w[i - 15]! >>> 3);
			const s1 = ((w[i - 2]! >>> 17) | (w[i - 2]! << 15)) ^ ((w[i - 2]! >>> 19) | (w[i - 2]! << 13)) ^ (w[i - 2]! >>> 10);
			w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
		}
		let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
		for (let i = 0; i < 64; i++) {
			const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
			const ch = (e & f) ^ (~e & g);
			const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
			const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) >>> 0;
			h = g; g = f; f = e; e = (d + temp1) >>> 0;
			d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
		}
		h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
	}
	const hex =
		h0.toString(16).padStart(8, "0") +
		h1.toString(16).padStart(8, "0");
	return hex.slice(0, 12);
}

// ─── Contracts ───────────────────────────────────────────────────────────────

export interface CurriculumSourceSyncState {
	readonly sourceId: string;
	readonly title: string;
	readonly contextMode: string;
	readonly contentFp: string | null;
	readonly compileStatus: string;
	readonly extractedProblemCount: number;
	readonly transcribedPageCount: number;
}

export interface SiblingProgressSyncState {
	readonly unitSlug: string;
	readonly stepCode: string;
	readonly status: UnitStatus;
	readonly objectivesDemonstrated: number;
	readonly objectivesTotal: number;
	readonly gapsCount: number;
	readonly detailLine?: string;
}

export interface BuildCurriculumWatermarkInput {
	readonly role: "architect" | "lesson" | "practice" | "skip_challenge";
	readonly currentChatId?: string;
	readonly snapshot: CurriculumSnapshot;
	readonly unit?: CurriculumUnit | null;
	readonly unitProblems?: readonly CurriculumProblem[];
	readonly sourcesState: readonly CurriculumSourceSyncState[];
	readonly siblingProgress?: readonly SiblingProgressSyncState[];
}

export interface ComputeCurriculumDeltaInput extends BuildCurriculumWatermarkInput {
	readonly previous: CurriculumSyncWatermark | null;
	readonly latestRevisionSummary?: string | null;
	readonly skyNodeNames?: Readonly<Record<string, string>>;
}

export interface ComputedCurriculumDelta {
	readonly content: string;
	readonly details: CurriculumDeltaMarkerDetails;
}

// ─── Watermark Reading & Building ────────────────────────────────────────────

function isValidWatermark(value: unknown): value is CurriculumSyncWatermark {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.curriculumRevision === "number" && typeof rec.sourcesFingerprint === "string";
}

export function isLegacySynthesizedWatermark(watermark: CurriculumSyncWatermark | null | undefined): boolean {
	return watermark?.sourcesFingerprint === LEGACY_SOURCES_FINGERPRINT;
}

/**
 * Scan backward from the tail of `messages` for the newest authoritative
 * `CurriculumSyncWatermark` (from `curriculum-delta`, compaction
 * `refreshedCurriculumContext`, or `curriculum-context`), falling back cleanly
 * to a minimal revision-only watermark on pre-WS-3 records.
 */
export function latestCurriculumWatermark(messages: readonly LhMessage[]): CurriculumSyncWatermark | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (!m || m.role !== "custom") continue;
		const marker = m as LhMarkerMessage;
		if (marker.customType === "curriculum-delta") {
			const det = marker.details as Partial<CurriculumDeltaMarkerDetails> | null | undefined;
			if (isValidWatermark(det?.watermark)) return det.watermark;
		} else if (marker.customType === "compaction") {
			const det = marker.details as Partial<CompactionDetails> | null | undefined;
			const refreshed = det?.refreshedCurriculumContext?.details?.watermark;
			if (isValidWatermark(refreshed)) return refreshed;
		} else if (marker.customType === "curriculum-context") {
			const det = marker.details as Partial<CurriculumContextMarkerDetails> | null | undefined;
			if (isValidWatermark(det?.watermark)) return det.watermark;
			if (typeof det?.revision === "number" && Number.isFinite(det.revision)) {
				return {
					curriculumRevision: det.revision,
					sourcesFingerprint: LEGACY_SOURCES_FINGERPRINT,
				};
			}
		}
	}
	return null;
}

function canonicalSourcesFingerprint(sources: readonly CurriculumSourceSyncState[]): string {
	const sorted = [...sources]
		.filter((s) => s.contextMode !== "off")
		.sort((a, b) => a.sourceId.localeCompare(b.sourceId))
		.map((s) => ({
			id: s.sourceId,
			mode: s.contextMode,
			fp: s.contentFp ?? "",
			cs: s.compileStatus,
			pc: s.extractedProblemCount,
			vp: s.transcribedPageCount,
		}));
	return sha256Short(JSON.stringify(sorted));
}

function canonicalUnitFingerprint(unit: CurriculumUnit): string {
	// Deliberately excludes self-mutated runtime progress (`status`, `objectives[].status`,
	// `diagnosticState`) so a room's own post-turn sync never triggers spurious self-deltas.
	const payload = {
		title: unit.title,
		summary: unit.summary,
		objectives: unit.objectives.map((o) => ({ id: o.id, text: o.text })),
		spine: unit.pedagogicalSpine ?? null,
		anchors: unit.sourceAnchors ?? [],
		notes: unit.learnerNotes,
		sky: [...unit.skyNodeIds].sort(),
	};
	return sha256Short(JSON.stringify(payload));
}

function canonicalProblemBankFingerprint(
	problems: readonly CurriculumProblem[],
	role: BuildCurriculumWatermarkInput["role"],
): string {
	const includeUsedInLesson = role === "practice" || role === "skip_challenge";
	const includePracticeTelemetry = role === "lesson";
	const sorted = [...problems]
		.sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id))
		.map((p) => ({
			id: p.id,
			label: p.label,
			title: p.title,
			statement: p.statement,
			usageHint: p.usageHint,
			difficulty: p.difficulty,
			objectiveIds: [...p.objectiveIds].sort(),
			...(includeUsedInLesson ? { usedInLesson: p.usedInLesson } : {}),
			...(includePracticeTelemetry
				? {
						attemptsCount: p.attemptsCount,
						solvedCleanCount: p.solvedCleanCount,
						lastOutcome: p.lastOutcome,
					}
				: {}),
		}));
	return sha256Short(JSON.stringify(sorted));
}

function canonicalArchitectProgressFingerprint(
	units: readonly CurriculumUnit[],
	siblingProgress: readonly SiblingProgressSyncState[],
): string {
	const progressBySlug = new Map(siblingProgress.map((p) => [p.unitSlug, p]));
	const sorted = [...units]
		.sort((a, b) => a.slug.localeCompare(b.slug))
		.map((u) => {
			const p = progressBySlug.get(u.slug);
			return {
				slug: u.slug,
				status: u.status,
				done: p?.objectivesDemonstrated ?? u.objectives.filter((o) => o.status === "demonstrated").length,
				gaps: p?.gapsCount ?? u.objectives.filter((o) => o.status === "gap").length,
				notesSha: u.learnerNotes.trim() ? sha256Short(u.learnerNotes.trim()) : "",
			};
		});
	return sha256Short(JSON.stringify(sorted));
}

export function buildCurriculumWatermark(input: BuildCurriculumWatermarkInput): CurriculumSyncWatermark {
	const { role, snapshot, unit, unitProblems = [], sourcesState, siblingProgress = [] } = input;
	const activeSources = sourcesState
		.filter((s) => s.contextMode !== "off")
		.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
	const sourcesFingerprint = canonicalSourcesFingerprint(activeSources);

	if (role === "architect") {
		const unitStatusBySlug: Record<string, UnitStatus> = {};
		const unitNotesShaBySlug: Record<string, string> = {};
		for (const u of snapshot.units) {
			unitStatusBySlug[u.slug] = u.status;
			unitNotesShaBySlug[u.slug] = u.learnerNotes.trim() ? sha256Short(u.learnerNotes.trim()) : "";
		}
		return {
			curriculumRevision: snapshot.curriculum.currentRevision,
			sourcesFingerprint,
			siblingProgressFingerprint: canonicalArchitectProgressFingerprint(snapshot.units, siblingProgress),
			baseline: {
				sourceIds: activeSources.map((s) => s.sourceId),
				compiledSourceIds: activeSources.filter((s) => s.compileStatus === "ready").map((s) => s.sourceId),
				unitStatusBySlug,
				unitNotesShaBySlug,
			},
		};
	}

	const objectiveTextsById: Record<string, string> = {};
	for (const o of unit?.objectives ?? []) objectiveTextsById[o.id] = o.text;
	const problemLabelsById: Record<string, string> = {};
	for (const p of unitProblems) {
		problemLabelsById[p.id] = p.label ? `${p.label} — ${p.title}` : p.title;
	}
	// Hash sibling detail lines (never this room's own unit.status) so open Lessons and
	// Practice sittings receive symmetrical sibling deltas with zero self-deltas.
	const siblingProgressFingerprint =
		siblingProgress.length > 0
			? sha256Short(
					JSON.stringify(
						siblingProgress.map((p) => ({
							slug: p.unitSlug,
							detail: p.detailLine ?? "",
						})),
					),
				)
			: undefined;

	return {
		curriculumRevision: snapshot.curriculum.currentRevision,
		...(unit ? { unitFingerprint: canonicalUnitFingerprint(unit) } : {}),
		problemBankFingerprint: canonicalProblemBankFingerprint(unitProblems, role),
		sourcesFingerprint,
		...(siblingProgressFingerprint ? { siblingProgressFingerprint } : {}),
		baseline: {
			...(unit ? { unitStatus: unit.status } : {}),
			objectiveIds: (unit?.objectives ?? []).map((o) => o.id),
			objectiveTextsById,
			problemIds: unitProblems.map((p) => p.id),
			problemLabelsById,
			workedProblemIds: unitProblems.filter((p) => p.usedInLesson).map((p) => p.id),
			solvedProblemIds: unitProblems.filter((p) => p.solvedCleanCount > 0).map((p) => p.id),
			attemptedProblemIds: unitProblems.filter((p) => p.attemptsCount > 0).map((p) => p.id),
			sourceIds: activeSources.map((s) => s.sourceId),
			compiledSourceIds: activeSources.filter((s) => s.compileStatus === "ready").map((s) => s.sourceId),
			learnerNotesSha: unit?.learnerNotes.trim() ? sha256Short(unit.learnerNotes.trim()) : "",
			skyNodeIds: unit ? [...unit.skyNodeIds] : [],
		},
	};
}

// ─── Diff Formatting ─────────────────────────────────────────────────────────

function formatAnchorShort(a: CurriculumSourceAnchor): string {
	const suffix =
		a.pageStart !== undefined
			? a.pageEnd && a.pageEnd !== a.pageStart
				? `#p${a.pageStart}-${a.pageEnd}`
				: `#p${a.pageStart}`
			: a.chunkStart !== undefined
				? `#c${a.chunkStart}`
				: "";
	const loc = [a.filePath, a.section, a.kind ? `[${a.kind}]` : ""].filter(Boolean).join(", ");
	return `[source:${a.sourceId}${suffix}]${loc ? ` ${loc}` : ""}`;
}

function clampDeltaText(lines: readonly string[], overflowPointer: string): string {
	const joined = lines.join("\n");
	if (joined.length <= CURRICULUM_DELTA_MAX_CHARS) return joined;

	const budget = CURRICULUM_DELTA_MAX_CHARS - overflowPointer.length - 1;
	if (budget <= 0) return overflowPointer.slice(0, CURRICULUM_DELTA_MAX_CHARS);

	const kept: string[] = [];
	let used = 0;
	for (const line of lines) {
		const sep = kept.length > 0 ? 1 : 0;
		if (used + sep + line.length <= budget) {
			kept.push(line);
			used += sep + line.length;
		} else {
			const remaining = budget - used - sep;
			if (kept.length === 0 && remaining > 12) {
				kept.push(line.slice(0, remaining - 1) + "…");
			}
			break;
		}
	}
	kept.push(overflowPointer);
	return kept.join("\n");
}

/**
 * Compute a bounded (`<= 1,600` chars) `curriculum-delta` update against the
 * room's last watermark. Returns `null` when nothing externally relevant changed.
 */
export function computeCurriculumDelta(input: ComputeCurriculumDeltaInput): ComputedCurriculumDelta | null {
	const {
		role,
		previous,
		snapshot,
		unit,
		unitProblems = [],
		sourcesState,
		siblingProgress = [],
		latestRevisionSummary,
		skyNodeNames,
	} = input;

	const next = buildCurriculumWatermark(input);

	// Fast path: identical fingerprints → 0 bytes appended, 100% KV-cache hit.
	if (previous) {
		if (isLegacySynthesizedWatermark(previous)) {
			if (previous.curriculumRevision === next.curriculumRevision) return null;
		} else if (
			previous.curriculumRevision === next.curriculumRevision &&
			previous.unitFingerprint === next.unitFingerprint &&
			previous.problemBankFingerprint === next.problemBankFingerprint &&
			previous.sourcesFingerprint === next.sourcesFingerprint &&
			previous.siblingProgressFingerprint === next.siblingProgressFingerprint
		) {
			return null;
		}
	}

	const coords = computeUnitDisplayCoords(snapshot.curriculum.milestones, snapshot.units);
	const unitCoord = unit ? coords.get(unit.id) : undefined;
	const changedAreas = new Set<CurriculumDeltaArea>();
	const lines: string[] = [];
	const fromRev = previous?.curriculumRevision ?? snapshot.curriculum.currentRevision;
	const toRev = next.curriculumRevision;
	const prevBase = previous?.baseline;
	const activeSources = sourcesState.filter((s) => s.contextMode !== "off");

	if (role === "architect") {
		lines.push(`[Curriculum update — rev ${toRev}]`);
		if (toRev !== fromRev) {
			changedAreas.add("patch");
			lines.push(
				`Structural revision advanced (${fromRev} -> ${toRev})${latestRevisionSummary ? `: ${latestRevisionSummary}` : ""}.`,
			);
		}

		// Unit progress transitions
		const prevStatusMap = prevBase?.unitStatusBySlug ?? {};
		const progressBySlug = new Map(siblingProgress.map((p) => [p.unitSlug, p]));
		const progressLines: string[] = [];
		for (const u of snapshot.units) {
			const prevSt = prevStatusMap[u.slug];
			const p = progressBySlug.get(u.slug);
			const coord = coords.get(u.id);
			const codeTag = coord ? `[${coord.stepCode}] ` : "";
			if (prevSt && prevSt !== u.status) {
				const done = p?.objectivesDemonstrated ?? u.objectives.filter((o) => o.status === "demonstrated").length;
				const total = p?.objectivesTotal ?? u.objectives.length;
				const gaps = p?.gapsCount ?? u.objectives.filter((o) => o.status === "gap").length;
				const extra = p?.detailLine ? ` · ${p.detailLine}` : "";
				progressLines.push(
					`- ${codeTag}${u.slug}: ${prevSt} -> ${u.status} (${done}/${total} obj${gaps ? `, ${gaps} gap` : ""}${extra})`,
				);
			}
		}
		if (progressLines.length > 0) {
			changedAreas.add("progress");
			lines.push("Step progress updates:", ...progressLines);
		}

		// Unit learnerNotes updates across the curriculum
		const prevNotesMap = prevBase?.unitNotesShaBySlug ?? {};
		const nextNotesMap = next.baseline?.unitNotesShaBySlug ?? {};
		const noteLines: string[] = [];
		for (const u of snapshot.units) {
			const prevSha = prevNotesMap[u.slug] ?? "";
			const nextSha = nextNotesMap[u.slug] ?? "";
			if (prevSha !== nextSha) {
				const coord = coords.get(u.id);
				const codeTag = coord ? `[${coord.stepCode}] ` : "";
				const preview = u.learnerNotes.trim();
				noteLines.push(
					preview
						? `- ${codeTag}${u.slug}: "${preview.slice(0, 180)}${preview.length > 180 ? "…" : ""}"`
						: `- ${codeTag}${u.slug}: (learner notes cleared)`,
				);
			}
		}
		if (noteLines.length > 0) {
			changedAreas.add("notes");
			lines.push("Updated learner notes:", ...noteLines);
		}
	} else if (unit) {
		const codeLabel = unitCoord ? `[${unitCoord.stepCode}] ` : "";
		lines.push(`[Curriculum update — ${codeLabel}"${unit.title}" (rev ${toRev})]`);
		if (toRev !== fromRev) {
			changedAreas.add("patch");
			lines.push(
				`Curriculum patch committed (rev ${fromRev} -> ${toRev})${latestRevisionSummary ? `: ${latestRevisionSummary}` : ""}.`,
			);
		}

		// Objectives diff
		const prevObjMap = prevBase?.objectiveTextsById;
		if (prevObjMap) {
			const objLines: string[] = [];
			const nextIds = new Set(unit.objectives.map((o) => o.id));
			for (const o of unit.objectives) {
				const prevText = prevObjMap[o.id];
				if (prevText === undefined) {
					objLines.push(`- Added objective [${o.id}] (${o.status}): ${o.text}`);
				} else if (prevText !== o.text) {
					objLines.push(`- Reworded objective [${o.id}] (${o.status}): ${o.text}`);
				}
			}
			for (const oldId of Object.keys(prevObjMap)) {
				if (!nextIds.has(oldId)) {
					objLines.push(`- Removed objective [${oldId}]`);
				}
			}
			if (objLines.length > 0) {
				changedAreas.add("objectives");
				lines.push("Objectives updated:", ...objLines);
			}
		}

		// Problem bank diff
		if (previous?.problemBankFingerprint !== next.problemBankFingerprint) {
			changedAreas.add("problems");
			const prevProbIds = new Set(prevBase?.problemIds ?? []);
			const prevWorkedIds = new Set(prevBase?.workedProblemIds ?? []);
			const prevSolvedIds = new Set(prevBase?.solvedProblemIds ?? []);
			const prevAttemptedIds = new Set(prevBase?.attemptedProblemIds ?? []);
			const nextProbIds = new Set(unitProblems.map((p) => p.id));
			const probLines: string[] = [];
			for (const p of unitProblems) {
				const label = p.label ? `${p.label} — ${p.title}` : p.title;
				if (!prevProbIds.has(p.id)) {
					probLines.push(`- Added banked problem [${p.id}] ${label} (${p.usageHint})`);
				} else if ((role === "practice" || role === "skip_challenge") && p.usedInLesson && !prevWorkedIds.has(p.id)) {
					probLines.push(`- Already worked in Lesson: [${p.id}] ${label} (avoid verbatim reuse in Practice)`);
				} else if (role === "lesson" && p.solvedCleanCount > 0 && !prevSolvedIds.has(p.id)) {
					probLines.push(`- Solved in sibling Practice: [${p.id}] ${label}`);
				} else if (role === "lesson" && p.attemptsCount > 0 && !prevAttemptedIds.has(p.id)) {
					probLines.push(
						`- Attempted in sibling Practice: [${p.id}] ${label} (${p.lastOutcome ?? "in progress"})`,
					);
				}
			}
			for (const oldId of prevProbIds) {
				if (!nextProbIds.has(oldId)) {
					const oldLabel = prevBase?.problemLabelsById?.[oldId] ?? oldId;
					probLines.push(`- Removed banked problem [${oldId}] ${oldLabel}`);
				}
			}
			if (probLines.length === 0 && unitProblems.length > 0) {
				probLines.push(`- Banked problem inventory updated (${unitProblems.length} problem(s) total).`);
			}
			if (probLines.length > 0) {
				lines.push("Problem bank updates:", ...probLines);
			}
		}

		// Learner notes diff
		const prevNotesSha = prevBase?.learnerNotesSha ?? "";
		const nextNotesSha = next.baseline?.learnerNotesSha ?? "";
		if (prevBase && prevNotesSha !== nextNotesSha) {
			changedAreas.add("notes");
			const trimmed = unit.learnerNotes.trim();
			lines.push(
				trimmed
					? `Learner notes updated: ${trimmed.slice(0, 320)}${trimmed.length > 320 ? "…" : ""}`
					: "Learner notes cleared.",
			);
		}

		// Linked Sky stars diff
		if (prevBase?.skyNodeIds) {
			const prevSky = new Set(prevBase.skyNodeIds);
			const addedSky = unit.skyNodeIds.filter((id) => !prevSky.has(id));
			if (addedSky.length > 0) {
				changedAreas.add("sky");
				const formatted = addedSky
					.slice(0, 8)
					.map((id) => {
						const name = skyNodeNames?.[id] ?? snapshot.skyNodeNames?.[id];
						return name ? `[sky:${id}] ${name}` : `[sky:${id}]`;
					})
					.join(", ");
				lines.push(`Newly linked Sky stars: ${formatted}${addedSky.length > 8 ? ` (+${addedSky.length - 8} more)` : ""}`);
			}
		}

		// Spine / anchors / metadata update when unitFingerprint changed beyond objectives/notes/sky
		if (
			previous &&
			!isLegacySynthesizedWatermark(previous) &&
			previous.unitFingerprint !== next.unitFingerprint &&
			!changedAreas.has("objectives") &&
			!changedAreas.has("notes") &&
			!changedAreas.has("sky")
		) {
			changedAreas.add("spine");
			if (unit.pedagogicalSpine?.teachingNotes) {
				lines.push(`Updated teaching notes: ${unit.pedagogicalSpine.teachingNotes.slice(0, 260)}`);
			} else if (unit.pedagogicalSpine?.authorLens) {
				lines.push(`Updated pedagogical spine: ${unit.pedagogicalSpine.authorLens.slice(0, 240)}`);
			}
			if (unit.sourceAnchors && unit.sourceAnchors.length > 0) {
				lines.push(
					`Updated source anchors: ${unit.sourceAnchors.slice(0, 4).map(formatAnchorShort).join("; ")}`,
				);
			}
		}

		// Symmetrical sibling sitting progress (Practice/Skip -> Lesson AND Lesson -> Practice/Skip)
		if (
			previous &&
			previous.siblingProgressFingerprint !== next.siblingProgressFingerprint &&
			siblingProgress.length > 0
		) {
			changedAreas.add("progress");
			const details = siblingProgress
				.filter((p) => p.detailLine)
				.map((p) => `- ${p.detailLine}`);
			if (details.length > 0) lines.push("Sibling sitting progress:", ...details);
		}
	}

	// Sources diff (shared across Architect and Unit rooms)
	if (!previous || previous.sourcesFingerprint !== next.sourcesFingerprint) {
		const prevSourceIds = new Set(prevBase?.sourceIds ?? []);
		const prevCompiledIds = new Set(prevBase?.compiledSourceIds ?? []);
		const nextSourceIds = new Set(activeSources.map((s) => s.sourceId));
		const sourceLines: string[] = [];

		for (const s of activeSources) {
			if (!prevSourceIds.has(s.sourceId)) {
				const bits = [
					s.compileStatus !== "not_needed" ? `index: ${s.compileStatus}` : "",
					s.extractedProblemCount > 0 ? `${s.extractedProblemCount} extracted problems` : "",
					s.transcribedPageCount > 0 ? `${s.transcribedPageCount} visual pp. transcribed` : "",
				]
					.filter(Boolean)
					.join(", ");
				sourceLines.push(`- Attached material [source:${s.sourceId}] "${s.title}"${bits ? ` (${bits})` : ""}`);
			} else if (s.compileStatus === "ready" && !prevCompiledIds.has(s.sourceId)) {
				sourceLines.push(
					`- Compiled guide ready for [source:${s.sourceId}] "${s.title}" (${s.extractedProblemCount} extracted problems — call read_material(action='overview' or 'problems'))`,
				);
			}
		}
		for (const oldId of prevSourceIds) {
			if (!nextSourceIds.has(oldId)) {
				sourceLines.push(`- Detached/muted material [source:${oldId}]`);
			}
		}
		if (sourceLines.length === 0 && previous && !isLegacySynthesizedWatermark(previous)) {
			sourceLines.push(
				`- Attached material content/index refreshed (${activeSources.map((s) => `[source:${s.sourceId}]`).join(", ") || "none"}).`,
			);
		}
		if (sourceLines.length > 0) {
			changedAreas.add("sources");
			lines.push("Material updates:", ...sourceLines);
		}
	}

	// Never emit a header-only empty delta marker.
	if (lines.length <= 1 || changedAreas.size === 0) {
		return null;
	}

	const pointer =
		role === "architect"
			? "… (call curriculum_inspect(scope='overview') or read_material for full details)"
			: `… (call curriculum_inspect(scope='unit', unitRef='${unitCoord?.stepCode ?? unit?.slug ?? ""}') or read_material for full details)`;

	const content = clampDeltaText(lines, pointer);
	return {
		content,
		details: {
			curriculumId: snapshot.curriculum.id,
			...(unit ? { unitId: unit.id } : {}),
			role,
			fromRevision: fromRev,
			toRevision: toRev,
			changedAreas: [...changedAreas],
			watermark: next,
		},
	};
}
