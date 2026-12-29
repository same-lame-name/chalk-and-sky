"use client";

import { lazy, Suspense } from "react";
import { MessageCircleQuestionIcon } from "lucide-react";
import { SurfaceRegion } from "@/components/plugin-surfaces";
import { SelectionToolbar, type SelectionAction } from "@/components/selection-toolbar";
import { CitationCommentPopover } from "@/components/citation-comment-popover";
import type { CitationEditTarget } from "@/components/citation-actions";
import { AbortTurnDialog, type AbortMode } from "@/components/abort-turn-dialog";
import { CompanionSidebar, type CompanionPanelItem } from "@/components/companion-sidebar";
import { DOCKED_SIDE_THREAD_PADDING } from "@/components/board/layout";
import { PlanSlot } from "@/components/board/plan-slot";
import { TeacherMark } from "@/components/teacher-mark";
import { SideThreadBody } from "@/components/side-thread";
import type { useSideThread } from "@/components/use-side-thread";
import type { Dictation } from "@/components/dictation";
import { VOICE } from "@/components/teacher-voice";
import type {
	FigureFocusOptions,
	SessionImage,
} from "@/components/session-mermaid-context";
import type { LayoutNode, PlanFallbackSeed, PlanSteerAvailability } from "@/components/plan-block";
import { useChatRoom } from "@/components/room/chat-room-context";
import type { LhMessage, LhViewMessage, PlanNodeStatus, PluginSurfaceTarget, SidebarMode } from "@/src/core";

const loadMermaidOverlay = () => import("@/components/session-overlay");
const LazyMermaidOverlay = lazy(() =>
	loadMermaidOverlay().then((m) => ({ default: m.MermaidOverlay })),
);

const loadPlanPopup = () => import("@/components/plan-block");
const LazyPlanPopup = lazy(() =>
	loadPlanPopup().then((m) => ({ default: m.PlanPopup })),
);

/** Preload PlanPopup chunk on hover/focus so Map opens instantaneously. */
export function preloadPlanPopup(): void {
	void loadPlanPopup();
}

export type ChatFigureFocus =
	| ({ svg: string } & FigureFocusOptions)
	| {
			inlineSvg: string;
			inlineWrapperClassName?: string;
			inlineLanguage?: string;
			inlineBox?: { w: number; h: number };
			title?: string;
			caption?: string;
			darkAdapted?: boolean;
			plateTone?: "canvas" | "paper" | "chalk";
			copySourceText?: string;
			canTogglePlate?: boolean;
			onTogglePlate?: (nextDarkAdapted: boolean) => void;
			onDownload?: () => void;
	  }
	| { image: SessionImage };

export interface ChatSurfaceOverlaysProps {
	surfaceTarget?: PluginSurfaceTarget;
	mermaidFocus: string | null;
	figureFocus: ChatFigureFocus | null;
	onCloseMermaid: () => void;
	onCloseFigure: () => void;
	planOpen: boolean;
	messages: readonly LhViewMessage[];
	nativeMessages?: readonly LhMessage[];
	effectivePlanFallback: PlanFallbackSeed | null;
	planSteerAvailability: PlanSteerAvailability;
	onClosePlan: () => void;
	onJumpToStep: (nodeId: string) => void;
	onSteerStep: (node: LayoutNode, status: PlanNodeStatus) => void;
	transcriptElement: HTMLElement | null;
	selectionActions: readonly SelectionAction[];
	citationEdit: CitationEditTarget | null;
	citeInput: () => HTMLElement | null;
	onCloseCitationEdit: () => void;
	onSendComposer: () => void;
	abortAsk: AbortMode | null;
	onCloseAbortAsk: () => void;
	onConfirmAbort: (mode: AbortMode) => void;
}

/**
 * Session-scoped overlays (`SurfaceRegion` carrying `MermaidOverlay`, `PlanPopup`,
 * `SelectionToolbar`, and `CitationCommentPopover`) plus `AbortTurnDialog`.
 */
export function ChatSurfaceOverlays({
	surfaceTarget,
	mermaidFocus,
	figureFocus,
	onCloseMermaid,
	onCloseFigure,
	planOpen,
	messages,
	nativeMessages,
	effectivePlanFallback,
	planSteerAvailability,
	onClosePlan,
	onJumpToStep,
	onSteerStep,
	transcriptElement,
	selectionActions,
	citationEdit,
	citeInput,
	onCloseCitationEdit,
	onSendComposer,
	abortAsk,
	onCloseAbortAsk,
	onConfirmAbort,
}: ChatSurfaceOverlaysProps) {
	const {
		state: { modeReadOnly, busy },
		meta: { composerInputRef },
	} = useChatRoom();
	return (
		<>
			<SurfaceRegion target={surfaceTarget}>
				{(mermaidFocus !== null || figureFocus !== null) && (
					<Suspense fallback={null}>
						{mermaidFocus !== null && (
							<LazyMermaidOverlay chart={mermaidFocus} onClose={onCloseMermaid} />
						)}
						{figureFocus !== null && (
							<LazyMermaidOverlay {...figureFocus} onClose={onCloseFigure} />
						)}
					</Suspense>
				)}
				{planOpen && (
					<Suspense fallback={null}>
						<LazyPlanPopup
							messages={messages}
							nativeMessages={nativeMessages}
							planFallback={effectivePlanFallback}
							onClose={onClosePlan}
							onJumpToStep={onJumpToStep}
							onSteerStep={modeReadOnly ? undefined : onSteerStep}
							steerAvailability={planSteerAvailability}
						/>
					</Suspense>
				)}
				<SelectionToolbar viewport={transcriptElement} actions={selectionActions} />
				{citationEdit && (
					<CitationCommentPopover
						key={`${citationEdit.start}:${citationEdit.link}`}
						target={citationEdit}
						transcript={transcriptElement}
						composer={() => (citationEdit.input?.isConnected ? citationEdit.input : citeInput())}
						onClose={onCloseCitationEdit}
						onSend={() => {
							const input = citationEdit.input?.isConnected ? citationEdit.input : citeInput();
							if (input === composerInputRef.current) onSendComposer();
							else if (input) {
								requestAnimationFrame(() =>
									input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })),
								);
							}
						}}
					/>
				)}
			</SurfaceRegion>
			<AbortTurnDialog mode={abortAsk} onClose={onCloseAbortAsk} onConfirm={onConfirmAbort} busy={busy} />
		</>
	);
}

