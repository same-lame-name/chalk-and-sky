"use client";

import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, ChevronRightIcon, TargetIcon } from "lucide-react";
import { BoardActivityRow } from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { Fold } from "@/components/fold";
import { Patch } from "@/components/board/patch";
import { Prompt } from "@/components/board/prompt";
import { notifyNavigationPending } from "@/components/navigation-pending";
import type { SittingSummaryRow } from "@/components/session-seed";
import { TeacherMark, TitleUnderline, type MarkKind } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import {
	isUnitCompletedStatus,
	resolvePracticeProblemHeading,
	resolveSettledDisclosure,
	type ArtifactPartProps,
	type UnitRoomSnapshot,
} from "@/src/core";

import { ThinkingBlock } from "@/components/thinking-block";
import { classifyPracticeThinkingLabel } from "@/components/room/plugin-board-summary";

/** The practice-thinking marker's details (native-messages.ts). */
export interface PracticeThinkingData {
	problemCallId: string;
	/** Legacy records (pre 2026-10-05) carry the old two-lane flag; ignored. */
	commit?: boolean;
	text: string;
	images?: readonly Readonly<import("@earendil-works/pi-ai").ImageContent>[];
	timestamp?: number;
}

export function ProblemCard({
	part,
}: {
	part: ArtifactPartProps["part"] & { pluginProblem?: { readonly label?: string } };
}) {
	const input = (part.input ?? {}) as { title?: unknown; statement?: string };
	const { title, body: statement } = resolvePracticeProblemHeading(input);
	const pluginLabel =
		part.pluginProblem && typeof part.pluginProblem.label === "string" && part.pluginProblem.label.trim()
			? part.pluginProblem.label.trim()
			: null;
	const framing = pluginLabel
		? `${pluginLabel} · I'll mark it when you hand it back.`
		: VOICE.practice.framingRecall;
	return (
		<Patch bleed={false} data-testid="problem-card" data-transcript-anchor="" className="lh-card-enter my-1">
			{title ? (
				<>
					<Prompt framing={framing}>
						<ClassroomText variant="inline">{title}</ClassroomText>
					</Prompt>
					<div className="lh-prose mt-3 border-t border-[var(--line)]/60 pt-3 text-[var(--chalk-soft)]">
						<ClassroomText className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
							{statement}
						</ClassroomText>
					</div>
				</>
			) : (
				<>
					<div className="lh-prose text-[var(--chalk)]">
						<ClassroomText className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
							{statement}
						</ClassroomText>
					</div>
					<p data-framing="" className="lh-aside mt-2 m-0">{framing}</p>
				</>
			)}
		</Patch>
	);
}

/** The teacher's mark per outcome (P7): shape + word, colour only helps. */
export function markForOutcome(outcome: string): { kind: MarkKind; shape: "tick" | "arrow"; word: string } {
	if (outcome === "solved") return { kind: "tick", shape: "tick", word: VOICE.marks.solved };
	if (outcome === "solvedWithHints") return { kind: "tick", shape: "tick", word: VOICE.marks.solvedWithHints };
	if (outcome === "surrendered") return { kind: "not-yet", shape: "arrow", word: VOICE.marks.notYet };
	return { kind: "set-aside", shape: "arrow", word: VOICE.marks.setAside };
}

/**
 * First sentence of the verdict or explanation: math-safe so we never split
 * or truncate inside `$...$`, `$$...$$`, `\(...\)`, or `\[...\]` spans.
 */
