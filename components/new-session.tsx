"use client";

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SurfaceRegion, usePageSurfaceBoundary, useSurfaceChromeStyle } from "./plugin-surfaces";
import { Conversation, ConversationContent, ConversationEmptyState } from "@/components/ai-elements/conversation";
import { COMPOSER_SHELL, Composer } from "@/components/composer";
import { DictationMicButton, DictationStatusPill, dictationFieldState, dictationSurfaceClass, joinDictation, useDictation } from "@/components/dictation";
import { cn } from "@/lib/utils";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { SetupDialog } from "@/components/setup-dialog";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill, ModelSetupPill } from "@/components/setup-cta";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";

const LazyChainTableOverlay = lazy(() =>
	import("@/components/chain-table.tsx").then((m) => ({ default: m.ChainTableOverlay })),
);
import { ComposerActions, NodePickerControl, SelectedSkyPicks } from "@/components/composer-actions";
import { BOARD_TITLE, BoardTitleBlock } from "@/components/board/board-header";
import { BOARD_DOCK, BOARD_DOCK_FLOOR } from "@/components/board/layout";
import { TopBar } from "@/components/top-bar";
import { SessionControlsPopover, SideWorkPill } from "@/components/session-controls-popover";
import type { ModelPickerSlot } from "@/components/model-picker";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { resolveSessionStart, SessionStarter } from "@/components/start-session";
import { VOICE } from "@/components/teacher-voice";
import { AttachmentTray } from "@/components/attachment-tray";
import { AttachmentDraftProvider, useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useAttachmentDraft } from "@/components/use-attachment-draft";
import { usePlugins } from "@/components/plugins";
import { PluginInputInstruments } from "@/components/plugin-chrome";
import { composeTurnWithAttachments, pluginSessionKindFor, resolveSessionMode, type ChatKind, type CurriculaSettings, type GraphSnapshot, type ModelsSettings, type SessionModeSpec, type StagedAttachment, type StagedImageData } from "@/src/core";

/** The draft's pick set (owner round 10): the SAME shape the home pick
 *  bar lifts — resolved nodes as the learner SAW them at pick time. */
export type DraftPick = { id: string; name: string; statement: string };

/**
 * The sessionless draft view at /chat/new (owner, 2026-09-13): "+ New
 * session" opens THIS, never a created record — a session comes to exist
 * only when the learner sends the first message, and that message becomes
 * the session's title (the exact create-then-redirect contract the home
 * composer established). Visually identical to a fresh chat: same header
 * (title + probe chip), the same empty state, the same composer blob +
 * stats dock. The draft's model control binds the strong slot (the
 * new-session default); the created session is stamped from it
 * server-side (per-session models, owner 2026-09-28).
 */

/**
 * Create, safely hand over the full opening text, then return a short
 * /chat/<id> target. Storage/creation failures leave the caller's draft
 * intact. A per-composer starter reuses an already-created session on an
 * unchanged retry. The server stamps settings at birth; no settings PUT.
 */
export async function startDraftSession(
	text: string,
	fetchLike: typeof fetch,
	mode?: ChatKind,
	picks?: readonly DraftPick[],
	starter = new SessionStarter(),
	settingsIdentity?: string,
	options?: {
		images?: readonly StagedImageData[];
		attachmentNames?: readonly string[];
		rawText?: string;
		readyAttachments?: readonly StagedAttachment[];
	},
): Promise<string | null> {
	const resolved = resolveSessionStart({
		text,
		mode: mode ?? "teach",
		picks,
		attachmentNames: options?.attachmentNames,
	});
	if (!resolved) return null;
	// THE PICKS RIDE THE CREATE (owner round 10): a draft seeded from the
	// Sky creates its session WITH the graph context — whether the learner
	// added custom instructions or sent straight from picked ideas.
	return starter.start(
		{
			title: resolved.title,
			openingPrompt: resolved.openingPrompt,
			...(options?.rawText !== undefined ? { rawText: options.rawText } : {}),
			...(options?.readyAttachments?.length ? { readyAttachments: options.readyAttachments } : {}),
			...(options?.images?.length ? { images: options.images } : {}),
			...(mode ? { kind: mode } : {}),
			...(resolved.graphContext ? { graphContext: resolved.graphContext } : {}),
		},
		fetchLike,
		settingsIdentity,
	);
}

