"use client";

import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowRight, GripVertical, MessageCircleQuestion, Pin, PinOff, X } from "lucide-react";
import {
	actionForBinding,
	collectCitations,
	eventBinding,
	formatSideAnchorSnippet,
	messageAnchorId,
	SIDE_ANCHOR_FALLBACK_TEXT,
	SIDE_QUOTE_MAX_CHARS,
	SIDE_QUESTION_MAX_CHARS,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type StagedImageData,
	type TextSelector,
	type TutorCitation,
} from "@/src/core";
import { DICTATION_KEYLESS, dictationFieldState, dictationSurfaceClass, VoiceMicControl, type VoiceMicDictation } from "./dictation";
import { AttachmentTray } from "./attachment-tray";
import { DOCKED_SIDE_THREAD_PADDING } from "@/components/board/layout";
import { SideChatComposer } from "./platform/composer";
import { useFileDropTarget } from "./file-drop-context";
import { SubmittedImages } from "./submitted-images";
import { useAttachmentDraft } from "./use-attachment-draft";
import { VOICE } from "./teacher-voice";
import { cn } from "@/lib/utils";
import { CitationActionsContext } from "./citation-chip";
import { ClassroomText } from "./classroom-text";
import { BrailleSpinner } from "./braille-spinner";
import { highlightArrivalElement } from "@/components/platform/arrival-spotlight";
import { useTranscriptViewportController } from "@/components/transcript-viewport-controller";
import { Button } from "./ui/button";
import { Hint } from "./ui/hint";
import { prefersReducedMotion } from "./motion";
import { fitResizableSideThreadFrame, placeSideThread, resizeSideThread, SIDE_THREAD_WIDTH, type SideThreadFrame, type SideThreadResizeEdge, type SideThreadPlacement, type SideThreadViewport } from "./side-thread-float";
import type { SelectionAction } from "./selection-toolbar";
import type { SideThreadAnchor, SideThreadOpenArgs, SideThreadState } from "./use-side-thread";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";

/** Ask always opens the selected teaching segment's ONE conversation. Cite
 * is an independent action that inserts a chip into the main/thinking field. */
export function createSideQuestionActions({ open }: { open: (args: SideThreadOpenArgs) => void }): SelectionAction[] {
	return [{
		id: "side-ask", label: "Ask", ariaLabel: "Ask a side question about this selection", icon: MessageCircleQuestion, visible: () => true,
		disabledLabel: (capture) => capture.selector.text.length > SIDE_QUOTE_MAX_CHARS ? "Shorten selection" : null,
		onSelect: (capture) => {
			const { text, start, end, prefix, suffix } = capture.selector;
			open({ anchor: { kind: "range", range: capture.range.cloneRange() }, passage: {
				text, sourceMessageId: capture.messageId, selector: { start, end, prefix, suffix },
			} });
			return true;
		},
	}];
}
export function sideThreadPlaceholder(state: SideThreadState): string {
	return state.pendingPassage
		? VOICE.placeholders.sideChatPassage
		: state.messages.length
			? VOICE.placeholders.sideChatFollowUp
			: VOICE.placeholders.sideChatFirst;
}

/** Persistent transcript entry at each teaching segment boundary: renders a
 *  clickable `N side notes` pill in `--ink` on `--ink-wash` once notes exist,
 *  or a quiet `"Side notes"` pill trigger before any side note has been asked. */