export function safeFirstSentence(text: string): string {
	const clean = text
		.trim()
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+/g, " ")
		.replace(/\n{3,}/g, "\n\n");
	let inInlineMath = false;
	let inDisplayMath = false;
	let inParenMath = false;
	let inBracketMath = false;
	const maxSoft = 220;

	for (let i = 0; i < clean.length; i++) {
		const ch = clean[i];
		const escaped = i > 0 && clean[i - 1] === "\\";

		if (ch === "\\" && !escaped && !inInlineMath && !inDisplayMath) {
			const next = clean[i + 1];
			if (next === "(" && !inBracketMath) {
				inParenMath = true;
				i++;
				continue;
			}
			if (next === ")" && inParenMath) {
				inParenMath = false;
				i++;
				continue;
			}
			if (next === "[" && !inParenMath) {
				inBracketMath = true;
				i++;
				continue;
			}
			if (next === "]" && inBracketMath) {
				inBracketMath = false;
				i++;
				continue;
			}
		}

		if (ch === "$" && !escaped && !inParenMath && !inBracketMath) {
			if (clean[i + 1] === "$") {
				inDisplayMath = !inDisplayMath;
				i++;
				continue;
			}
			if (!inDisplayMath) {
				inInlineMath = !inInlineMath;
				continue;
			}
		}

		const inMath = inInlineMath || inDisplayMath || inParenMath || inBracketMath;
		if (!inMath) {
			if (ch === "." || ch === "!" || ch === "?") {
				const next = clean[i + 1];
				if (next === undefined || /\s/.test(next)) {
					return clean.slice(0, i + 1);
				}
			}
			if (i >= maxSoft) {
				return `${clean.slice(0, i).trimEnd()}…`;
			}
		}
	}
	return clean;
}

/** Alias preserved for existing callers (`answered-card.tsx`, etc.). */
export const firstSentence = safeFirstSentence;

/** The end-of-sitting tally: frontend count over the session's `conclude` calls. */
export function sittingTally(parts: ReadonlyArray<{ type?: string; input?: unknown }>): { solved: number; setAside: number } {
	let solved = 0, setAside = 0;
	for (const p of parts) {
		if (p.type !== "tool-conclude") continue;
		const o = (p.input as { outcome?: string } | undefined)?.outcome;
		if (o === "dismissed" || !o) continue;
		if (o === "solved" || o === "solvedWithHints") solved++; else setAside++;
	}
	return { solved, setAside };
}

export const END_SITTING_REQUEST = VOICE.practice.endRequest;

/**
 * Pure: is this practice sitting currently in its ended/debrief state?
 */
export function isPracticeSittingEnded(
	kind: string,
	messages: ReadonlyArray<{
		role: string;
		parts: ReadonlyArray<{ type?: string; text?: string; pluginProblem?: unknown }>;
	}>,
): boolean {
	if (kind !== "practice") return false;
	let lastEndIdx = -1;
	let lastProblemIdx = -1;
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (
			m.role === "user" &&
			m.parts.some((p) => p.type === "text" && p.text?.trim() === END_SITTING_REQUEST)
		) {
			lastEndIdx = i;
		}
		if (
			m.role === "assistant" &&
			m.parts.some((p) => p.type === "tool-problem" || Boolean(p.pluginProblem))
		) {
			lastProblemIdx = i;
		}
	}
	return lastEndIdx >= 0 && lastEndIdx > lastProblemIdx;
}

/**
 * Pure anchor resolver for `EndOfSittingCard` (`D13`, `A-6`):
 *  - Stream-Settle Guard: returns `null` while closing assistant prose is streaming (`busy === true`).
 *  - Once settled (`!busy`): anchors strictly AFTER the closing assistant message (`endUserIdx + 1`)
 *    when present, or directly after `endUserIdx` if the closing turn errored/aborted with `0` prose.
 *  - Returns `null` if no active `END_SITTING_REQUEST` exists or a later problem reopened the sitting.
 */