/** The pure shell (no router) — the render-test seam: the draft view's
 *  visible surface, assembled from the same pieces a fresh chat shows. */
/* FINISH-FIRST SEND + RUN-END FOCUS live in the shell (it owns the
 * dictation instance); the truth of the text stays in the parent, whose
 * send reads a REF mirror — see NewSession below. */
export function DraftShell({
	busy,
	text,
	onChange,
	onSend,
	startError = false,
	setupCta,
	mode = "teach",
	modeSpec: modeSpecProp,
	picks = [],
	onOpenPicker,
	onClearPicks,
	onRemovePick,
	focusComposerToken = 0,
	overlay,
	attachmentSlot,
	onAttachFiles,
	onAttachFolder,
	onPasteFiles,
	attachmentsBusy = false,
	hasReadyAttachments = false,
	fileInsertion = true,
	attachmentDisabledReason,
	initialModels,
	initialCurricula,
	modelSlot = "strong",
	onModelChange,
	drawSlot,
	showSkyPicker = true,
	surfacePath = "/chat/new",
}: {
	busy: boolean;
	text: string;
	onChange: (v: string) => void;
	onSend: () => void;
	startError?: boolean | string | null;
	/** The practice draft (owner, 2026-10-04): ?mode=practice — the
	 *  created session carries kind:"practice" and the copy changes
	 *  (the practice agent opens; no probing). Plugin modes supply metadata via manifest. */
	mode?: ChatKind;
	modeSpec?: SessionModeSpec;
	/** The first-run CTA (fix wave chunk B): the same "Set up your models"
	 *  affordance home carries, rendered above the draft shell — passed by
	 *  NewSession, which owns the configured state and the SetupDialog. */
	setupCta?: ReactNode;
	/** THE PICK BAR (owner round 10): the SAME pill the home screen
	 *  carries above its composer — dashed "Pick nodes" when empty,
	 *  count + Clear when picked. The draft screen has
	 *  no graph behind it, so the picker opens the standalone chain-table
	 *  overlay over fetched snapshot data (owned by NewSession). */
	picks?: DraftPick[];
	onOpenPicker?: () => void;
	onClearPicks?: () => void;
	onRemovePick?: (id: string) => void;
	/** Incremented when the Sky picker closes so focus returns cleanly to the composer. */
	focusComposerToken?: number;
	/** THE PICKER SLOT (owner round 10b): the chain-table overlay hosts
	 *  INSIDE the content column's relative container — the same law as
	 *  the graph view (the overlay fills its column, never the sidebar).
	 *  Passed as a node so the pick state stays in NewSession. */
	overlay?: ReactNode;
	attachmentSlot?: ReactNode;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onPasteFiles?: (files: File[]) => void;
	attachmentsBusy?: boolean;
	hasReadyAttachments?: boolean;
	fileInsertion?: boolean;
	attachmentDisabledReason?: string;
	initialModels?: ModelsSettings;
	initialCurricula?: CurriculaSettings;
	modelSlot?: ModelPickerSlot;
	onModelChange?: (model: string | undefined) => void;
	drawSlot?: ReactNode;
	showSkyPicker?: boolean;
	/** Explicit route path owning this draft shell's page surface boundary (defaults to `"/chat/new"`). */
	surfacePath?: string;
}) {
	const controller = useOptionalInteractionLayers();
	const attachmentDraft = useOptionalAttachmentDraft();
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({
		active: pathname === surfacePath,
		viewKey: surfacePath,
		bodyRef,
	});
	const chromeStyle = useSurfaceChromeStyle(surfaceTarget);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of the
	// draft text (via the parent's onChange — the truth lives there); the
	// strip lives in the stats bar's middle slot.
	// Tab navigates INTO the composer (owner, keyboard round 2026-10-06):
	// the only text field on this surface — the cycle's whole chain.
	const cycleComposer = useCallback((): readonly HTMLElement[] =>
		Array.from(document.querySelectorAll<HTMLElement>('[data-testid="composer"] [data-file-path-input]')),
		[]);
	useFieldCycle(cycleComposer);
	const dictation = useDictation({
		append: (t) => onChange(joinDictation(text, t)),
	});
	const resolvedMode = modeSpecProp ?? resolveSessionMode(mode);
	const draftDrawContext = useMemo(() => {
		if (drawSlot !== undefined || !surfaceTarget || !resolvedMode.supportsAttachments || !attachmentDraft?.meta.enabled) {
			return undefined;
		}
		const normalizedKey = surfacePath.replace(/^\/+/, "").replace(/[^a-zA-Z0-9_-]+/g, "-") || "draft";
		return {
			placement: "input-bar" as const,
			surface: "draft" as const,
			draftKey: normalizedKey,
			kind: pluginSessionKindFor(mode),
			surfaceTarget,
			onAttachImage: (file: File) => attachmentDraft.actions.ingestFiles([file]),
		};
	}, [drawSlot, surfaceTarget, resolvedMode.supportsAttachments, attachmentDraft, surfacePath, mode]);
	const resolvedDrawSlot = drawSlot ?? (
		draftDrawContext ? (
			<PluginInputInstruments
				context={draftDrawContext}
				size="md"
				disabled={busy || attachmentsBusy}
			/>
		) : undefined
	);
	const effectivePicks = resolvedMode.supportsSkyPicks ? picks : [];
	// A LIVE dictation, staged attachments, or picked Sky ideas keep the composer sendable.
	const canSend = (text.trim().length > 0 || dictation.active || effectivePicks.length > 0 || (resolvedMode.supportsAttachments && hasReadyAttachments)) && !attachmentsBusy;
	/* FINISH DICTATION FIRST (owner, 2026-10-01): stop the run, let the
	 * last finals land through onChange, THEN call the parent's send —
	 * which reads its REF mirror, so the post-await timing of React's
	 * re-render cannot eat the dictated tail. */
	const handleSend = () => {
		if (dictation.active) {
			void dictation.finish().then(onSend);
			return;
		}
		onSend();
	};
	/* Run end focuses the composer (owner, 2026-10-01): the hands are on
	 * the keyboard from the stop — falling edge of `active` only. */
	const composerInputRef = useRef<HTMLDivElement>(null);
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current!.focus();
		}
	}, [dictation.active, controller]);
	useEffect(() => {
		if (!focusComposerToken) return;
		if (isInteractionScopeEligible(composerInputRef.current, controller)) {
			composerInputRef.current?.focus();
		}
	}, [focusComposerToken, controller]);
	return (
		/* CHROME-LESS CREATION SURFACE (owner round 11, 2026-10-05): the
		 * drafts join home's register — no TopBar, no title (the serif title
		 * always names a session; a draft has none). Home's proven pattern
		 * verbatim: a drag mask first in the DOM, a floating reopen toggle
		 * (the only pointer-events-auto spot), the empty state carrying the
		 * orientation. The chain picker then owns the column top exactly
		 * like the graph view's — no stacked bars. */
		<div className="relative flex h-dvh">
			<div aria-hidden="true" className="lh-drag pointer-events-none absolute inset-x-0 top-0 h-14" />
			<div className="flex min-w-0 flex-1 flex-col">
				<TopBar board style={chromeStyle}>
					<BoardTitleBlock
						title={
							<h1 className={BOARD_TITLE}>
								{resolvedMode.label}
							</h1>
						}
						phase={`New ${resolvedMode.sessionNoun}`}
					/>
					<div className="lh-no-drag ml-auto flex shrink-0 items-center gap-2 pt-0.5">
						<SideWorkPill />
						<SessionControlsPopover
							slot={modelSlot}
							initialModels={initialModels}
							initialCurricula={initialCurricula}
							onModelChange={onModelChange}
						/>
					</div>
				</TopBar>
				<div ref={bodyRef} className="relative flex min-h-0 flex-1 flex-col">
					<Conversation className="min-h-0 w-full flex-1" initial="instant">
						<ConversationContent className="min-h-full gap-0 p-0">
							<ConversationEmptyState
								className="min-h-[52dvh]"
								title={resolvedMode.starterTitle ?? `Start a ${resolvedMode.label} ${resolvedMode.sessionNoun}`}
								description={resolvedMode.starterDescription ?? ""}
								below={
									effectivePicks.length > 0 ? (
										<SelectedSkyPicks
											picks={effectivePicks}
											onRemove={(id) => onRemovePick?.(id)}
											align="center"
											disabled={busy}
											className="mt-4"
										/>
									) : undefined
								}
							/>
						</ConversationContent>
					</Conversation>
					{/* The pointer-events pattern (953b22b): sticky bottom composer;
					    the centered empty state owns the rest of the board above it. */}
					<div className="pointer-events-none sticky bottom-0 mt-auto w-full">
						<div className="h-20 bg-gradient-to-t from-[var(--board)] via-[color-mix(in_oklab,var(--board)_85%,transparent)] to-transparent" />
						<div className={cn("bg-[var(--board)] pt-2", BOARD_DOCK_FLOOR)}>
							<div className={BOARD_DOCK}>
								<ComposerActions
									picker={resolvedMode.supportsSkyPicks && showSkyPicker && (
										<NodePickerControl count={effectivePicks.length} onOpen={onOpenPicker} onClear={onClearPicks} />
									)}
									dictation={<DictationStatusPill dictation={dictation} />}
									setup={setupCta}
								/>
								{startError && (
									<p role="alert" className="pointer-events-auto mb-2 text-sm text-[var(--miss)]">
										{typeof startError === "string" ? startError : OPENING_PROMPT_FAILURE}
									</p>
								)}
								<div
									data-attachment-composer=""
									data-dictation-state={dictationFieldState(dictation)}
									className={cn("pointer-events-auto", COMPOSER_SHELL, dictationSurfaceClass(dictation))}
								>
									<Composer
										busy={false}
										submitting={busy}
										value={text}
										onChange={(value) => {
											dictation.clearOutcome?.();
											onChange(value);
										}}
										onSend={handleSend}
										onStop={() => {}}
										canSend={canSend}
										inputRef={composerInputRef}
										autoFocus
										onEscape={dictation.active ? dictation.cancel : undefined}
										onAttachFiles={onAttachFiles}
										onAttachFolder={onAttachFolder}
										onPasteFiles={onPasteFiles}
										fileInsertion={fileInsertion}
										attachmentDisabledReason={attachmentDisabledReason}
										attachmentsBusy={attachmentsBusy}
										attachmentSlot={attachmentSlot}
										dictationSlot={<DictationMicButton dictation={dictation} />}
										drawSlot={resolvedDrawSlot}
										placeholder={
											mode === "practice"
												? effectivePicks.length > 0
													? VOICE.placeholders.newPracticePicked
													: VOICE.placeholders.newPractice
												: !resolvedMode.builtin
													? (resolvedMode.placeholder ?? `Start a ${resolvedMode.label} ${resolvedMode.sessionNoun}…`)
													: effectivePicks.length > 0
														? VOICE.placeholders.homeLessonPicked
														: VOICE.placeholders.newLesson
										}
									/>
								</div>
							</div>
						</div>
					</div>
					<SurfaceRegion target={surfaceTarget}>
						<div className="contents pointer-events-auto">{overlay}</div>
					</SurfaceRegion>
				</div>
			</div>
		</div>
	);
}

