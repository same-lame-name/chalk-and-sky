"use client";

import { Fragment } from "react";
import { ArrowRightIcon } from "lucide-react";
import { Fold } from "@/components/fold";
import { OptionList, OptionRow, optionLetter } from "@/components/board/option-list";
import { Patch } from "@/components/board/patch";
import { Prompt } from "@/components/board/prompt";
import { safeFirstSentence } from "@/components/practice-cards";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { ChalkConfidenceScale } from "@/components/confidence-rail";
import { SubmittedImages } from "./submitted-images";
import { ThinkingBlock } from "@/components/thinking-block";
import { PathText } from "@/components/file-path-chip";
import { cn } from "@/lib/utils";
import { ClassroomText } from "@/components/classroom-text";
import type { QuestionAnswerData, SettledDisclosureKind } from "@/src/core";
import {
	answerForPresentation,
	parseAskInput,
	parseQuizInput,
	resolveSettledDisclosure,
} from "@/src/core";

/** Inline markdown/LaTeX renderer for Fold summaries and option lines. */
function InlineMd({ text, className }: { text: string; className?: string }) {
	return (
		<ClassroomText
			className={cn(
				"inline size-auto font-[inherit]! text-[length:inherit]! leading-[inherit]! text-inherit [&>*]:m-0 [&>*]:inline [&>p]:text-inherit",
				className,
			)}
		>
			{text}
		</ClassroomText>
	);
}

/** Map an answered question record onto its central board-physics disclosure kind. */
export function disclosureKindForAnswer(answer: QuestionAnswerData): SettledDisclosureKind {
	if (answer.tool === "probe") return "probe";
	if (answer.tool === "recall") return "recall";
	if (answer.kind === "ask") return "ask";
	if (answer.kind === "explain") return "explain";
	if (answer.kind === "quiz" && answer.questionType === "predict") return "predict";
	return "check";
}

/** Collapse multi-line or bulleted question stems to one crisp inline fold line
 *  while preserving LaTeX spans intact via `safeFirstSentence`. */