export function SideEntryPill({
	segmentId,
	noteCount,
	onOpen,
}: {
	segmentId: string;
	noteCount: number;
	onOpen: (element: HTMLElement) => void;
}) {
	const hasHistory = noteCount > 0;
	return (
		<div className={hasHistory ? "-mt-0.5 flex justify-end" : "-mt-1 flex justify-end"}>
			<Hint label={hasHistory ? "Open side conversation" : "Ask a side question about this part"} side="top">
				<button
					type="button"
					data-testid="side-conversation-button"
					data-side-segment-id={segmentId}
					data-has-history={hasHistory ? "true" : "false"}
					aria-label={hasHistory ? `Open side conversation (${noteCount})` : "Side notes"}
					onClick={(event) => onOpen(event.currentTarget)}
					className={cn(
						"inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 max-sm:min-h-9 max-sm:px-3 font-ui text-xs font-medium transition-colors",
						hasHistory
							? "border-[var(--ink)]/40 bg-[var(--ink-wash)] text-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--on-ink)]"
							: "border-transparent text-[var(--dust)] hover:border-[var(--line)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
					)}
				>
					<MessageCircleQuestion aria-hidden="true" className="size-3.5 shrink-0" />
					<span>{hasHistory ? (noteCount === 1 ? "1 side note" : `${noteCount} side notes`) : "Side notes"}</span>
				</button>
			</Hint>
		</div>
	);
}
export interface SideThreadHandlers {
	dictation?: VoiceMicDictation;
	readDraft?: () => string;
	draft?: string;
	onDraftChange?: (text: string) => void;
	onAsk: (question: string, retry?: boolean, images?: readonly StagedImageData[]) => Promise<boolean>;
	onStop: () => void;
	onExpand?: () => void;
	onFloat: () => void;
	onClose: () => void;
	onCurrentStep?: () => void;
}
function Passage({ text, chatId, sourceMessageId, selector, citation: savedCitation }: { text: string; chatId?: string; sourceMessageId?: string; selector?: Omit<TextSelector, "text">; citation?: TutorCitation }) {
	const actions = useContext(CitationActionsContext);
	const quote = <blockquote className="line-clamp-3 border-l-2 border-[var(--ink)]/50 pl-2 lh-aside text-xs"><ClassroomText variant="inline">{text}</ClassroomText></blockquote>;
	if (!actions?.openSource || (!savedCitation && (!chatId || !sourceMessageId))) return quote;
	const citation: TutorCitation = savedCitation ?? { version: 1, chatId: chatId!, messageId: sourceMessageId!, text,
		...(selector ?? { start: 0, end: text.length, prefix: "", suffix: "" }) };
	return (
		<Hint label="Show in the lesson" side="top">
			<button
				type="button"
				data-testid="side-passage-link"
				aria-label="Show the quoted teacher text"
				className="cursor-pointer rounded-md text-left transition-colors hover:bg-[var(--ink-wash)]/60"
				onClick={(event) => actions.openSource!(citation, event.currentTarget)}
			>
				{quote}
			</button>
		</Hint>
	);
}

/** #451's companion body, rendering the durable raw messages supplied by
 * #487's service. There is no sharing toggle, generated note, or deletion. */
