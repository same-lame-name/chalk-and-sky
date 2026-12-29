"use client";

import { ArrowRightIcon } from "lucide-react";
import type { LhViewPart } from "@/src/core";
import { readPluginQuestionAnswer, readPluginQuestionCancellation } from "@/src/core";
import { singleLineStem } from "@/components/answered-card";
import { BoardActivityRow } from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { Fold } from "@/components/fold";
import { safeFirstSentence } from "@/components/practice-cards";
import { QuestionPreview } from "@/components/question-preview";
import { extractOutcomeVerdict, extractPayloadLanguage } from "@/components/room/plugin-board-summary";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { usePlugins } from "./plugins";
import { SubmittedImages } from "./submitted-images";
import { PluginQuestionAnswered } from "./plugin-question-slots";

/** Visibility boundary precedes all generic tool/input/error rendering. */
export function PluginQuestionPart({
	part,
	chatId,
	isPastExchange = false,
	isHistoricalLoad = false,
}: {
	part: LhViewPart;
	chatId: string;
	isPastExchange?: boolean;
	isHistoricalLoad?: boolean;
}) {
	const { snapshot: plugins } = usePlugins();
	const annotation = part.pluginQuestion;
	if (!annotation) return null;
	if (annotation.status === "posed") {
		const snapshot = annotation.snapshot;
		const answer = readPluginQuestionAnswer(part.result?.details ?? part.output, snapshot);
		if (answer) {
			const registration = plugins.questionRenderers?.find(
				(entry) =>
					entry.pluginId === snapshot.pluginId &&
					entry.renderer.id === snapshot.typeId &&
					entry.renderer.supportedContractVersions.includes(snapshot.contractVersion),
			);
			const stem = singleLineStem(snapshot.input.question);
			const language = extractPayloadLanguage(snapshot.input.payload);
			const verdict = extractOutcomeVerdict(answer.grading);
			const thinkingSnippet = answer.thinking?.trim() ? safeFirstSentence(answer.thinking.trim()) : "";
			const framingLabel = snapshot.input.type === "predict" ? VOICE.framing.predict : snapshot.label;
			const initialOpen = !isHistoricalLoad && !isPastExchange;
			return (
				<Fold
					testId="plugin-question-fold"
					mark={verdict ? <TeacherMark kind={verdict.markKind} srText={verdict.label} /> : undefined}
					hideMarkWhenOpen={Boolean(verdict)}
					summary={
						<>
							<span className="font-medium not-italic text-[var(--chalk-soft)] transition-colors group-hover:text-[var(--chalk)]">
								<QuestionPreview>{stem || snapshot.label}</QuestionPreview>
							</span>
							{thinkingSnippet ? (
								<>
									<ArrowRightIcon aria-hidden="true" className="mx-1.5 inline size-3 shrink-0 align-[-0.1em] text-[var(--dust-faint)]" />
									“<span className="text-[var(--ink)]"><ClassroomText variant="inline">{thinkingSnippet}</ClassroomText></span>”
								</>
							) : null}
						</>
					}
					openSummary={<span>{framingLabel}</span>}
					trailing={
						verdict ? (
							<span className={verdict.toneClass}>{verdict.label}</span>
						) : (
							language ?? snapshot.label
						)
					}
					defaultOpen={initialOpen}
					lazyBody={isHistoricalLoad && !initialOpen}
					foldWhen={isPastExchange}
					bodyClassName="pt-2"
				>
					<PluginQuestionAnswered
						snapshot={snapshot}
						answer={answer}
						chatId={chatId}
						registration={registration}
						headerMode="embedded"
					/>
					<SubmittedImages images={answer.images?.answer} />
				</Fold>
			);
		}
		const cancellation = readPluginQuestionCancellation(part.result?.details ?? part.output, snapshot);
		if (cancellation) {
			const stem = singleLineStem(snapshot.input.question);
			if (!snapshot.input.question?.trim()) {
				return <BoardActivityRow state="note" testId="plugin-question-dismissed" label="Question dismissed" />;
			}
			return (
				<div data-testid="plugin-question-dismissed">
					<Fold
						testId="plugin-question-dismissed-fold"
						mark={<TeacherMark kind="set-aside" srText="Dismissed" />}
						summary={
							<span className="font-medium not-italic text-[var(--chalk-soft)] transition-colors group-hover:text-[var(--chalk)]">
								<QuestionPreview>{stem || snapshot.label}</QuestionPreview>
							</span>
						}
						trailing={<span className="shrink-0 font-ui text-xs not-italic text-[var(--dust)]">dismissed</span>}
						defaultOpen={false}
						bodyClassName="pt-2"
					>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-3.5 text-sm text-[var(--chalk)]">
							<ClassroomText variant="static-block">{snapshot.input.question}</ClassroomText>
						</div>
					</Fold>
				</div>
			);
		}
	}
	const unavailable = annotation.status === "unreadable" || part.state === "output-error";
	return (
		<BoardActivityRow
			state={unavailable ? "error" : "active"}
			testId="plugin-question-status"
			label={unavailable ? "Question unavailable" : "Preparing question…"}
		/>
	);
}