export function NewSession({
	initialConfigured,
	initialModels,
	hasSkyIdeas = true,
	mode = "teach",
	initialTopic,
	initialSeedId,
}: {
	initialConfigured: boolean;
	initialModels?: ModelsSettings;
	hasSkyIdeas?: boolean;
	mode?: ChatKind;
	initialTopic?: string;
	initialSeedId?: string;
}) {
	const router = useRouter();
	const { snapshot: pluginSnapshot } = usePlugins();
	const modeSpec = useMemo(() => resolveSessionMode(mode, pluginSnapshot.plugins), [mode, pluginSnapshot.plugins]);
	const startingDraft = initialTopic ? (mode === "practice" ? `Practice on ${initialTopic}` : `Teach me more about ${initialTopic}`) : "";
	const [text, setText] = useState(startingDraft);
	/* The draft MIRROR ("nothing gets lost" round, 2026-10-01): the shell's
	 * finish-first send calls THIS send after the dictation flush — which
	 * landed via setState and may not have re-rendered yet. The send reads
	 * the mirror; every write keeps it current. */
	const textRef = useRef(startingDraft);
	const applyText = (v: string) => {
		textRef.current = v;
		setText(v);
	};
	const [busy, setBusy] = useState(false);
	const startingRef = useRef(false);
	const starterRef = useRef(new SessionStarter());
	const [startError, setStartError] = useState<string | null>(null);
	// THE PICK BAR (owner round 10): the draft's lifted pick set + the
	// snapshot the standalone chain-table picker reads. Lazy — the graph
	// is fetched on FIRST open only, then reused.
	const [picks, setPicks] = useState<DraftPick[]>([]);
	const picksRef = useRef<DraftPick[]>([]);
	const applyPicks = (next: DraftPick[]) => {
		picksRef.current = next;
		setPicks(next);
	};
	useEffect(() => {
		if (!initialSeedId) return;
		let cancelled = false;
		void fetch("/api/graph")
			.then((r) => r.json() as Promise<GraphSnapshot>)
			.then((snap) => {
				if (cancelled) return;
				setSnapshot(snap);
				const seedIds = initialSeedId
					.split(",")
					.map((s) => s.trim())
					.filter(Boolean);
				const seen = new Set<string>();
				const seeded: DraftPick[] = [];
				for (const id of seedIds) {
					if (seen.has(id)) continue;
					seen.add(id);
					const node = snap.propositions.find((p) => p.id === id);
					if (node) seeded.push({ id: node.id, name: node.name, statement: node.statement });
				}
				if (seeded.length > 0 && picksRef.current.length === 0) {
					applyPicks(seeded);
				}
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [initialSeedId]);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [focusComposerToken, setFocusComposerToken] = useState(0);
	const [snapshot, setSnapshot] = useState<GraphSnapshot | null>(null);
	const attachments = useAttachmentDraft({ mode: "chat" });
	useFileDropTarget(
		pickerOpen
			? {
					active: true,
					priority: 450,
					policy: "none",
					label: "Close the topic picker to attach files",
					rejectReason: "Close the topic picker to attach files.",
				}
			: !modeSpec.supportsAttachments
				? {
						active: true,
						priority: 100,
						policy: "none",
						label: `${modeSpec.label} sessions don't accept file attachments`,
						rejectReason: modeSpec.attachmentDisabledReason ?? `${modeSpec.label} sessions don't accept file attachments.`,
					}
				: {
						active: true,
						priority: 100,
						policy: "chat",
						label: mode === "practice" ? "Drop files to start practising" : "Drop files to start a lesson",
						onAcceptFiles: (files, directories) => attachments.ingestFiles(files, directories),
						onPasteFiles: (files) => attachments.ingestFiles(files),
					},
	);
	const openPicker = () => {
		if (snapshot) {
			setPickerOpen(true);
			return;
		}
		void fetch("/api/graph")
			.then((r) => r.json() as Promise<GraphSnapshot>)
			.then((snap) => {
				setSnapshot(snap);
				setPickerOpen(true);
			})
			.catch(() => {
				/* an unreachable graph leaves the draft usable — pickless */
			});
	};

	// First-run gate (model-slots wave, owner 2026-09-20): the send
	// INTERCEPTS into the setup flow while unconfigured — no defaults for
	// 33 providers, chats cannot start. The draft stays in the textarea;
	// Save stores the slots and never sends (owner ruling 2026-10-09) —
	// the learner sends the draft themselves.
	const { catalog, configured, zeroKeys, refreshing: catalogRefreshing } = useModelSetup(initialConfigured);
	const [setupOpen, setSetupOpen] = useState(false);
	const [setupIntercepted, setSetupIntercepted] = useState(false);

	const send = useCallback(() => {
		if (attachments.busy) return;
		const composed = modeSpec.supportsAttachments
			? composeTurnWithAttachments(textRef.current, attachments.readyItems)
			: { text: textRef.current, images: [] };
		const readyNames = modeSpec.supportsAttachments ? attachments.readyItems.map((item) => item.name) : [];
		const resolved = resolveSessionStart({
			text: composed.text,
			mode,
			picks: picksRef.current,
			attachmentNames: readyNames,
		});
		if (!resolved || startingRef.current) return;
		if (!configured) {
			setSetupIntercepted(true);
			setSetupOpen(true);
			return;
		}
		if (zeroKeys) {
			setSetupIntercepted(true);
			setSetupOpen(true);
			return;
		}
		const strong = catalog?.slots.strong?.model;
		if (selectedModelUnavailable(catalog, strong ? `${strong.provider}:${strong.id}` : undefined, catalogRefreshing)) {
			openModelPicker();
			return; // The learner replaces it explicitly, then sends again.
		}
		startingRef.current = true;
		setBusy(true);
		setStartError(null);
		void startDraftSession(
			composed.text,
			fetch,
			mode !== "teach" ? mode : undefined,
			modeSpec.supportsSkyPicks ? picksRef.current : undefined,
			starterRef.current,
			JSON.stringify(catalog?.slots.strong),
			{
				images: composed.images,
				attachmentNames: readyNames,
				rawText: textRef.current,
				readyAttachments: modeSpec.supportsAttachments ? attachments.readyItems : undefined,
			},
		)
			.then((target) => {
				if (target) {
					attachments.clear();
					notifyNavigationPending(target);
					router.replace(target);
				} else {
					startingRef.current = false;
					setBusy(false);
				}
			})
			.catch((err) => {
				startingRef.current = false;
				setBusy(false);
				setStartError(err instanceof Error && err.message ? err.message : OPENING_PROMPT_FAILURE);
			});
	}, [router, configured, zeroKeys, catalog, catalogRefreshing, mode, modeSpec, attachments]);

	return (
		<div className="relative h-dvh w-full">
			<RoomArrivalCurtain label="Setting up the desk…" />
			<AttachmentDraftProvider
				controller={attachments}
				enabled={modeSpec.supportsAttachments}
				dropDisabledReason={modeSpec.attachmentDisabledReason}
			>
			<DraftShell
				busy={busy}
				initialModels={initialModels}
				startError={startError}
				text={text}
				onChange={applyText}
				onSend={send}
				mode={mode}
				modeSpec={modeSpec}
				picks={picks}
				onOpenPicker={openPicker}
				onClearPicks={() => applyPicks([])}
				onRemovePick={(id) => applyPicks(picksRef.current.filter((p) => p.id !== id))}
				focusComposerToken={focusComposerToken}
				fileInsertion={modeSpec.supportsAttachments}
				attachmentDisabledReason={modeSpec.supportsAttachments ? undefined : modeSpec.attachmentDisabledReason}
				attachmentsBusy={attachments.busy}
				hasReadyAttachments={attachments.hasReadyItems}
				attachmentSlot={modeSpec.supportsAttachments ? (
					<AttachmentTray className="px-2.5 pt-2" />
				) : undefined}
				overlay={
					// THE PICKER (owner round 10b): hosted INSIDE the content
					// column — absolute inset-0 resolves to the column's relative
					// container, the same confinement the graph view gives it;
					// never over the sidebar or the traffic lights.
					pickerOpen ? (
						<Suspense fallback={null}>
							<LazyChainTableOverlay
								open={pickerOpen}
								nodes={snapshot?.propositions ?? []}
								chains={snapshot?.chains ?? []}
								sessions={snapshot?.sessions ?? {}}
								fileSources={snapshot?.fileSources ?? {}}
								onClose={() => {
									setPickerOpen(false);
									setFocusComposerToken((n) => n + 1);
								}}
								selectMode
								controlledSelection={new Set(picks.map((p) => p.id))}
								onSelectionChange={(ids) => {
									const byId = new Map((snapshot?.propositions ?? []).map((n) => [n.id, n]));
									const next: DraftPick[] = [];
									for (const id of ids) {
										const n = byId.get(id);
										if (n) next.push({ id: n.id, name: n.name, statement: n.statement });
									}
									applyPicks(next);
								}}
							/>
						</Suspense>
					) : undefined
				}
				showSkyPicker={hasSkyIdeas || picks.length > 0}
				setupCta={
					zeroKeys ? (
						<ZeroKeysPill inline onOpen={() => { setSetupIntercepted(false); setSetupOpen(true); }} />
					) : (
						!configured && <ModelSetupPill inline onOpen={() => { setSetupIntercepted(false); setSetupOpen(true); }} />
					)
				}
			/>
			</AttachmentDraftProvider>
			{/* First-run setup: the send interception's landing surface — stage
			    1 is the self-contained first-key screen (zero-keys wave). */}
			<SetupDialog
				open={setupOpen}
				interceptedDraft={setupIntercepted}
				onClose={() => { setSetupOpen(false); setSetupIntercepted(false); }}
				onDone={() => {
					setSetupOpen(false);
					setSetupIntercepted(false);
					// Save only saves (owner ruling 2026-10-09): the draft
					// waits in the composer; the learner sends it.
				}}
			/>
		</div>
	);
}