export function SideThreadBody({ state, chatId, draft, readDraft, dictation, onDraftChange, onAsk, onStop, onExpand, onFloat, onClose, onCurrentStep, onDragStart }: {
	state: SideThreadState; chatId?: string; onDragStart?: (event: React.PointerEvent<HTMLElement>) => void;
} & SideThreadHandlers) {
	const controller = useOptionalInteractionLayers();
	const citationActions = useContext(CitationActionsContext);
	const [question, setQuestion] = useState(draft || state.failedQuestion || "");
	const draftRef = useRef(question);
	const draftWriter = useRef(onDraftChange); draftWriter.current = onDraftChange;
	const changeDraft = (text: string) => { draftRef.current = text; setQuestion(text); draftWriter.current?.(text); };
	useEffect(() => {
		if (state.failedQuestion && !draftRef.current.trim()) {
			draftRef.current = state.failedQuestion; setQuestion(state.failedQuestion); draftWriter.current?.(state.failedQuestion);
		}
	}, [state.failedQuestion]);
	useLayoutEffect(() => {
		if (draft !== undefined && draft !== draftRef.current) { draftRef.current = draft; setQuestion(draft); }
	}, [draft]);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const sideViewport = useTranscriptViewportController({
		scrollRef,
		contentRef,
		initial: "instant",
		stageTopPaddingPx: TRANSCRIPT_VIEWPORT_DEFAULTS.sideThreadTopPaddingPx,
		defaultFadeClearancePx: 0,
	});
	useEffect(() => {
		sideViewport.notifyStreamState(state.answering);
	}, [state.answering, sideViewport.notifyStreamState]);
	const sideAttachments = useAttachmentDraft({ mode: "images-only" });
	useFileDropTarget({
		active: true,
		priority: 300,
		policy: "images-only",
		label: "Drop image into side question",
		onAcceptFiles: (files, directories) => sideAttachments.ingestFiles(files, directories),
		onPasteFiles: (files) => sideAttachments.ingestFiles(files),
	});
	useEffect(() => { if (isInteractionScopeEligible(inputRef.current, controller)) inputRef.current?.focus({ preventScroll: true }); }, [state.mode, controller]);
	const arrivedAt = dictation?.outcome?.kind === "inserted" ? dictation.outcome.at : null;
	useEffect(() => {
		if (arrivedAt != null && isInteractionScopeEligible(inputRef.current, controller)) {
			inputRef.current?.focus({ preventScroll: true });
		}
	}, [arrivedAt, controller]);
	const submit = async () => {
		if (state.answering || sideAttachments.busy || !isInteractionScopeEligible(inputRef.current, controller)) return;
		if (dictation?.active) await dictation.finish?.();
		if (!isInteractionScopeEligible(inputRef.current, controller)) return;
		// A dictation flush updates the saved draft synchronously, before
		// React commits its new prop. Never submit the pre-flush local text.
		const sent = readDraft?.() ?? draftRef.current;
		const readyImages = sideAttachments.readyItems.flatMap((item) => (item.image ? [item.image] : []));
		if (!sent.trim() && readyImages.length === 0) return;
		if (await onAsk(sent, false, readyImages.length ? readyImages : undefined)) {
			if ((readDraft?.() ?? draftRef.current) === sent) changeDraft("");
			sideAttachments.clear();
			sideViewport.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
		}
	};
	const last = state.messages.at(-1);
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3 [--lh-size-student:var(--lh-size-side-student)]" data-testid="side-thread" onKeyDown={(event) => {
				if (!isInteractionScopeEligible(event.currentTarget, controller)) return;
				if (dictation && actionForBinding(eventBinding(event.nativeEvent)) === "toggle-dictation") {
					event.preventDefault(); event.stopPropagation(); dictation.toggle();
				} else if (event.key === "Enter") {
					// This companion owns its controls even when docked. Preserve
					// native button activation, but never submit the main question.
					event.stopPropagation();
				}
			}}>
			<div className={`flex items-center gap-1.5 ${onDragStart ? "cursor-grab touch-none select-none active:cursor-grabbing" : ""}`}
				data-testid="side-thread-header" onPointerDown={onDragStart}>
				{onDragStart && <GripVertical aria-hidden="true" className="-ml-1 size-3.5 text-[var(--dust)]" />}
				{state.mode === "popover" ? (
					<>
						<MessageCircleQuestion aria-hidden="true" className="size-3.5 text-[var(--dust)]" />
						<span className="flex-1 font-ui text-xs text-[var(--dust)]">Side question</span>
					</>
				) : (
					<span className="flex-1 font-ui text-xs text-[var(--dust-faint)]">For this step</span>
				)}
				{(state.mode !== "popover" || onExpand) && (
					<Hint label={state.mode === "popover" ? "Pin to side" : "Unpin to float"} side="bottom">
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							aria-label={state.mode === "popover" ? "Dock side conversation" : "Float side conversation"}
							onClick={state.mode === "popover" ? onExpand : onFloat}
						>
							{state.mode === "popover" ? <Pin aria-hidden="true" /> : <PinOff aria-hidden="true" />}
						</Button>
					</Hint>
				)}
				<Hint label="Close" side="bottom">
					<Button type="button" size="icon-xs" variant="ghost" aria-label="Close side conversation" onClick={onClose}>
						<X aria-hidden="true" />
					</Button>
				</Hint>
			</div>
			{state.anchorBlockText &&
				state.anchorBlockText.trim() !== SIDE_ANCHOR_FALLBACK_TEXT &&
				(() => {
					const snippet = formatSideAnchorSnippet(state.anchorBlockText, 110);
					if (!snippet) return null;
					return (
						<Hint label="Jump to anchored passage" side="bottom">
							<button
								type="button"
								data-testid="side-thread-anchor-cue"
								onClick={(event) => {
									const esc = (id: string) =>
										typeof CSS !== "undefined" && typeof CSS.escape === "function"
											? CSS.escape(id)
											: id.replace(/"/g, '\\"');
									let target =
										document.getElementById(messageAnchorId(state.segmentId)) ??
										document.querySelector<HTMLElement>(`[data-source-message="${esc(state.segmentId)}"]`);
									if (target) {
										target.scrollIntoView({
											behavior: prefersReducedMotion() ? "auto" : "smooth",
											block: "center",
										});
										highlightArrivalElement(target, { kind: "source", durationMs: 2200 });
										return;
									}
									// Fallback for segments anchored to tool-only steps (e.g. probe_done) or
									// predating the loaded tail: jump via the thread's first quoted citation or segment id.
									let firstCitation: TutorCitation | undefined;
									for (const msg of state.messages) {
										for (const raw of msg.quoteCitations ?? []) {
											const parsed = collectCitations(raw)[0]?.citation;
											if (parsed) {
												firstCitation = parsed;
												break;
											}
										}
										if (firstCitation) break;
									}
									if (firstCitation) {
										if (citationActions?.openSource) {
											citationActions.openSource(firstCitation, event.currentTarget);
											return;
										}
										target =
											document.getElementById(messageAnchorId(firstCitation.messageId)) ??
											document.querySelector<HTMLElement>(`[data-source-message="${esc(firstCitation.messageId)}"]`);
										if (target) {
											target.scrollIntoView({
												behavior: prefersReducedMotion() ? "auto" : "smooth",
												block: "center",
											});
											highlightArrivalElement(target, { kind: "source", durationMs: 2200 });
											return;
										}
									}
									if (chatId && citationActions?.openSource) {
										citationActions.openSource(
											{
												version: 1,
												chatId,
												messageId: state.segmentId,
												text: "",
												start: 0,
												end: 0,
												prefix: "",
												suffix: "",
											},
											event.currentTarget,
										);
									}
								}}
								className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)]/70 bg-[var(--board)]/55 px-2.5 py-1 text-left font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
							>
								<Pin aria-hidden="true" className="size-3 shrink-0 text-[var(--ink)]/75" />
								<span className="min-w-0 flex-1 truncate">
									<ClassroomText variant="inline">{snippet}</ClassroomText>
								</span>
							</button>
						</Hint>
					);
				})()}
			<div className="relative flex min-h-0 flex-1 flex-col">
				<div ref={scrollRef} data-side-scroll="" className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] [--lh-prose-size:var(--lh-size-side-prose)] [--lh-prose-leading:1.58]">
					<div ref={contentRef} className="flex flex-col gap-3">
					{state.messages.map((message, idx) => (
						<div
							key={message.id}
							data-testid={message.role === "user" ? "side-learner-message" : "side-helper-message"}
							data-transcript-anchor=""
							data-turn-stage-anchor={message.role === "user" ? "true" : undefined}
							data-turn-ordinal={String(idx)}
							className={message.role === "user" ? "ml-auto flex w-fit max-w-[70%] flex-col gap-1.5 rounded-xl border border-[var(--ink)]/14 bg-[color-mix(in_oklab,var(--ink-wash)_30%,transparent)] px-3 py-1.5 lh-student leading-[1.52] [overflow-wrap:anywhere]" : "flex flex-col gap-1.5 lh-prose"}
						>
							{message.quotes?.map((quote, index) => <Passage key={index} text={quote} citation={collectCitations(message.quoteCitations?.[index] ?? "")[0]?.citation} />)}
							{message.role === "user" && message.images && message.images.length > 0 && <SubmittedImages images={message.images} />}
							{message.role === "user" ? (message.text && <ClassroomText mode="static" className="lh-student text-[length:inherit]! leading-[inherit]! [&_p]:my-0">{message.text}</ClassroomText>) : <ClassroomText mode="static">{message.text}</ClassroomText>}
							{message.stopped && <span className="font-ui text-xs text-[var(--dust)]">Stopped</span>}
							{message.error && <span role="alert" className="text-xs text-[var(--miss)]">{message.error}</span>}
						</div>
					))}
					{state.answering && <div data-testid="side-streaming-answer" data-transcript-anchor="" className="lh-prose">
						{state.streamText ? <ClassroomText streaming>{state.streamText}</ClassroomText> : <BrailleSpinner label="Answering" />}
					</div>}
					{state.error && <p role="alert" className="text-xs text-[var(--miss)]">{state.error}</p>}
					{!state.answering && (last?.role === "user" || (last?.role === "assistant" && last.error !== undefined)) && (
						<button type="button" className="self-start font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)]" onClick={() => void onAsk("", true)}>Retry answer</button>
					)}
					<div data-transcript-tail="" aria-hidden="true" className="-mt-3 h-0 w-full shrink-0" />
					<div data-turn-stage-runway="" aria-hidden="true" className="-mt-3 w-full shrink-0" style={{ height: sideViewport.stageRunwayPx }} />
					</div>
				</div>
				{sideViewport.pillVariant !== "hidden" && (
					<Button
						type="button"
						variant="outline"
						size={sideViewport.pillVariant === "more-below" ? "sm" : "icon-xs"}
						aria-label={sideViewport.pillVariant === "more-below" ? "More below — scroll to latest" : "Scroll to latest"}
						data-testid={sideViewport.pillVariant === "more-below" ? "side-more-below-pill" : "side-scroll-to-latest-pill"}
						onClick={() => void sideViewport.jumpToBottom("smooth")}
						className={cn(
							"absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border-[var(--line)] bg-[var(--board-raised)]/95 font-ui text-xs text-[var(--chalk-soft)] shadow-sm backdrop-blur-sm hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
							sideViewport.pillVariant === "more-below" ? "h-7 gap-1 px-2.5" : "size-7 px-0",
						)}
					>
						{sideViewport.pillVariant === "more-below" && <span>More below</span>}
						<ArrowDown className="size-3" aria-hidden="true" />
					</Button>
				)}
			</div>
			<div className="flex flex-col gap-1.5">
				{onCurrentStep && <button type="button" data-testid="side-current-step" className="flex items-center gap-1.5 self-start font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)]" onClick={onCurrentStep}>
					Go to current step <ArrowRight aria-hidden="true" className="size-3.5" />
				</button>}
				{state.pendingPassage && <Passage text={state.pendingPassage.text} chatId={chatId} sourceMessageId={state.pendingPassage.sourceMessageId} selector={state.pendingPassage.selector} />}
				{dictation?.error && (
					<p role="alert" className="font-ui text-xs text-[var(--miss)]">
						{dictation.error === DICTATION_KEYLESS ? VOICE.mic.keylessAction : dictation.error}
					</p>
				)}
				<AttachmentTray
					compact
					stagedItems={sideAttachments.items}
					notice={sideAttachments.notice}
					noticeSeq={sideAttachments.noticeSeq}
					highlightedId={sideAttachments.highlightedId}
					announcement={sideAttachments.announcement}
					onRemoveStaged={sideAttachments.remove}
					onDismissNotice={sideAttachments.dismissNotice}
					returnFocusRef={inputRef}
				/>
				<SideChatComposer
					value={question}
					onChange={(next) => {
						dictation?.clearOutcome?.();
						changeDraft(next);
					}}
					onSend={() => void submit()}
					onStop={onStop}
					onEscape={() => {
						if (dictation?.active) dictation.cancel?.();
						else onClose();
					}}
					onAttachImages={(files) => sideAttachments.ingestFiles(files)}
					busy={state.answering}
					canSend={state.answering || sideAttachments.busy ? false : Boolean(question.trim() || dictation?.active || sideAttachments.hasReadyItems)}
					attachmentsBusy={sideAttachments.busy}
					inputRef={inputRef}
					placeholder={sideThreadPlaceholder(state)}
					maxLength={SIDE_QUESTION_MAX_CHARS}
					dictationState={dictationFieldState(dictation)}
					dictationSurfaceClassName={dictationSurfaceClass(dictation)}
					dictationSlot={
						dictation ? (
							<VoiceMicControl
								dictation={dictation}
								size="sm"
								testId="side-dictation-toggle"
								meterTestId="side-input-meter"
								idleAriaLabel="Start side dictation"
								activeAriaLabel="Finish side dictation"
							/>
						) : undefined
					}
				/>
			</div>
		</div>
	);
}