export function resolveEndOfSittingAnchorIndex(
	messages: ReadonlyArray<{
		role: string;
		parts: ReadonlyArray<{ type?: string; text?: string; pluginProblem?: unknown }>;
	}>,
	busy: boolean,
): number | null {
	let endUserIdx = -1;
	let lastProblemIdx = -1;
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (
			m.role === "user" &&
			m.parts.some((p) => p.type === "text" && p.text?.trim() === END_SITTING_REQUEST)
		) {
			endUserIdx = i;
		}
		if (
			m.role === "assistant" &&
			m.parts.some((p) => p.type === "tool-problem" || Boolean(p.pluginProblem))
		) {
			lastProblemIdx = i;
		}
	}
	if (endUserIdx < 0 || lastProblemIdx > endUserIdx) return null;
	if (busy && messages.length - 1 <= endUserIdx + 1) return null;
	if (messages[endUserIdx + 1]?.role === "assistant") {
		return endUserIdx + 1;
	}
	return endUserIdx;
}

const GENERIC_PRACTICE_TITLES = new Set(["practice", "new sitting", "new session", "new lesson"]);

/**
 * Pure: build the `/chat/new?mode=practice` href for "Practice these ideas again"
 * or Standalone Lesson "Practice these ideas".
 */
export function buildPracticeAgainHref(
	messages: ReadonlyArray<{
		parts: ReadonlyArray<{ type?: string; data?: unknown }>;
	}>,
	title?: string,
): string {
	const seedIds: string[] = [];
	const seen = new Set<string>();
	for (const m of messages) {
		for (const p of m.parts) {
			if (p.type !== "data-graph-context") continue;
			const props = (p.data as { propositions?: ReadonlyArray<{ id?: unknown }> } | undefined)?.propositions;
			if (!Array.isArray(props)) continue;
			for (const prop of props) {
				if (typeof prop?.id === "string" && prop.id.trim() && !seen.has(prop.id)) {
					seen.add(prop.id);
					seedIds.push(prop.id);
				}
			}
		}
	}
	if (seedIds.length > 0) {
		return `/chat/new?mode=practice&seed=${encodeURIComponent(seedIds.join(","))}`;
	}
	const cleanTitle = title?.trim() ?? "";
	if (cleanTitle && !GENERIC_PRACTICE_TITLES.has(cleanTitle.toLowerCase())) {
		return `/chat/new?mode=practice&topic=${encodeURIComponent(cleanTitle)}`;
	}
	return "/chat/new?mode=practice";
}

/** Derive sitting duration in whole minutes from native assistant toolCall timestamps
 *  (first `problem` to last `conclude`). Returns undefined if either is absent. */
export function sittingMinutes(
	messages: ReadonlyArray<{ timestamp?: number; role?: string; content?: unknown }>,
): number | undefined {
	let firstProblemAt: number | undefined;
	let lastConcludeAt: number | undefined;
	for (const m of messages) {
		if (m.role !== "assistant" || !Array.isArray(m.content) || typeof m.timestamp !== "number" || !Number.isFinite(m.timestamp)) {
			continue;
		}
		for (const block of m.content as ReadonlyArray<{ type?: string; name?: string }>) {
			if (block?.type !== "toolCall") continue;
			if (firstProblemAt === undefined && block.name === "problem") {
				firstProblemAt = m.timestamp;
			}
			if (block.name === "conclude") {
				lastConcludeAt = m.timestamp;
			}
		}
	}
	if (firstProblemAt === undefined || lastConcludeAt === undefined || lastConcludeAt < firstProblemAt) {
		return undefined;
	}
	return Math.max(1, Math.round((lastConcludeAt - firstProblemAt) / 60_000));
}

function firstClause(text: string): string {
	return safeFirstSentence(text);
}

interface SittingRow {
	toolCallId?: string;
	title: string;
	hasExplicitTitle: boolean;
	verdict: string;
	mark: ReturnType<typeof markForOutcome>;
}

