"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { freezePluginQuestionValue, clonePluginQuestionJson, type PluginQuestionMountContext, type PluginQuestionAnswer, type PluginQuestionSnapshot, type PluginQuestionGradingOutcome } from "@/src/core";
import type { PluginCleanup } from "@/src/core";
import type { QuestionRendererRegistration } from "./plugin-manager";
import { ClassroomText } from "./classroom-text";
import { extractOutcomeVerdict, extractPayloadLanguage } from "./room/plugin-board-summary";
import { TeacherMark } from "./teacher-mark";
import { ThinkingBlock } from "./thinking-block";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function questionMountContext(snapshot: PluginQuestionSnapshot, chatId: string, signal: AbortSignal): PluginQuestionMountContext {
	return Object.freeze({ input: freezePluginQuestionValue(clonePluginQuestionJson(snapshot.input)) as unknown as PluginQuestionSnapshot["input"], chatId, questionId: snapshot.questionId, contractVersion: snapshot.contractVersion, variant: snapshot.variant, signal });
}

export function PluginQuestionPresentation({ snapshot, chatId, registration, answer, failed, headerRoot, footerRoot }: {
	snapshot: PluginQuestionSnapshot; chatId: string; registration?: QuestionRendererRegistration; answer?: PluginQuestionAnswer; failed?: () => void; headerRoot?: RefObject<HTMLElement | null>; footerRoot?: RefObject<HTMLElement | null>;
}) {
	const root = useRef<HTMLDivElement>(null);
	const [unavailable, setUnavailable] = useState(false);
	const mount = answer ? registration?.renderer.mountAnswered : registration?.renderer.mountQuestion;
	const failure = useRef(failed); failure.current = failed;
	useIsoLayoutEffect(() => {
		setUnavailable(false);
		if (!mount || !root.current) return;
		const controller = new AbortController();
		const container = root.current.ownerDocument.createElement("div");
		root.current.append(container);
		// All slots belong to this mount generation. Late callbacks and async
		// cleanup can only mutate detached children, never a replacement's UI.
		const headerContainer = answer && headerRoot?.current ? container.ownerDocument.createElement("span") : undefined;
		if (headerContainer) {
			headerContainer.className = "inline-flex items-center";
			headerRoot!.current!.append(headerContainer);
		}
		const footerContainer = answer && footerRoot?.current ? container.ownerDocument.createElement("div") : undefined;
		if (footerContainer) footerRoot!.current!.append(footerContainer);
		let cleanup: void | PluginCleanup;
		const dispose = (value: void | PluginCleanup) => { try { if (value) void Promise.resolve(value()).catch(() => {}); } catch {} };
		const release = () => {
			controller.abort();
			const value = cleanup; cleanup = undefined;
			dispose(value);
			container.remove(); headerContainer?.remove(); footerContainer?.remove();
		};
		const fail = () => {
			if (controller.signal.aborted) return;
			release(); setUnavailable(true); failure.current?.();
		};
		const context = questionMountContext(snapshot, chatId, controller.signal);
		try {
			Promise.resolve(mount(container, answer ? Object.freeze({ ...context, answer: freezePluginQuestionValue(clonePluginQuestionJson(answer.answer)), ...(snapshot.requiresGrading && answer.grading !== undefined ? { grading: freezePluginQuestionValue(clonePluginQuestionJson(answer.grading)) as PluginQuestionGradingOutcome } : {}), ...(headerContainer ? { headerContainer } : {}), ...(footerContainer ? { footerContainer } : {}) }) : context as never)).then(value => {
				if (controller.signal.aborted) dispose(value); else cleanup = value;
			}, fail);
		} catch { fail(); }
		return release;
		// Stable saved identity: canonical adoption does not remount slots.
	}, [mount, snapshot.questionId, chatId, headerRoot, footerRoot]);
	const fallback = !mount || unavailable;
	return <>
		{/* Keep the host root attached even during fallback so a replacement
		    generation can mount immediately; each mount still owns its child. */}
		<div ref={root} hidden={fallback} />
		{fallback && (answer
			? <div className="whitespace-pre-wrap text-sm">{typeof answer.answer === "string" ? answer.answer : JSON.stringify(answer.answer, null, 2)}</div>
			: <ClassroomText>{snapshot.input.question}</ClassroomText>)}
	</>;
}

export function PluginQuestionAnswered({
	snapshot,
	answer,
	chatId,
	registration,
	headerMode = "standalone",
}: {
	snapshot: PluginQuestionSnapshot;
	answer: PluginQuestionAnswer;
	chatId: string;
	registration?: QuestionRendererRegistration;
	headerMode?: "standalone" | "embedded";
}) {
	const headerRoot = useRef<HTMLSpanElement>(null);
	const footerRoot = useRef<HTMLDivElement>(null);
	const language = extractPayloadLanguage(snapshot.input.payload);
	const verdict = extractOutcomeVerdict(answer.grading);
	return <>
		{/* Reading precedes the question, exactly as in native answered cards.
		    Never render an empty thinking disclosure when the learner wrote nothing
		    and attached no images to that channel. */}
		{(Boolean(answer.readingThinking?.trim()) || !!answer.images?.readingThinking?.length) && <ThinkingBlock
			testId="reading-thinking-block" label="your thinking" text={answer.readingThinking ?? ""} images={answer.images?.readingThinking} defaultOpen
		/>}
		<div data-testid="plugin-question-answered" className="rounded-[14px] border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-[var(--chalk)]">
			{headerMode === "embedded" ? (
				<div
					data-testid="plugin-question-verdict-header"
					className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--line)]/60 pb-2.5 font-ui text-xs font-medium text-[var(--dust)]"
				>
					<span className="inline-flex min-w-0 items-center gap-2">
						{verdict ? <TeacherMark kind={verdict.markKind} size="sm" srText="" /> : null}
						<span className="truncate text-[var(--chalk-soft)]">
							{language ?? snapshot.label}
						</span>
					</span>
					<span ref={headerRoot} className="inline-flex shrink-0 items-center" />
				</div>
			) : (
				<div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--dust)]">{snapshot.label}<span ref={headerRoot} className="inline-flex items-center" /></div>
			)}
			<PluginQuestionPresentation snapshot={snapshot} answer={answer} chatId={chatId} registration={registration} headerRoot={headerRoot} footerRoot={footerRoot} />
			{(Boolean(answer.thinking?.trim()) || !!answer.images?.thinking?.length) && <ThinkingBlock
				testId="your-thinking" label="your thinking" text={answer.thinking ?? ""} images={answer.images?.thinking} inCard
			/>}
			<div ref={footerRoot} />
		</div>
	</>;
}