function anchorRect(anchor: SideThreadAnchor, composer: () => HTMLElement | null) {
	if (anchor.kind === "range") {
		const lines = Array.from(anchor.range.getClientRects()).filter((rect) => rect.width || rect.height);
		if (lines.length) return lines.at(-1)!;
	}
	const element = anchor.kind === "element"
		? anchor.element
		: composer()?.closest('[data-testid="composer"]')?.parentElement
			?? composer()
			?? document.querySelector<HTMLElement>('[data-testid="question-dock-bar"], [data-testid="practice-dock-bar"], [data-testid="question-dock"], [data-testid="plugin-question-dock"], [data-testid="practice-dock"]');
	if (element?.isConnected) return element.getBoundingClientRect();
	const width = Math.min(SIDE_THREAD_WIDTH, Math.max(0, window.innerWidth - 16));
	return new DOMRect(Math.max(8, window.innerWidth - width - 24), Math.max(80, window.innerHeight - 24), width, 0);
}

function sideThreadViewport(): SideThreadViewport {
	const viewport: SideThreadViewport = { width: window.innerWidth, height: window.innerHeight };
	const header = document.querySelector<HTMLElement>("[data-board-title]")?.closest("header");
	if (header) {
		const bottom = header.getBoundingClientRect().bottom;
		if (Number.isFinite(bottom) && bottom > 0 && bottom < window.innerHeight * 0.4) viewport.headerBottom = bottom;
	}
	const root = document.documentElement;
	if (root.classList.contains("lh-electron") && root.dataset.lhPlatform === "darwin") {
		const css = getComputedStyle(root);
		const zoom = Number.parseFloat(css.getPropertyValue("--lh-zoom")) || 1;
		const width = Number.parseFloat(css.getPropertyValue("--lh-traffic-lights-width")) / zoom;
		const height = Number.parseFloat(css.getPropertyValue("--lh-traffic-lights-height")) / zoom;
		if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) viewport.trafficLights = { width, height };
	}
	return viewport;
}