function sittingRows(
	parts: ReadonlyArray<{ type?: string; toolCallId?: string; input?: unknown; problemInput?: unknown }>,
): SittingRow[] {
	const rows: SittingRow[] = [];
	let lastProblemStatement = "";
	let lastProblemTitle = "";
	for (const p of parts) {
		if (p.type === "tool-problem") {
			const pi = (p.input ?? {}) as { title?: unknown; statement?: unknown };
			const resolved = resolvePracticeProblemHeading(pi);
			if (resolved.title) lastProblemTitle = resolved.title;
			if (resolved.body.trim()) lastProblemStatement = resolved.body.trim();
			continue;
		}
		if (p.type !== "tool-conclude") continue;
		const inp = (p.input ?? {}) as { outcome?: unknown; verdict?: unknown };
		const outcome = typeof inp.outcome === "string" ? inp.outcome : "";
		if (!outcome || outcome === "dismissed") continue;
		const mark = markForOutcome(outcome);
		const prob = (p.problemInput ?? {}) as { title?: unknown; statement?: unknown };
		const resolvedProb = resolvePracticeProblemHeading(prob);
		const explicit = resolvedProb.title || lastProblemTitle;
		const title =
			explicit ||
			(resolvedProb.body.trim()
				? firstClause(resolvedProb.body)
				: lastProblemStatement
					? firstClause(lastProblemStatement)
					: mark.word);
		const verdict = typeof inp.verdict === "string" ? safeFirstSentence(inp.verdict) : "";
		rows.push({ toolCallId: p.toolCallId, title, hasExplicitTitle: Boolean(explicit), verdict, mark });
		lastProblemStatement = "";
		lastProblemTitle = "";
	}
	return rows;
}

function mergeSittingRows(
	initialRows: readonly SittingSummaryRow[] | undefined,
	parts: ReadonlyArray<{ type?: string; toolCallId?: string; input?: unknown; problemInput?: unknown }>,
): SittingRow[] {
	const tailRows = sittingRows(parts);
	if (!initialRows || initialRows.length === 0) return tailRows;
	const merged: SittingRow[] = [];
	const seenIds = new Set<string>();
	for (const r of initialRows) {
		if (r.toolCallId) seenIds.add(r.toolCallId);
		merged.push({
			toolCallId: r.toolCallId,
			title: r.title,
			hasExplicitTitle: r.hasExplicitTitle,
			verdict: r.verdict,
			mark: markForOutcome(r.outcome),
		});
	}
	for (const r of tailRows) {
		if (r.toolCallId && seenIds.has(r.toolCallId)) continue;
		if (r.toolCallId) seenIds.add(r.toolCallId);
		merged.push(r);
	}
	return merged;
}