export interface ChatCompanionPaneProps {
	messages: readonly LhViewMessage[];
	nativeMessages?: readonly LhMessage[];
	effectivePlanFallback: PlanFallbackSeed | null;
	planSteerAvailability: PlanSteerAvailability;
	planOpen: boolean;
	onJumpToStep: (nodeId: string) => void;
	onSteerStep: (node: LayoutNode, status: PlanNodeStatus) => void;
	sideThread: ReturnType<typeof useSideThread>;
	sideDictationFor: (id: string) => Dictation;
	onCloseSideThread: () => void;
	onGoToCurrentSideStep?: () => void;
	hasRightPluginPanels: boolean;
	companionOpen: boolean;
	companionTab: string;
	companionMode: SidebarMode;
	companionMounted: boolean;
	initialCompanionWidthPx?: number | null;
	hasExplicitCompanionPref: boolean;
	onSelectTab: (id: string) => void;
	onCloseCompanion: () => void;
	onHideCompanionLocal: () => void;
	extraCompanionPanels?: readonly CompanionPanelItem[];
}

/**
 * Right CompanionSidebar assembly hosting the embedded Lesson Plan panel,
 * Practice Agenda panel (via `extraCompanionPanels`), docked Side Thread panel,
 * and any plugin-registered right panels.
 */
export function ChatCompanionPane({
	messages,
	nativeMessages,
	effectivePlanFallback,
	planSteerAvailability,
	planOpen,
	onJumpToStep,
	onSteerStep,
	sideThread,
	sideDictationFor,
	onCloseSideThread,
	onGoToCurrentSideStep,
	hasRightPluginPanels,
	companionOpen,
	companionTab,
	companionMode,
	companionMounted,
	initialCompanionWidthPx,
	hasExplicitCompanionPref,
	onSelectTab,
	onCloseCompanion,
	onHideCompanionLocal,
	extraCompanionPanels,
}: ChatCompanionPaneProps) {
	const {
		state: { chatId, planTree, modeReadOnly },
		actions: { openPlan: onOpenPlan },
	} = useChatRoom();
	const panels: CompanionPanelItem[] = [
		...(extraCompanionPanels ?? []),
		...(planTree
			? [
					{
						id: "plan",
						label: "Plan",
						title: VOICE.plan.title,
						icon: <TeacherMark kind="plan-current" size="sm" />,
						width: "default" as const,
						content: (
							<PlanSlot
								embedded
								messages={messages}
								nativeMessages={nativeMessages}
								planFallback={effectivePlanFallback}
								onOpen={onOpenPlan}
								onJumpToStep={onJumpToStep}
								onSteerStep={modeReadOnly ? undefined : onSteerStep}
								steerAvailability={planSteerAvailability}
							/>
						),
					} satisfies CompanionPanelItem,
				]
			: []),
		...(sideThread.state?.mode === "panel"
			? [
					{
						id: "side-thread",
						label: "Side note",
						title: "Side question",
						icon: <MessageCircleQuestionIcon aria-hidden="true" className="size-3.5" />,
						width: "wide" as const,
						content: (
							<div className={`flex min-h-0 flex-1 flex-col ${DOCKED_SIDE_THREAD_PADDING}`}>
								<SideThreadBody
									key={sideThread.state.threadId}
									state={sideThread.state}
									chatId={chatId}
									draft={sideThread.draftFor(sideThread.state.threadId)}
									readDraft={sideThread.draftFor.bind(null, sideThread.state.threadId)}
									dictation={sideDictationFor(sideThread.state.threadId)}
									onDraftChange={sideThread.saveDraft.bind(null, sideThread.state.threadId)}
									onAsk={(text, retry, images) => sideThread.ask(text, retry, sideThread.state!.threadId, images)}
									onStop={sideThread.stop}
									onExpand={sideThread.expand}
									onFloat={sideThread.float}
									onClose={() => {
										onCloseSideThread();
										if (!planTree && !hasRightPluginPanels && !(extraCompanionPanels && extraCompanionPanels.length > 0)) {
											onHideCompanionLocal();
										}
									}}
									onCurrentStep={onGoToCurrentSideStep}
								/>
							</div>
						),
					} satisfies CompanionPanelItem,
				]
			: []),
	];

	return (
		<CompanionSidebar
			panels={panels}
			open={companionOpen && !planOpen}
			activeId={companionTab}
			onSelect={onSelectTab}
			onClose={onCloseCompanion}
			mode={companionMode}
			mounted={companionMounted}
			initialWidthPx={initialCompanionWidthPx}
			ssrInlineMinWidth={hasExplicitCompanionPref ? 960 : 1180}
		/>
	);
}