const RESIZE_HANDLES: { edge: SideThreadResizeEdge; className: string }[] = [
	{ edge: "n", className: "inset-x-3 top-0 h-2 cursor-ns-resize" },
	{ edge: "s", className: "inset-x-3 bottom-0 h-2 cursor-ns-resize" },
	{ edge: "w", className: "inset-y-3 left-0 w-2 cursor-ew-resize" },
	{ edge: "e", className: "inset-y-3 right-0 w-2 cursor-ew-resize" },
	{ edge: "nw", className: "left-0 top-0 size-3 cursor-nwse-resize" },
	{ edge: "ne", className: "right-0 top-0 size-3 cursor-nesw-resize" },
	{ edge: "sw", className: "bottom-0 left-0 size-3 cursor-nesw-resize" },
	{ edge: "se", className: "bottom-0 right-0 size-3 cursor-nwse-resize" },
];

/** Retains #451's anchored placement and draggable header; all eight
 * borders/corners resize the floating window without changing the dock.
 * Render as native session content, not a body portal: whole-session surfaces
 * must cover/inactivate this companion without closing it or losing its draft. */
export function SideThreadPopover({ state, chatId, composer, ...handlers }: { state: SideThreadState; chatId: string; composer: () => HTMLElement | null } & SideThreadHandlers) {
	const controller = useOptionalInteractionLayers();
	const boxRef = useRef<HTMLDivElement>(null);
	const [placement, setPlacement] = useState<SideThreadPlacement | null>(null);
	const [frame, setFrame] = useState<SideThreadFrame | null>(null);
	const frameRef = useRef(frame); frameRef.current = frame;
	const stateRef = useRef(state); stateRef.current = state;
	useLayoutEffect(() => {
		let raf = 0;
		const place = () => {
			const box = boxRef.current;
			if (!box) return;
			const viewport = sideThreadViewport();
			const frame = frameRef.current;
			if (frame) {
				const next = fitResizableSideThreadFrame(frame, viewport);
				if (next.x !== frame.x || next.y !== frame.y || next.width !== frame.width || next.height !== frame.height) setFrame(next);
				return;
			}
			const current = stateRef.current;
			const rect = anchorRect(current.anchor, composer);
			const content = box.firstElementChild as HTMLElement | null;
			const scroller = box.querySelector<HTMLElement>("[data-side-scroll]");
			const natural = (content?.scrollHeight ?? 0) + (scroller ? scroller.scrollHeight - scroller.clientHeight : 0);
			setPlacement(placeSideThread({ kind: current.anchor.kind === "composer" ? "composer" : "rect", rect,
				viewport, contentHeight: natural + 26 }));
		};
		const rePlace = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
		place();
		// ResizeObserver replaces character-level MutationObserver so streaming tokens
		// never re-anchor the popover on every character; while actively streaming we
		// freeze vertical origin so the popover expands calmly downward.
		const ro = typeof ResizeObserver !== "undefined"
			? new ResizeObserver(() => {
				if (stateRef.current.answering) return;
				rePlace();
			})
			: null;
		if (ro && boxRef.current) ro.observe(boxRef.current);
		const chromeObserver = new MutationObserver(rePlace);
		chromeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-lh-platform"] });
		// Deliberately no capture-phase window scroll listener (Initiative 18):
		// once placed, a floating side question stays bolted in viewport space
		// instead of firing setPlacement React commits on every main transcript scroll.
		window.addEventListener("resize", rePlace);
		return () => { cancelAnimationFrame(raf); ro?.disconnect(); chromeObserver.disconnect(); window.removeEventListener("resize", rePlace); };
	}, [composer]);
	const placed = placement !== null;
	useEffect(() => {
		if (placed && isInteractionScopeEligible(boxRef.current, controller)) boxRef.current?.querySelector<HTMLElement>('[data-testid="side-thread-input"]')?.focus({ preventScroll: true });
	}, [placed, controller]);
	const track = (event: React.PointerEvent<HTMLElement>, onMove: (event: PointerEvent) => void) => {
		const handle = event.currentTarget; handle.setPointerCapture(event.pointerId);
		const end = () => { handle.removeEventListener("pointermove", onMove); handle.removeEventListener("pointerup", end); handle.removeEventListener("pointercancel", end); };
		handle.addEventListener("pointermove", onMove); handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
	};
	const currentFrame = (): SideThreadFrame => { const rect = boxRef.current!.getBoundingClientRect(); return frameRef.current ?? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }; };
	const startDrag = (event: React.PointerEvent<HTMLElement>) => {
		if (event.button !== 0 || (event.target as Element).closest("button") || !boxRef.current) return;
		event.preventDefault(); const start = currentFrame();
		const dx = event.clientX - start.x; const dy = event.clientY - start.y; setFrame(start);
		track(event, (move) => setFrame(fitResizableSideThreadFrame({ ...start, x: move.clientX - dx, y: move.clientY - dy }, sideThreadViewport())));
	};
	const startResize = (event: React.PointerEvent<HTMLElement>, edge: SideThreadResizeEdge) => {
		if (event.button !== 0 || !boxRef.current) return;
		event.preventDefault(); const start = currentFrame(); const origin = { x: event.clientX, y: event.clientY }; setFrame(start);
		track(event, (move) => setFrame(resizeSideThread(start, edge, { x: move.clientX - origin.x, y: move.clientY - origin.y }, sideThreadViewport())));
	};
	const style: React.CSSProperties = frame ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height }
		: placement ? { ...placement.style, maxHeight: placement.maxHeight } : { left: 0, top: 0, visibility: "hidden" };
	return <div ref={boxRef} role="dialog" aria-label="Side question" data-testid="side-thread-popover"
		style={{ position: "fixed", zIndex: 60, ...style }} className="lh-no-drag flex flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_88%,transparent)] p-3 text-sm shadow-xl backdrop-blur-[18px]">
		<SideThreadBody key={state.threadId} state={state} chatId={chatId} {...handlers} onDragStart={startDrag} />
		{RESIZE_HANDLES.map(({ edge, className }) => <div key={edge} aria-hidden="true" data-side-resize={edge}
			data-testid={edge === "s" ? "side-thread-resize" : `side-thread-resize-${edge}`} className={`absolute touch-none ${className}`}
			onPointerDown={(event) => startResize(event, edge)} />)}
	</div>;
}
export function SideThreadPanel({ children }: { children: ReactNode }) {
	return <aside aria-label="Side question" data-testid="side-thread-panel" className={cn("flex w-[22rem] shrink-0 flex-col border-l border-[var(--line)] bg-[var(--board-raised)]", DOCKED_SIDE_THREAD_PADDING)}>{children}</aside>;
}