export function singleLineStem(raw: string): string {
	const flattened = raw
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/^\s*(?:[-*•]+|\d+[.)])\s+/, "").trim())
		.filter(Boolean)
		.join(" — ");
	const sentence = safeFirstSentence(flattened);
	if (sentence.length <= 130) return sentence;
	// Avoid slicing mid-math: fall back to safeFirstSentence if math spans exist past 130
	if (/\$|\\\(|\\\[/.test(sentence.slice(100))) return sentence;
	return `${sentence.slice(0, 128).trimEnd()}…`;
}

/** The one-line shut-peek fold (teacher-at-work-and-on-board.md §3.3; Initiative 19 Polish):
 *  - Softened `--chalk-soft` stem (brightens to `--chalk` on hover) so active prose leads.
 *  - Crisp `→ “<answer>”` separator (zero `"You circled"` / `"You wrote"` filler) so answers
 *    don't truncate mid-phrase.
 *  - Unclipped `shrink-0` trailing verdict (`Right · 80%`, `Not yet`, `Not sure yet`) right
 *    before the chevron so the outcome is never lost on long stems. */
function buildFold(answer: QuestionAnswerData, animateMark = false): {
	mark?: React.ReactNode;
	summary: React.ReactNode;
	trailing?: React.ReactNode;
} {
	const selectedIdx = new Set(answer.answers.map((a) => a.index));
	const correctIdx = new Set(answer.correctIndices ?? []);
	const pickedOpts = (answer.options ?? []).filter((o) => selectedIdx.has(o.index));
	const correctOpts = (answer.options ?? []).filter((o) => correctIdx.has(o.index));
	const chosenLetters = pickedOpts.map((o) => optionLetter(o.index - 1)).join(", ");
	const correctLetters = correctOpts.map((o) => optionLetter(o.index - 1)).join(", ");
	const chosenPlain = [...pickedOpts.map((o) => o.label), ...(answer.other ? [answer.other] : [])].join(", ");
	const correctPlain = correctOpts.map((o) => o.label).join(", ");

	const stemText = answer.questionText?.trim() ? singleLineStem(answer.questionText) : "";
	const stem = stemText ? (
		<span
			data-testid="fold-question-stem"
			className="font-medium not-italic text-[var(--chalk-soft)] transition-colors group-hover:text-[var(--chalk)]"
		>
			<InlineMd text={stemText} />
		</span>
	) : null;

	const hasOptions = pickedOpts.length > 0 || !!answer.other;
	const chosenValues = hasOptions ? (
		<>
			{pickedOpts.map((o, i) => (
				<Fragment key={o.index}>
					{i > 0 && ", "}
					{o.label?.trim() ? (
						<>
							“<span className="text-[var(--ink)]"><InlineMd text={o.label} /></span>”
						</>
					) : (
						<span className="text-[var(--ink)]">{optionLetter(o.index - 1)}</span>
					)}
				</Fragment>
			))}
			{answer.other && (
				<>
					{pickedOpts.length > 0 && ", "}
					“<span className="text-[var(--ink)]"><PathText text={answer.other} /></span>”
				</>
			)}
		</>
	) : answer.text?.trim() ? (
		<>
			“<span className="text-[var(--ink)]"><InlineMd text={safeFirstSentence(answer.text)} /></span>”
		</>
	) : null;

	const stemAndChoice = (
		<>
			{stem}
			{stem && chosenValues ? (
				<ArrowRightIcon aria-hidden="true" className="mx-1.5 inline size-3 shrink-0 align-[-0.1em] text-[var(--dust-faint)]" />
			) : null}
			{chosenValues}
		</>
	);

	// Ask, explain, recall: Question stem → “<your choice / answer>”
	if (answer.kind !== "quiz") {
		return { summary: stemAndChoice };
	}

	// Quiz: Not sure yet
	if (answer.dontKnow) {
		return {
			mark: <TeacherMark kind="set-aside" animate={animateMark} srText={VOICE.question.foldUnsure} />,
			summary: stem ?? VOICE.question.notSure,
			trailing: VOICE.question.notSure,
		};
	}

	// Quiz: Right
	const sure = answer.confidence ?? undefined;
	if (answer.correct) {
		return {
			mark: <TeacherMark kind="tick" animate={animateMark} srText={VOICE.question.srRight(chosenLetters || chosenPlain, sure)} />,
			summary: stemAndChoice,
			trailing: sure != null ? `${VOICE.marks.right} · ${sure}%` : VOICE.marks.right,
		};
	}

	// Quiz: Not yet
	return {
		mark: <TeacherMark kind="not-yet" animate={animateMark} srText={VOICE.question.srNotYet(chosenLetters || chosenPlain, correctPlain || correctLetters)} />,
		summary: stemAndChoice,
		trailing: <span className="text-[var(--miss)]">{VOICE.marks.notYet}</span>,
	};
}

/**
 * Answered question record (REVAMP-SPEC Item 1; teacher-at-work-and-on-board.md §3.3):
 * Opens cleanly with InkRing, TeacherMark, and inline explanation. Never folds on
 * a blind stopwatch — disclosure follows the host-owned `resolveSettledDisclosure`
 * policy (`isPastExchange` + `isHistoricalLoad`).
 */
export function AnsweredCard({
	answer: savedAnswer,
	input,
	defaultOpen,
	isPastExchange = false,
	isHistoricalLoad = false,
}: {
	answer: QuestionAnswerData;
	input?: unknown;
	defaultOpen?: boolean;
	isPastExchange?: boolean;
	isHistoricalLoad?: boolean;
}) {
	const answer = answerForPresentation(savedAnswer, input);

	if (answer.dismissed) {
		const stemText = answer.questionText?.trim() ? singleLineStem(answer.questionText) : "";
		const hasDetails = Boolean(answer.questionText?.trim() || (answer.options && answer.options.length > 0) || answer.explanation?.trim());
		if (!hasDetails) {
			return (
				<div
					data-testid="answered-skipped"
					className="flex min-h-[var(--lh-activity-row-min-h)] w-full items-center gap-2.5 py-1.5 lh-aside"
				>
					<TeacherMark kind="set-aside" srText="Skipped" />
					<span className="min-w-0 flex-1 truncate font-medium not-italic text-[var(--chalk-soft)]">
						Skipped question
					</span>
					<span className="shrink-0 font-ui text-xs not-italic text-[var(--dust)]">skipped</span>
				</div>
			);
		}
		return (
			<div data-testid="answered-skipped">
				<Fold
					testId="answered-skipped-fold"
					mark={<TeacherMark kind="set-aside" srText="Skipped" />}
					summary={
						<span className="font-medium not-italic text-[var(--chalk-soft)] transition-colors group-hover:text-[var(--chalk)]">
							<InlineMd text={stemText || answer.questionText} />
						</span>
					}
					trailing={<span className="shrink-0 font-ui text-xs not-italic text-[var(--dust)]">skipped</span>}
					defaultOpen={false}
					lazyBody
				>
					<Patch bleed={false} data-testid="answered-skipped-body" className="mt-2 [&>*:last-child]:mb-0">
						{answer.questionText?.trim() && (
							<Prompt>
								<ClassroomText className="text-[length:inherit]! font-[inherit]! leading-[inherit]! [&>*]:m-0">
									{answer.questionText}
								</ClassroomText>
							</Prompt>
						)}
						{(answer.options?.length ?? 0) > 0 && (
							<OptionList multi={false} label={answer.questionText}>
								{answer.options!.map((opt) => (
									<OptionRow key={opt.index} letter={optionLetter(opt.index - 1)} selected={false} disabled>
										<InlineMd text={opt.label} />
									</OptionRow>
								))}
							</OptionList>
						)}
						{answer.explanation?.trim() && (
							<div className="border-t border-[var(--line)] pt-3 lh-prose text-[var(--chalk)]">
								<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*]:m-0">
									{answer.explanation.trim()}
								</ClassroomText>
							</div>
						)}
					</Patch>
				</Fold>
			</div>
		);
	}

	const isQuiz = answer.kind === "quiz";
	const isExplain = answer.kind === "explain";
	const selectedIdx = new Set(answer.answers.map((a) => a.index));
	const correctIdx = new Set(answer.correctIndices ?? []);

	const askInput = answer.kind === "ask" ? parseAskInput(input) : undefined;
	const parsedDetails = askInput?.details ?? (answer.kind === "quiz" ? parseQuizInput(input)?.details : undefined);
	const descByIndex = new Map((askInput?.options ?? []).map((o, i) => [i + 1, o.description]));

	const framingLabel =
		answer.tool === "probe"
			? VOICE.framing.probe
			: answer.tool === "recall"
				? VOICE.framing.recall
				: isQuiz
					? answer.questionType === "predict"
						? VOICE.framing.predict
						: VOICE.framing.check
					: isExplain
						? VOICE.framing.explain
						: VOICE.framing.ask;

	const policy = resolveSettledDisclosure({
		kind: disclosureKindForAnswer(answer),
		correct: answer.correct,
		dontKnow: answer.dontKnow,
		isPastExchange,
		isHistoricalLoad,
	});
	const initialOpen = defaultOpen ?? policy.defaultOpen;
	const foldWhen = defaultOpen === undefined ? policy.foldWhen : false;
	const fold = buildFold(answer, false);
	const teacherLine = isQuiz && answer.explanation?.trim() ? answer.explanation.trim() : "";
	const committedKey = isExplain ? (answer.committed?.trim() ?? "") : "";
	const hasCardVerdictHeader = isQuiz || isExplain;

	return (
		<Fold
			testId="answered-fold"
			mark={fold.mark}
			hideMarkWhenOpen={hasCardVerdictHeader}
			summary={fold.summary}
			trailing={fold.trailing}
			openSummary={<span>{framingLabel}</span>}
			defaultOpen={initialOpen}
			lazyBody={isHistoricalLoad && !initialOpen}
			foldWhen={foldWhen}
		>
			{(answer.readingThinking || answer.images?.readingThinking?.length) && (
				<ThinkingBlock
					testId="reading-thinking-block"
					label="your thinking"
					text={answer.readingThinking ?? ""}
					images={answer.images?.readingThinking}
					defaultOpen
				/>
			)}
			<Patch bleed={false} data-testid="answered-card" className="mt-2 [&>*:last-child]:mb-0">
				{/* Single authoritative Board verdict row ("One Sheet, One Place"):
				    plain --board-raised surface, drawn chalk mark + crisp verdict + hairline divider
				    (zero colored alert-banner fill, zero duplicated outer mark/framing). */}
				{hasCardVerdictHeader && (
					<div
						data-testid="answered-verdict-header"
						data-verdict={
							answer.dontKnow
								? "unsure"
								: isQuiz
									? answer.correct
										? "right"
										: "not-yet"
									: committedKey
										? "compare"
										: "noted"
						}
						className="flex items-center justify-between gap-3 border-b border-[var(--line)]/60 pb-3 font-ui text-sm"
					>
						{answer.dontKnow ? (
							<TeacherMark
								kind="set-aside"
								size="md"
								animate={!isHistoricalLoad}
								word={<span>{VOICE.question.notSure}</span>}
							/>
						) : isQuiz ? (
							<TeacherMark
								kind={answer.correct ? "tick" : "not-yet"}
								size="md"
								animate={!isHistoricalLoad}
								word={
									<span>
										{answer.correct
											? answer.confidence != null
												? `${VOICE.marks.right} · ${answer.confidence}%`
												: VOICE.marks.right
											: VOICE.marks.notYet}
									</span>
								}
							/>
						) : committedKey ? (
							<span className="inline-flex items-center gap-2 font-ui text-sm font-semibold text-[var(--tick)]">
								<span aria-hidden="true" className="size-2 rounded-full bg-[var(--tick)]" />
								<span>Compare with the key</span>
							</span>
						) : (
							<TeacherMark
								kind="tick"
								size="md"
								animate={!isHistoricalLoad}
								word={<span>Handed back</span>}
							/>
						)}

						{isQuiz && !answer.correct && !answer.dontKnow && correctIdx.size > 0 && (
							<span className="font-ui text-xs text-[var(--dust)]">
								Answer{" "}
								<span className="font-semibold text-[var(--tick)]">
									{[...correctIdx].map((idx) => optionLetter(idx - 1)).join(", ")}
								</span>
							</span>
						)}
					</div>
				)}
				<Prompt>
					<ClassroomText className="text-[length:inherit]! font-[inherit]! leading-[inherit]! [&>*]:m-0">
						{answer.questionText}
					</ClassroomText>
				</Prompt>
				{parsedDetails && (
					<div className="text-sm text-[var(--dust)]">
						<ClassroomText className="text-[length:inherit]! leading-[inherit]!">{parsedDetails}</ClassroomText>
					</div>
				)}

				{((answer.options?.length ?? 0) > 0 || answer.other) && (
					<OptionList multi={answer.answers.length > 1} label={answer.questionText}>
						{answer.options?.map((opt) => {
							const sel = selectedIdx.has(opt.index);
							const key = isQuiz && correctIdx.has(opt.index);
							const trailing = !isQuiz ? undefined : sel && key ? (
								<span className="lh-aside text-[var(--tick)]">{VOICE.marks.right.toLowerCase()}</span>
							) : sel && !key ? (
								<span className="lh-aside text-[var(--miss)]">{VOICE.marks.notYet.toLowerCase()}</span>
							) : !sel && key ? (
								<TeacherMark kind="look-here" animate={!isHistoricalLoad} word={<span className="lh-aside font-normal">{VOICE.question.lookHere}</span>} />
							) : undefined;
							return (
								<OptionRow
									key={opt.index}
									letter={optionLetter(opt.index - 1)}
									selected={sel}
									disabled
									trailing={trailing}
								>
									<InlineMd text={opt.label} />
									{descByIndex.get(opt.index) && (
										<ClassroomText className="lh-aside mt-0.5 block not-italic text-xs! leading-normal! text-[var(--dust)]">
											{descByIndex.get(opt.index)}
										</ClassroomText>
									)}
								</OptionRow>
							);
						})}
						{answer.other && (
							<OptionRow
								as="div"
								letter={optionLetter(answer.options?.length ?? 0)}
								selected
								disabled
							>
								<span data-testid="answered-other">“<PathText text={answer.other} />”</span>
							</OptionRow>
						)}
					</OptionList>
				)}

				{answer.text && (
					<div className="space-y-1">
						{committedKey && (
							<div className="font-ui text-xs text-[var(--dust)]">Your answer</div>
						)}
						<div className="lh-student whitespace-pre-wrap">
							“<PathText text={answer.text} />”
						</div>
					</div>
				)}
				<SubmittedImages images={answer.images?.answer} />

				{isQuiz && answer.confidence != null && (
					<div data-testid="answered-confidence">
						<ChalkConfidenceScale value={answer.confidence} className="w-full pt-0" />
					</div>
				)}
				{answer.dontKnow && isQuiz && (
					<div className="lh-aside">{VOICE.question.foldUnsure}</div>
				)}

				{((answer.thinking ?? answer.note) || answer.images?.thinking?.length) && (
					<ThinkingBlock
						testId="your-thinking"
						label="your thinking"
						text={answer.thinking ?? answer.note ?? ""}
						images={answer.images?.thinking}
						inCard
					/>
				)}

				{teacherLine && (
					<div
						data-testid="answered-teacher-line"
						className="border-t border-[var(--line)] pt-3 lh-prose text-[var(--chalk)]"
					>
						<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*]:m-0">
							{teacherLine}
						</ClassroomText>
					</div>
				)}

				{committedKey && (
					<div
						data-testid="answered-committed-key"
						className="space-y-1 border-t border-[var(--line)] pt-3"
					>
						<div className="font-ui text-xs font-medium text-[var(--tick)]">The answer</div>
						<div className="lh-prose text-[var(--chalk)]">
							<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
								{committedKey}
							</ClassroomText>
						</div>
					</div>
				)}
			</Patch>
		</Fold>
	);
}
