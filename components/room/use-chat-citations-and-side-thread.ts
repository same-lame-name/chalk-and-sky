"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import { joinDictation, scopeDictation, type Dictation } from "@/components/dictation";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { createCiteAction, type CitationEditTarget } from "@/components/citation-actions";
import type { CitationActions } from "@/components/citation-chip";
import {
	collectSideThreadCitations,
	hitTestSideNoteRanges,
	revealCitationSource,
	syncSideNoteHighlights,
	type ResolvedSideNoteRange,
} from "@/components/citation-source";
import { createSideQuestionActions } from "@/components/side-thread";
import { useSideThread, type SideThreadOpenArgs } from "@/components/use-side-thread";
import type { PluginQuestionDraft } from "@/components/session-core";
import {
	kbdEventForAction as kbdEventForChat,
	sideEntryPoints,
	sideSegmentId,
	type LhMessage,
	type LhViewMessage,
	type PluginProblemSnapshot,
	type PluginQuestionSnapshot,
	type SideChatThread,
} from "@/src/core";

/**
 * Transcript citation selection/editing, tucked-dock citation pulse, side-thread
 * lifecycle & dictation scoping, inline side-note highlights + hit-testing, and
 * `toggle-question-thread` keyboard shortcut.
 */
export function useChatCitationsAndSideThread({
	chatId,
	nativeMessages,
	messages,
	initialSideChats,
	busy,
	hasMoreHistory,
	recording,
	pendingPlugin,
	pluginQuestionDraft,
	activePluginProblem,
	pluginProblemDraft,
	pendingToolCallIdRef,
	dockControlRef,
	cycleChatFields,
	composerInputRef,
	sessionFindScopeRef,
	scrollContextRef,
	ensureEarlierHistoryLoadedRef,
	controller,
	forcedSideThreadMode,
}: {
	chatId: string;
	nativeMessages: readonly LhMessage[];
	messages: readonly LhViewMessage[];
	initialSideChats?: SideChatThread[];
	busy: boolean;
	hasMoreHistory: boolean;
	recording: Dictation & { destinationId: string | null; finishFor: (id: string) => Promise<void> };
	pendingPlugin?: PluginQuestionSnapshot;
	pluginQuestionDraft: (snapshot: PluginQuestionSnapshot) => PluginQuestionDraft;
	activePluginProblem?: PluginProblemSnapshot;
	pluginProblemDraft: (snapshot: PluginProblemSnapshot) => { thinking: string };
	pendingToolCallIdRef: RefObject<string | undefined>;
	dockControlRef: RefObject<{ expanded: boolean; tuck: () => void }>;
	cycleChatFields: () => readonly HTMLElement[];
	composerInputRef: RefObject<HTMLDivElement | null>;
	sessionFindScopeRef: RefObject<HTMLDivElement | null>;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	ensureEarlierHistoryLoadedRef: MutableRefObject<() => Promise<void>>;
	controller: InteractionLayersController | null;
	forcedSideThreadMode?: "popover" | "panel";
}) {
	const router = useRouter();
	const nav = useOptionalNavigationHistory();
	const [transcriptElement, setTranscriptElement] = useState<HTMLElement | null>(null);
	const transcriptElementRef = useRef<HTMLElement | null>(null);
	transcriptElementRef.current = transcriptElement;

	const [citationEdit, setCitationEdit] = useState<CitationEditTarget | null>(null);
	const [dockCitationAdded, setDockCitationAdded] = useState(false);
	const dockCitationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => () => {
		if (dockCitationTimerRef.current) clearTimeout(dockCitationTimerRef.current);
	}, []);

	const pulseTuckedCitation = useCallback(
		(input?: HTMLElement) => {
			if (!input?.closest('[data-testid="question-dock"], [data-testid="plugin-question-dock"]') || dockControlRef.current.expanded) return;
			setDockCitationAdded(true);
			if (dockCitationTimerRef.current) clearTimeout(dockCitationTimerRef.current);
			dockCitationTimerRef.current = setTimeout(() => {
				dockCitationTimerRef.current = null;
				setDockCitationAdded(false);
			}, 2600);
		},
		[dockControlRef],
	);

	const lastCiteInputRef = useRef<HTMLElement | null>(null);
	const citeInput = useCallback(() => {
		const fields = cycleChatFields();
		return fields.find((field) => field === lastCiteInputRef.current) ?? fields[0] ?? composerInputRef.current;
	}, [cycleChatFields, composerInputRef]);

	useEffect(() => {
		const remember = (event: FocusEvent) => {
			const input = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-path-input]") : null;
			if (input && cycleChatFields().includes(input)) lastCiteInputRef.current = input;
		};
		document.addEventListener("focusin", remember);
		return () => document.removeEventListener("focusin", remember);
	}, [cycleChatFields]);

	const citeAction = useMemo(
		() =>
			createCiteAction({
				chatId,
				composer: citeInput,
				openEditor: (target) => {
					pulseTuckedCitation(target.input);
					setCitationEdit(target);
				},
			}),
		[chatId, citeInput, pulseTuckedCitation],
	);

	const workingRef = useRef("");
	const sideThread = useSideThread(
		chatId,
		nativeMessages,
		() => {
			// Plugin editors own opaque answer/submission values. Only host Thinking is safe helper context.
			if (pendingPlugin) return pendingPlugin.showThinking ? pluginQuestionDraft(pendingPlugin).thinking : "";
			if (activePluginProblem) return pluginProblemDraft(activePluginProblem).thinking;
			return workingRef.current;
		},
		initialSideChats,
		forcedSideThreadMode,
	);

	const sideCompanionRef = useRef<{ open: boolean; tab: string; reveal: () => void }>({
		open: false,
		tab: "plan",
		reveal: () => {},
	});
	const sideNavigation = useRef(0);

	const closeSideThread = useCallback(() => {
		const id = sideThread.state?.threadId;
		if (!id) return;
		const navigation = ++sideNavigation.current;
		void recording.finishFor(`side:${id}`).then(() => {
			if (navigation === sideNavigation.current) sideThread.close(id);
		});
	}, [recording.finishFor, sideThread.state?.threadId, sideThread.close]);

	const openSideThread = useCallback(
		(args: SideThreadOpenArgs) => {
			const navigation = ++sideNavigation.current;
			const current = sideThread.state;
			const desktopPanel = typeof window !== "undefined" && window.innerWidth >= 960;
			const preferredMode = forcedSideThreadMode ?? args.preferredMode ?? (desktopPanel ? "panel" : "popover");
			const openArgs: SideThreadOpenArgs = { ...args, preferredMode };
			const source =
				args.sourceMessageId ??
				args.passage?.sourceMessageId ??
				(args.questionCallId
					? nativeMessages.find(
							(message) =>
								message.role === "assistant" &&
								message.content.some((block) => block.type === "toolCall" && block.id === args.questionCallId),
						)?.id
					: undefined);
			const doOpen = () => {
				const opened = sideThread.open(openArgs);
				if (opened && preferredMode === "panel" && (!current || current.mode === "panel")) {
					sideCompanionRef.current.reveal();
				}
			};
			if (
				current &&
				current.segmentId !== sideSegmentId(nativeMessages, source) &&
				recording.active &&
				recording.destinationId === `side:${current.threadId}`
			) {
				void recording.finishFor(`side:${current.threadId}`).then(() => {
					if (navigation === sideNavigation.current) doOpen();
				});
			} else {
				doOpen();
			}
		},
		[forcedSideThreadMode, nativeMessages, recording.active, recording.destinationId, recording.finishFor, sideThread.open, sideThread.state],
	);

	const goToCurrentSideStep =
		sideThread.state && sideThread.currentSegmentId && sideThread.state.segmentId !== sideThread.currentSegmentId
			? () => openSideThread({ sourceMessageId: sideThread.currentSegmentId!, anchor: sideThread.state!.anchor })
			: undefined;

	const sideDictationFor = (id: string): Dictation =>
		scopeDictation(recording, {
			id: `side:${id}`,
			append: (text) => sideThread.saveDraft(id, joinDictation(sideThread.draftFor(id), text), true),
		});

	const openSideThreadRef = useRef(openSideThread);
	openSideThreadRef.current = openSideThread;
	const openSideEntryFromTranscript = useCallback((sourceMessageId: string, element: HTMLElement) => {
		openSideThreadRef.current({ sourceMessageId, anchor: { kind: "element", element } });
	}, []);

	const sideNoteRangesRef = useRef<ResolvedSideNoteRange[]>([]);
	const savedSideSegmentIds = useMemo(() => {
		const ids = new Set<string>();
		for (const thread of sideThread.threads) {
			if (thread.messages.length > 0) ids.add(thread.anchor.messageId);
		}
		return ids;
	}, [sideThread.threads]);

	const sideEntries = useMemo(
		() => sideEntryPoints(nativeMessages, messages, savedSideSegmentIds),
		[nativeMessages, messages, savedSideSegmentIds],
	);
	const sideCitations = useMemo(
		() => collectSideThreadCitations(sideThread.threads, chatId),
		[sideThread.threads, chatId],
	);

	useEffect(() => {
		if (!transcriptElement || sideCitations.length === 0) {
			sideNoteRangesRef.current = [];
			const { cleanup } = syncSideNoteHighlights(null, []);
			return cleanup;
		}
		// Defer DOM text-range scans out of active streaming and initial paint.
		if (busy) return;
		let cancelled = false;
		let activeCleanup: (() => void) | null = null;
		let idleId: number | undefined;
		let timerId: ReturnType<typeof setTimeout> | undefined;
		const run = () => {
			if (cancelled) return;
			const { ranges, cleanup } = syncSideNoteHighlights(transcriptElement, sideCitations);
			if (cancelled) {
				cleanup();
				return;
			}
			sideNoteRangesRef.current = ranges;
			activeCleanup = cleanup;
		};
		if (typeof window !== "undefined" && "requestIdleCallback" in window) {
			idleId = (
				window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }
			).requestIdleCallback(run, { timeout: 600 });
		} else {
			timerId = setTimeout(run, 0);
		}
		return () => {
			cancelled = true;
			if (idleId !== undefined && typeof window !== "undefined" && "cancelIdleCallback" in window) {
				(window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
			}
			if (timerId !== undefined) clearTimeout(timerId);
			sideNoteRangesRef.current = [];
			activeCleanup?.();
		};
	}, [transcriptElement, sideCitations, busy, nativeMessages.length]);

	useEffect(() => {
		if (!transcriptElement) return;
		const onClick = (event: MouseEvent) => {
			if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
			if (!isInteractionScopeEligible(transcriptElement, controller)) return;
			const selection = window.getSelection();
			if (selection && !selection.isCollapsed) return;
			const target = event.target as Element | null;
			if (target?.closest('button, a, input, textarea, select, [role="button"], [contenteditable]')) return;
			const hit = hitTestSideNoteRanges(sideNoteRangesRef.current, event.clientX, event.clientY);
			if (!hit) return;
			openSideThread({
				threadId: hit.threadId,
				sourceMessageId: hit.segmentId,
				anchor: { kind: "range", range: hit.range.cloneRange() },
			});
		};
		transcriptElement.addEventListener("click", onClick);
		return () => transcriptElement.removeEventListener("click", onClick);
	}, [transcriptElement, controller, openSideThread]);

	const sideThreadOpenRef = useRef(false);
	sideThreadOpenRef.current = sideThread.state !== null;
	const sideThreadModeRef = useRef<"popover" | "panel" | null>(null);
	sideThreadModeRef.current = sideThread.state?.mode ?? null;
	const closeSideThreadRef = useRef(closeSideThread);
	closeSideThreadRef.current = closeSideThread;

	const toggleQuestionThread = useCallback(() => {
		if (!isInteractionScopeEligible(sessionFindScopeRef.current, controller)) return;
		if (sideThreadOpenRef.current) {
			if (
				sideThreadModeRef.current === "panel" &&
				(!sideCompanionRef.current.open || sideCompanionRef.current.tab !== "side-thread")
			) {
				sideCompanionRef.current.reveal();
			} else {
				closeSideThreadRef.current();
			}
		} else {
			openSideThread({ anchor: { kind: "composer" }, questionCallId: pendingToolCallIdRef.current });
		}
	}, [controller, openSideThread, sessionFindScopeRef, pendingToolCallIdRef]);

	useEffect(() => {
		window.addEventListener(kbdEventForChat("toggle-question-thread"), toggleQuestionThread);
		return () => window.removeEventListener(kbdEventForChat("toggle-question-thread"), toggleQuestionThread);
	}, [toggleQuestionThread]);

	const sideActions = useMemo(() => createSideQuestionActions({ open: openSideThread }), [openSideThread]);
	const selectionActions = useMemo(() => [citeAction, ...sideActions], [citeAction, sideActions]);

	const citationActions = useMemo<CitationActions>(
		() => ({
			editComment: (citation, source) =>
				setCitationEdit({
					citation,
					link: source.link,
					start: source.start,
					host: source.host,
					input: source.host.closest<HTMLElement>("[data-file-path-input]") ?? undefined,
				}),
			openSource: (citation) => {
				const runReveal = () => {
					const context = scrollContextRef.current;
					return revealCitationSource({
						transcript: transcriptElementRef.current,
						scroll: context
							? { scrollRef: context.scrollRef, stopScroll: context.stopScroll, jumpToTarget: context.jumpToTarget }
							: null,
						citation,
						currentChatId: chatId,
						navigate: (href) => {
							if (nav) {
								nav.navigate(href, { intent: "teleport" });
							} else {
								notifyNavigationPending(href);
								router.push(href);
							}
						},
					});
				};
				const plan = runReveal();
				if (plan === "missing" && citation.chatId === chatId && hasMoreHistory) {
					void ensureEarlierHistoryLoadedRef.current().then(() => {
						requestAnimationFrame(() => {
							runReveal();
						});
					});
				}
			},
		}),
		[chatId, nav, router, hasMoreHistory, scrollContextRef, ensureEarlierHistoryLoadedRef],
	);

	return {
		transcriptElement,
		transcriptElementRef,
		setTranscriptElement,
		citationEdit,
		setCitationEdit,
		dockCitationAdded,
		citeInput,
		workingRef,
		sideThread,
		sideCompanionRef,
		closeSideThread,
		closeSideThreadRef,
		sideThreadOpenRef,
		openSideThread,
		goToCurrentSideStep,
		sideDictationFor,
		openSideEntryFromTranscript,
		sideEntries,
		selectionActions,
		citationActions,
	};
}