export function EndOfSittingCard({
	parts,
	initialSittingRows,
	minutes,
	closingWords,
	practiceAgainHref = "/chat/new?mode=practice",
	unitRoom = null,
	launchingUnitAction = null,
	onLaunchUnitRole,
	onContinuePracticing,
}: {
	parts: ReadonlyArray<{ type?: string; toolCallId?: string; input?: unknown; problemInput?: unknown }>;
	initialSittingRows?: readonly SittingSummaryRow[];
	minutes?: number;
	closingWords?: string;
	practiceAgainHref?: string;
	unitRoom?: UnitRoomSnapshot | null;
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
	onContinuePracticing?: () => void;
}) {
	const rows = mergeSittingRows(initialSittingRows, parts);
	const isFailedSkip = Boolean(unitRoom && unitRoom.role === "skip_challenge" && unitRoom.skipOutcome === "failed");
	const isCompletedUnit = Boolean(unitRoom && isUnitCompletedStatus(unitRoom.unitStatus));
	const isTestedOut = Boolean(unitRoom && unitRoom.unitStatus === "skipped_verified");

	const heading = isFailedSkip
		? "Test-out not passed yet."
		: isCompletedUnit
			? isTestedOut
				? VOICE.lessonClosure.headingTestedOut
				: VOICE.lessonClosure.headingSolid
			: "That's a good place to stop.";

	return (
		<div data-testid="end-of-sitting" className="lh-card-lift my-4 space-y-4">
			<p data-testid="end-sitting-header" className="font-ui text-sm tabular-nums text-[var(--dust)]">
				{VOICE.practice.finished(rows.length, minutes)}
			</p>
			{rows.length > 0 && (
				<ol
					aria-label="Tonight's problems"
					className="divide-y divide-[var(--line)] border-y border-[var(--line)]"
				>
					{rows.map((row, idx) => (
						<li key={row.toolCallId ?? idx} className="flex items-baseline gap-3.5 py-3.5">
							<TeacherMark kind={row.mark.kind} className="self-start pt-0.5" />
							<span className="min-w-0 flex-1">
								<span className="block lh-prose text-[var(--chalk)]"><ClassroomText variant="inline">{row.title}</ClassroomText></span>
								{row.verdict && (
									<span className="mt-1 block lh-aside not-italic text-[var(--dust)]"><ClassroomText variant="inline">{row.verdict}</ClassroomText></span>
								)}
							</span>
							<span
								className="shrink-0 whitespace-nowrap font-prose text-sm italic"
								style={{
									color:
										row.mark.kind === "tick"
											? "var(--tick)"
											: row.mark.kind === "not-yet"
												? "var(--miss)"
												: "var(--caution)",
								}}
							>
								{row.mark.word.toLowerCase()}
							</span>
						</li>
					))}
				</ol>
			)}
			<Patch bleed={false} className="gap-4">
				<div>
					<h2 className="lh-title text-[var(--chalk)]">{heading}</h2>
					<TitleUnderline className="mt-1 h-2.5 w-44" />
				</div>
				{closingWords && (
					<div className="lh-prose text-[var(--chalk)]">
						<ClassroomText>{closingWords}</ClassroomText>
					</div>
				)}
				{unitRoom ? (
					<div className="flex flex-wrap items-center gap-3 pt-1">
						{isFailedSkip ? (
							<>
								<Button
									type="button"
									variant="ink"
									size="board"
									disabled={launchingUnitAction !== null}
									data-testid="end-sitting-start-lesson"
									onClick={() => onLaunchUnitRole?.("lesson")}
									className="[@media(pointer:coarse)]:min-h-11"
								>
									<BookOpenIcon aria-hidden="true" className="size-4" />
									<span>
										{launchingUnitAction === "lesson" ? VOICE.curricula.creating : VOICE.curricula.startLesson}
									</span>
								</Button>
								<Button
									type="button"
									variant="quiet"
									size="board"
									disabled={launchingUnitAction !== null}
									data-testid="end-sitting-practice-step"
									onClick={() => onLaunchUnitRole?.("practice", { fresh: false })}
									className="[@media(pointer:coarse)]:min-h-11"
								>
									<TargetIcon aria-hidden="true" className="size-4" />
									<span>
										{launchingUnitAction === "practice" ? VOICE.curricula.creating : VOICE.curricula.practiceThisStep}
									</span>
								</Button>
								<Link
									href={unitRoom.curriculumHref}
									data-testid="end-sitting-back-curriculum"
									onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
									className="inline-flex min-h-9 items-center gap-1 px-1.5 font-ui text-sm text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11"
								>
									<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
									<span>
										Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
									</span>
								</Link>
							</>
						) : isCompletedUnit ? (
							<>
								{unitRoom.nextStep ? (
									<>
										<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
											<Link
												href={unitRoom.nextStep.href}
												data-testid="end-sitting-next-step"
												onClick={() => notifyNavigationPending(unitRoom.nextStep!.href)}
											>
												<span>
													{VOICE.curricula.nextStepLinkPrefix}{" "}
													{unitRoom.nextStep.stepCode ? `${unitRoom.nextStep.stepCode} ` : ""}
													<ClassroomText variant="inline">{unitRoom.nextStep.title}</ClassroomText>
												</span>
												<ArrowRightIcon aria-hidden="true" className="size-4" />
											</Link>
										</Button>
										<Button asChild variant="quiet" size="board" className="[@media(pointer:coarse)]:min-h-11">
											<Link
												href={unitRoom.curriculumHref}
												data-testid="end-sitting-back-curriculum"
												onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
											>
												<ArrowLeftIcon aria-hidden="true" className="size-4" />
												<span>
													Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
												</span>
											</Link>
										</Button>
									</>
								) : (
									<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
										<Link
											href={unitRoom.curriculumHref}
											data-testid="end-sitting-back-curriculum"
											onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
										>
											<ArrowLeftIcon aria-hidden="true" className="size-4" />
											<span>
												Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
											</span>
										</Link>
									</Button>
								)}
								{onLaunchUnitRole ? (
									<button
										type="button"
										disabled={launchingUnitAction !== null}
										data-testid="end-sitting-practice-again"
										onClick={() => onLaunchUnitRole("practice", { fresh: true })}
										className="inline-flex min-h-9 cursor-pointer items-center px-1.5 font-ui text-sm text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] disabled:cursor-default disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
									>
										{launchingUnitAction === "practice" ? VOICE.curricula.creating : VOICE.curricula.practiceAgain}
									</button>
								) : null}
							</>
						) : (
							<>
								<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
									<Link
										href={unitRoom.curriculumHref}
										data-testid="end-sitting-back-curriculum"
										onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
									>
										<ArrowLeftIcon aria-hidden="true" className="size-4" />
										<span>
											Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
										</span>
									</Link>
								</Button>
								<Button
									type="button"
									variant="quiet"
									size="board"
									disabled={launchingUnitAction !== null}
									data-testid="end-sitting-continue-practicing"
									onClick={() => {
										if (onContinuePracticing) onContinuePracticing();
										else onLaunchUnitRole?.("practice", { fresh: true });
									}}
									className="[@media(pointer:coarse)]:min-h-11"
								>
									{VOICE.practice.continuePracticing}
								</Button>
							</>
						)}
					</div>
				) : (
					<div className="flex flex-wrap items-center gap-3 pt-1">
						<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
							<Link href={practiceAgainHref} onClick={() => notifyNavigationPending(practiceAgainHref)}>
								{VOICE.practice.againAction}
							</Link>
						</Button>
						<Button asChild variant="quiet" size="board" className="[@media(pointer:coarse)]:min-h-11">
							<Link href="/" onClick={() => notifyNavigationPending("/")}>
								{VOICE.practice.homeAction}
							</Link>
						</Button>
					</div>
				)}
			</Patch>
		</div>
	);
}

/**
 * Collapse long or code-block model solutions inside a native `<details>` at the foot
 * of `ConcludeCard` so the verdict stays nimble and immediately readable in one glance,
 * while keeping short 1–3 line math/theory keys open inline.
 */
export function shouldCollapseModelSolution(reveal: string): boolean {
	const trimmed = reveal.trim();
	if (!trimmed) return false;
	if (/```/.test(trimmed)) return true;
	if (trimmed.length > 240) return true;
	const nonEmptyLines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
	return nonEmptyLines > 4;
}

export function ConcludeCard({
	part,
	isPastExchange = false,
}: ArtifactPartProps & { isPastExchange?: boolean }) {
	const input = (part.input ?? {}) as { outcome?: string; verdict?: string; solutionReveal?: string };
	const outcome = typeof input.outcome === "string" ? input.outcome : "";
	const verdict = typeof input.verdict === "string" ? input.verdict : "";
	const reveal =
		typeof part.reveal === "string" ? part.reveal : typeof input.solutionReveal === "string" ? input.solutionReveal : "";

	if (outcome === "dismissed") {
		return <BoardActivityRow state="note" testId="conclude-card" label="Problem set aside." />;
	}

	const prob = (part.problemInput ?? {}) as { title?: unknown; statement?: unknown };
	const resolvedProb = resolvePracticeProblemHeading(prob);
	const probTitle = resolvedProb.title || (resolvedProb.body.trim() ? firstClause(resolvedProb.body) : "");

	const policy = resolveSettledDisclosure({ kind: "conclude", isPastExchange });
	const mark = markForOutcome(outcome);
	const summary = firstSentence(verdict);
	const collapseSolution = shouldCollapseModelSolution(reveal);
	const inlineTitle = probTitle ? (
		<span data-testid="conclude-problem-title" className="font-medium not-italic text-[var(--chalk)]">
			<ClassroomText className="inline size-auto font-[inherit]! text-[length:inherit]! leading-[inherit]! text-inherit [&>*]:m-0 [&>*]:inline [&>p]:text-inherit">
				{probTitle}
			</ClassroomText>
		</span>
	) : null;

	return (
		<div data-testid="conclude-card" className="lh-card-enter relative my-2">
			<Fold
				testId="conclude-fold"
				mark={<TeacherMark kind={mark.kind} />}
				hideMarkWhenOpen
				defaultOpen={policy.defaultOpen}
				foldWhen={policy.foldWhen}
				bodyClassName="pt-2"
				openSummary={inlineTitle ?? <span className="font-medium not-italic text-[var(--chalk-soft)]">Result</span>}
				summary={
					<>
						{inlineTitle && (
							<>
								{inlineTitle}
								<span aria-hidden="true" className="mx-1.5 text-[var(--dust-faint)]">·</span>
							</>
						)}
						<b className="font-semibold not-italic text-[var(--chalk)]">{mark.word}.</b>{" "}
						{summary && (
							<ClassroomText className="inline size-auto font-[inherit]! text-[length:inherit]! leading-[inherit]! text-inherit [&>*]:m-0 [&>*]:inline [&>p]:text-inherit">
								{summary}
							</ClassroomText>
						)}
					</>
				}
			>
				<Patch bleed={false} data-testid="conclude-verdict-sheet" className="gap-3 [&>*:last-child]:mb-0">
					<div
						data-testid="conclude-verdict-header"
						className="flex items-center justify-between gap-3 border-b border-[var(--line)]/60 pb-2.5 font-ui text-sm"
					>
						<TeacherMark
							kind={mark.kind}
							size="md"
							word={<b className="font-semibold text-[var(--chalk)]">{mark.word}.</b>}
						/>
					</div>
					{verdict.length > 0 && (
						<div className="lh-prose text-[var(--chalk-soft)] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
							<ClassroomText>{verdict}</ClassroomText>
						</div>
					)}
					{reveal.length > 0 && (
						<details
							open={!collapseSolution}
							data-testid="conclude-model-solution"
							className="group/solution border-t border-[var(--line)]/60 pt-2.5"
						>
							<summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 lh-aside text-[var(--dust)] transition-colors hover:text-[var(--chalk)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [&::-webkit-details-marker]:hidden">
								<ChevronRightIcon
									aria-hidden="true"
									className="size-3.5 shrink-0 transition-transform duration-150 group-open/solution:rotate-90"
								/>
								<span>The model solution</span>
							</summary>
							<div className="lh-prose mt-2.5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
								<ClassroomText>{reveal}</ClassroomText>
							</div>
						</details>
					)}
				</Patch>
			</Fold>
		</div>
	);
}

function formatTraceTime(ts?: number): string | null {
	if (typeof ts !== "number" || !Number.isFinite(ts)) return null;
	const d = new Date(ts);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function ThinkingCard({ data }: { data: PracticeThinkingData }) {
	const time = formatTraceTime(data.timestamp);
	const base = classifyPracticeThinkingLabel(data.text);
	const label = time ? `${base} · ${time}` : base;
	return <ThinkingBlock testId="thinking-card" label={label} text={data.text} images={data.images} defaultOpen />;
}
