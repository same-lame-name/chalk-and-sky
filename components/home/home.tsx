"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HomeGreeting, type HomeGreetingRow } from "./home-greeting";
import { usePathname, useRouter } from "next/navigation";
import { SurfaceRegion, usePageSurfaceBoundary, useSurfaceChromeStyle } from "@/components/plugin-surfaces";
import { BookOpenIcon, FlagIcon, TargetIcon } from "lucide-react";
import { CurriculaPathIcon } from "@/components/room-rail";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { createCurriculumFromDraft } from "@/components/platform/start-curriculum";
import { AmbientSkyCanvas } from "@/components/sky/ambient-sky-canvas";
import { MinimalHome } from "./minimal-home";
import { SetupDialog } from "@/components/setup-dialog";
import { ComposerActions, NodePickerControl, SelectedSkyPicks } from "@/components/composer-actions";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill, ModelSetupPill } from "@/components/setup-cta";
import { DictationMicButton, DictationStatusPill, dictationFieldState, dictationSurfaceClass, joinDictation, useDictation } from "@/components/dictation";
import { cn } from "@/lib/utils";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { SidebarToggle } from "@/components/sidebar";
import { SessionControlsPopover, SideWorkPill } from "@/components/session-controls-popover";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { BOARD_DOCK, BOARD_DOCK_FLOOR } from "@/components/board/layout";
import { COMPOSER_SHELL, HomeComposer } from "@/components/composer";
import { AttachmentDraftProvider } from "@/components/platform/attachment-draft-context";
import { SESSION_PREF_KEYS, writeSessionPrefRaw } from "@/components/platform/client-prefs";
import { SafeSvgIcon } from "@/components/platform/safe-svg-icon";
import { resolveSessionStart, SessionStarter } from "@/components/start-session";
import { usePlugins } from "@/components/plugins";
import { activePluginSessionModes, PluginInputInstruments } from "@/components/plugin-chrome";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { VOICE } from "@/components/teacher-voice";
import { AttachmentTray } from "@/components/attachment-tray";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useAttachmentDraft } from "@/components/use-attachment-draft";
import {
	BUILTIN_SESSION_MODES,
	composeTurnWithAttachments,
	isBuiltinSessionMode,
	pluginSessionKindFor,
	resolveSessionMode,
	type ChatKind,
	type CurriculaSettings,
	type CurriculumSummary,
	type ModelsSettings,
} from "@/src/core";

/**
 * Home — the knowledge graph is the main view, full-bleed edge to edge
 * (owner, graph-view round 1): the canvas owns the whole column, running
 * under the header and the new-session dock, both of which float over it
 * with no gradient scrims. Sessions live in the toggleable sidebar.
 */
export function Home({
	initialConfigured,
	rendering = true,
	initialSpacedRevisits = false,
	hasRecent = false,
	arrivalCurtain = true,
	initialChats,
	initialCurricula,
	initialCurriculaSettings,
	initialNowMs,
	initialModels,
}: {
	initialConfigured: boolean;
	/** GRAPH RENDERING off (owner, 2026-10-06): the home's main view is
	 * the chains view, not the canvas. Read server-side per navigation —
	 * changing the setting applies on the next visit home. */
	rendering?: boolean;
	/** Whether timed Cepeda spaced revisits are enabled in Curricula settings. */
	initialSpacedRevisits?: boolean;
	/** When true, Enter at rest continues the most recent session via "Pick it back up". */
	hasRecent?: boolean;
	/** Mount the Home room arrival curtain (disabled when embedded under `/settings`). */
	arrivalCurtain?: boolean;
	initialChats?: HomeGreetingRow[];
	initialCurricula?: CurriculumSummary[];
	initialCurriculaSettings?: CurriculaSettings;
	initialNowMs?: number;
	initialModels?: ModelsSettings;
}) {
	const controller = useOptionalInteractionLayers();
	const router = useRouter();
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === "/", viewKey: "/", bodyRef });
	const chromeStyle = useSurfaceChromeStyle(surfaceTarget);
	const [topic, setTopic] = useState("");
	/* The topic MIRROR ("nothing gets lost" round, 2026-10-01 — same
	 * mechanics as the chat composer, owner's consistency ruling): a
	 * dictation flush lands via setState, invisible to a closure that
	 * waited through `await finish()`. Kept current at every write. */
	const topicRef = useRef("");
	// First-run gate (model-slots wave, owner 2026-09-20): chats cannot
	// start until the user has picked all three slots — no defaults for
	// 33 providers. The dock shows the CTA while unconfigured; submitting
	// a topic opens the setup dialog WITH THE DRAFT PRESERVED (Save
	// stores slots only; the learner sends the message themselves).
	const { catalog, configured, zeroKeys, refreshing: catalogRefreshing } = useModelSetup(initialConfigured);
	const [setupOpen, setSetupOpen] = useState(false);
	const [setupIntercepted, setSetupIntercepted] = useState(false);
	const isFreshWelcome = (initialChats?.length ?? 0) === 0 && (initialCurricula?.length ?? 0) === 0;
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of the
	// topic draft; the strip lives in the stats bar's middle slot.
	const dictation = useDictation({
		// Ref-first: the join reads the mirror so the send resuming after
		// `await finish()` sees the dictated tail.
		append: (t) => {
			const v = joinDictation(topicRef.current, t);
			topicRef.current = v;
			setTopic(v);
		},
	});
	const [busy, setBusy] = useState(false);
	const startingRef = useRef(false);
	const starterRef = useRef(new SessionStarter());
	const [startError, setStartError] = useState<string | null>(null);
	/* Run end focuses the topic input (owner, 2026-10-01): the hands are on
	 * the keyboard from the stop. Falling edge only; this surface's only
	 * dictation target IS this textarea, so no case-split is needed. */
	const topicInputRef = useRef<HTMLDivElement>(null);
	// Tab navigates INTO the topic composer (owner, keyboard round
	// 2026-10-06): the only text field on this surface — and home's
	// composer is its OWN textarea, not the shared Composer component,
	// so the chain is the ref itself (the smoke caught a selector that
	// matched nothing here).
	const cycleTopicField = useCallback(
		(): readonly HTMLElement[] => (topicInputRef.current ? [topicInputRef.current] : []),
		[],
	);
	useFieldCycle(cycleTopicField);
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(topicInputRef.current, controller)) topicInputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	/* PRACTICE MODE (owner, 2026-10-04): the graph composer's teach |
	 *  practice switch — practice creates a kind:"practice" session and
	 *  may carry proposition picks from the chain table (the chip above
	 *  the composer opens the picker; the picks seed the opening prompt).
	 *  Not enforcing any input format — the picks are a convenience. */
	const { snapshot: pluginSnapshot } = usePlugins();
	const pluginModes = useMemo(() => activePluginSessionModes(pluginSnapshot.plugins), [pluginSnapshot.plugins]);
	const curriculumModeSpec = useMemo(() => resolveSessionMode("curriculum-architect"), []);
	const availableModes = useMemo(
		() => [curriculumModeSpec, BUILTIN_SESSION_MODES.teach, BUILTIN_SESSION_MODES.practice, ...pluginModes],
		[curriculumModeSpec, pluginModes],
	);
	const [mode, setMode] = useState<ChatKind>("teach");
	const [composerFocused, setComposerFocused] = useState(false);
	const activeSlotModelKeyRef = useRef<string | undefined>(
		initialModels?.strong?.model
			? `${initialModels.strong.model.provider}:${initialModels.strong.model.id}`
			: undefined,
	);
	const handleSlotModelChange = useCallback((modelKey: string | undefined) => {
		activeSlotModelKeyRef.current = modelKey;
	}, []);
	const activeModeSpec = useMemo(() => resolveSessionMode(mode, pluginSnapshot.plugins), [mode, pluginSnapshot.plugins]);
	useEffect(() => {
		if (mode !== "curriculum-architect" && !isBuiltinSessionMode(mode) && !pluginModes.some((m) => m.id === mode)) {
			setMode("teach");
		}
	}, [mode, pluginModes]);
	const [practiceProps, setPracticeProps] = useState<{ id: string; name: string; statement: string }[]>([]);
	const practicePropsRef = useRef<{ id: string; name: string; statement: string }[]>([]);
	const applyPracticeProps = useCallback((next: { id: string; name: string; statement: string }[]) => {
		practicePropsRef.current = next;
		setPracticeProps(next);
	}, []);
	const [chainSelectOpen, setChainSelectOpen] = useState(false);
	const closeChainSelect = useCallback(() => {
		setChainSelectOpen(false);
		requestAnimationFrame(() => {
			if (isInteractionScopeEligible(topicInputRef.current, controller)) {
				topicInputRef.current?.focus();
			}
		});
	}, [controller]);
	const attachments = useAttachmentDraft({ mode: "chat" });
	useFileDropTarget(
		chainSelectOpen
			? {
					active: true,
					priority: 450,
					policy: "none",
					label: "Close the topic picker to attach files",
					rejectReason: "Close the topic picker to attach files.",
				}
			: !activeModeSpec.supportsAttachments
				? {
						active: true,
						priority: 100,
						policy: "none",
						label: `${activeModeSpec.label} sessions don't accept file attachments`,
						rejectReason: activeModeSpec.attachmentDisabledReason ?? `${activeModeSpec.label} sessions don't accept file attachments.`,
					}
				: {
						active: true,
						priority: 100,
						policy: "chat",
						label:
							mode === "curriculum-architect"
								? "Drop books or notes to shape a curriculum"
								: mode === "practice"
									? "Drop files to start practising"
									: "Drop files to start a lesson",
						onAcceptFiles: (files, directories) => attachments.ingestFiles(files, directories),
						onPasteFiles: (files) => attachments.ingestFiles(files),
					},
	);
	const activePicks = activeModeSpec.supportsSkyPicks ? practiceProps : [];
	// The chain table is CONTROLLED off this id set (the lifted pick).
	const pickedIds = useMemo(() => new Set(practiceProps.map((p) => p.id)), [practiceProps]);

	/* FINISH DICTATION FIRST (owner, 2026-10-01): Enter may arrive while a
	 * run is live with the topic still deferred in the run's buffer — stop
	 * the run, let the last finals land, THEN read the REF mirror (not the
	 * state closure) and run. Applies before the setup/key guards too, so
	 * an intercepted draft is the complete one. */
	const start = () => {
		if (!dictation.active) {
			void begin();
			return;
		}
		void dictation.finish().then(() => begin());
	};
	// Pressing Enter at rest on Home when a recent lesson exists continues that lesson
	// ("Pick it back up"), unless focus is in an input/button, a modal/sheet is open,
	// or the learner has active Sky picks ready to launch.
	useEffect(() => {
		if (!hasRecent) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Enter" || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
			if (setupOpen || chainSelectOpen || activePicks.length > 0) return;
			const target = e.target as HTMLElement | null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.tagName === "BUTTON" || target.tagName === "A" || target.isContentEditable)) {
				return;
			}
			const link = document.querySelector<HTMLAnchorElement>('[data-pick-back-up]');
			if (!link || !isInteractionScopeEligible(link, controller)) return;
			e.preventDefault();
			link.click();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [hasRecent, setupOpen, chainSelectOpen, activePicks.length, controller]);

	const begin = async () => {
		if (attachments.busy) return;
		const composed = activeModeSpec.supportsAttachments
			? composeTurnWithAttachments(topicRef.current, attachments.readyItems)
			: { text: topicRef.current, images: [] };
		const resolved = resolveSessionStart({
			text: composed.text,
			mode,
			picks: practicePropsRef.current,
			attachmentNames: activeModeSpec.supportsAttachments ? attachments.readyItems.map((item) => item.name) : [],
		});
		if (!resolved || startingRef.current) return;
		// Unconfigured: the send INTERCEPTS into the setup flow (the draft
		// stays in the textarea; the learner sends it after Save).
		if (!configured) {
			setSetupIntercepted(true);
			setSetupOpen(true);
			return;
		}
		// The pre-send KEY guards (owner interlude, no-orphan-chats): the
		// models case guards BEFORE creation; the key cases must too — a
		// refused first send would otherwise leave an orphan error-shell
		// chat in the sidebar (the 503 lands only after POST /api/chats
		// already created the record). Zero providers opens connection setup;
		// an unavailable selection with another provider opens its ordinary
		// picker. The server's admission gate remains the belt.
		if (zeroKeys) {
			setSetupIntercepted(true);
			setSetupOpen(true);
			return;
		}
		const fallbackModel =
			mode === "curriculum-architect"
				? (initialCurriculaSettings?.model?.model ?? catalog?.slots.strong?.model)
				: catalog?.slots.strong?.model;
		const effectiveModelKey =
			activeSlotModelKeyRef.current ??
			(fallbackModel ? `${fallbackModel.provider}:${fallbackModel.id}` : undefined);
		if (selectedModelUnavailable(catalog, effectiveModelKey, catalogRefreshing)) {
			openModelPicker();
			return; // Preserve the draft and never create an orphan session.
		}
		startingRef.current = true;
		setBusy(true);
		setStartError(null);
		try {
			if (mode === "curriculum-architect") {
				const { curriculumId } = await createCurriculumFromDraft({
					text: topicRef.current,
					readyItems: attachments.readyItems,
					picks: practicePropsRef.current,
				});
				attachments.clear();
				const curriculumHref = `/curricula/${curriculumId}`;
				notifyNavigationPending(curriculumHref);
				router.push(curriculumHref);
				return;
			}
			// The map context (owner, 2026-10-04): picks in EITHER mode ride
			// the CREATION as graphContext — the server writes a
			// graph-context marker as message[0] (a separate custom message
			// before the learner's first user message, propositions + the
			// chains among them); the prompt stays the learner's own words
			// or the synthesized opening when launched straight from picks.
			const target = await starterRef.current.start({
				title: resolved.title,
				openingPrompt: resolved.openingPrompt,
				rawText: topicRef.current,
				...(activeModeSpec.supportsAttachments && attachments.readyItems.length > 0
					? { readyAttachments: attachments.readyItems }
					: {}),
				...(composed.images.length > 0 ? { images: composed.images } : {}),
				...(mode !== "teach" ? { kind: mode } : {}),
				...(resolved.graphContext ? { graphContext: resolved.graphContext } : {}),
			}, fetch, JSON.stringify(catalog?.slots.strong));
			attachments.clear();
			notifyNavigationPending(target);
			router.push(target);
		} catch (err) {
			startingRef.current = false;
			setBusy(false);
			setStartError(err instanceof Error && err.message ? err.message : OPENING_PROMPT_FAILURE);
		}
	};

	const draftDrawContext = useMemo(
		() =>
			surfaceTarget && activeModeSpec.supportsAttachments
				? {
						placement: "input-bar" as const,
						surface: "draft" as const,
						draftKey: "home",
						kind: pluginSessionKindFor(mode),
						surfaceTarget,
						onAttachImage: (file: File) => attachments.ingestFiles([file]),
					}
				: undefined,
		[surfaceTarget, activeModeSpec.supportsAttachments, mode, attachments.ingestFiles],
	);

	return (
		<div className="relative h-dvh">
			{arrivalCurtain && <RoomArrivalCurtain label="Opening the room…" />}
			{/* Window-drag strip (merged chrome, owner 2026-09-17): a dedicated
			    mask element, deliberately FIRST in the DOM. Electron's app-region
			    mask resolves by DOM order — a no-drag element subtracts only drag
			    regions that came EARLIER in the tree — not by z-index, so the
			    header's old inline drag region (after <main>) re-added itself over
			    the graph chrome row's carve-out and the buttons dragged the window.
			    Placed first, every carved control (chrome row, node detail card,
			    the toggle) comes later and subtracts correctly. Pure mask: it
			    never needs to receive events — the mask routes the pixels. */}
			<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />

			{/* The main view — full-bleed (owner, graph-view round 1): no
			    padding on any side; it runs from the sidebar to the right edge
			    and from the bottom to the top, under everything else. With
			    rendering OFF (graph.rendering, owner 2026-10-06) it is the
			    MINIMAL HOME — a quiet knowledge-base summary + the graph
			    chrome's survivors; data, extraction, and the pick flow are
			    untouched, and the chain table stays behind its button. */}
			<div ref={bodyRef} data-full-viewport-surface="true" className="absolute inset-0">
			<div className={chainSelectOpen ? "absolute inset-0 z-30" : "absolute inset-0"}>
				{rendering ? (
					<AmbientSkyCanvas
						chainSelectOpen={chainSelectOpen}
						practiceSelection={pickedIds}
						onPracticeSelectionChange={applyPracticeProps}
						onChainSelectClose={closeChainSelect}
					/>
				) : (
					<MinimalHome
						chainSelectOpen={chainSelectOpen}
						practiceSelection={pickedIds}
						onPracticeSelectionChange={applyPracticeProps}
						onChainSelectClose={closeChainSelect}
						enableFileDrop={false}
					/>
				)}
			</div>

			{/* The teacher's welcome: centered on a fresh board (with quiet chalk constellation backdrop),
			    and floating top-left over the drifting ambient Sky once sessions exist. */}
			{isFreshWelcome ? (
				<>
					<svg
						aria-hidden="true"
						viewBox="0 0 1200 720"
						preserveAspectRatio="xMidYMid slice"
						className="pointer-events-none absolute inset-0 z-[4] h-full w-full opacity-[0.14]"
					>
						<g fill="none" stroke="var(--chalk)" strokeWidth="0.9">
							<path d="M180 210 Q 380 120, 560 220 T 980 190" strokeDasharray="3 7" />
							<path d="M260 470 Q 520 390, 760 450 T 1040 370" strokeDasharray="2 8" opacity="0.6" />
							<line x1="210" y1="220" x2="340" y2="168" opacity="0.45" />
							<line x1="820" y1="215" x2="945" y2="195" opacity="0.45" />
						</g>
						<g fill="var(--chalk)">
							<circle cx="210" cy="220" r="2.2" />
							<circle cx="340" cy="168" r="1.8" opacity="0.7" />
							<circle cx="560" cy="220" r="2" opacity="0.6" />
							<circle cx="820" cy="215" r="2.2" />
							<circle cx="945" cy="195" r="1.8" opacity="0.75" />
							<circle cx="290" cy="458" r="1.6" opacity="0.5" />
							<circle cx="910" cy="412" r="2" opacity="0.55" />
						</g>
					</svg>
					<div className="pointer-events-none absolute inset-x-0 bottom-44 top-14 z-10 flex items-center justify-center px-6">
						<HomeGreeting
							initialRows={initialChats}
							initialCurricula={initialCurricula}
							refreshOnMount={false}
							nowMs={initialNowMs}
							needsSetup={zeroKeys || !configured}
							onOpenSetup={() => {
								setSetupIntercepted(false);
								setSetupOpen(true);
							}}
							onStartNew={() => topicInputRef.current?.focus()}
							onPickStarter={(kind, prompt) => {
								setMode(kind);
								if (prompt) {
									topicRef.current = prompt;
									setTopic(prompt);
								}
								if (zeroKeys || !configured) {
									setSetupIntercepted(Boolean(prompt));
									setSetupOpen(true);
									return;
								}
								requestAnimationFrame(() => topicInputRef.current?.focus());
							}}
						/>
					</div>
				</>
			) : (
				<>
					<div aria-hidden className="pointer-events-none absolute inset-0 z-[5] bg-[radial-gradient(ellipse_60%_52%_at_18%_22%,color-mix(in_oklab,var(--board)_90%,transparent)_28%,transparent_74%)]" />
					<div className="pointer-events-none absolute left-14 top-16 z-10 w-fit max-w-[calc(100%-2rem)] pr-6 max-md:left-4 max-md:top-14">
						<HomeGreeting
							initialRows={initialChats}
							initialCurricula={initialCurricula}
							initialSpacedRevisits={initialSpacedRevisits}
							refreshOnMount={false}
							nowMs={initialNowMs}
							needsSetup={zeroKeys || !configured}
							showEnterCue={!composerFocused && !setupOpen && !chainSelectOpen && activePicks.length === 0}
							onOpenSetup={() => {
								setSetupIntercepted(false);
								setSetupOpen(true);
							}}
							onStartNew={() => topicInputRef.current?.focus()}
						/>
					</div>
				</>
			)}


			{/* New session — unified bottom --ink composer ledge (zero StatsBar, zero sky counts) */}
			<div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-10 pt-4", BOARD_DOCK_FLOOR)}>
				<div className={cn("pointer-events-auto", BOARD_DOCK)}>
					<SelectedSkyPicks
						picks={activePicks}
						onRemove={(id) => applyPracticeProps(practicePropsRef.current.filter((p) => p.id !== id))}
						align="start"
						disabled={busy}
						className="mb-2"
					/>
					<ComposerActions
						picker={activeModeSpec.supportsSkyPicks && !isFreshWelcome && (
							<NodePickerControl
								count={practiceProps.length}
								onOpen={() => setChainSelectOpen(true)}
								onClear={() => applyPracticeProps([])}
							/>
						)}
						dictation={<DictationStatusPill dictation={dictation} />}
						setup={isFreshWelcome ? undefined : zeroKeys ? (
							<ZeroKeysPill inline onOpen={() => setSetupOpen(true)} />
						) : (
							!configured && <ModelSetupPill inline onOpen={() => setSetupOpen(true)} />
						)}
					/>
					{startError && <p role="alert" className="mb-2 text-sm text-[var(--miss)]">{startError}</p>}
					<div
						data-attachment-composer=""
						data-dictation-state={dictationFieldState(dictation)}
						onFocus={(e) => {
							const t = e.target as HTMLElement | null;
							if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) {
								setComposerFocused(true);
							}
						}}
						onBlur={(e) => {
							const rel = e.relatedTarget as HTMLElement | null;
							if (!rel || !e.currentTarget.contains(rel) || !(rel.tagName === "TEXTAREA" || rel.tagName === "INPUT" || rel.isContentEditable)) {
								setComposerFocused(false);
							}
						}}
						className={cn(COMPOSER_SHELL, dictationSurfaceClass(dictation))}
					>
						<AttachmentDraftProvider
							controller={attachments}
							enabled={activeModeSpec.supportsAttachments}
							dropDisabledReason={activeModeSpec.attachmentDisabledReason}
						>
							<HomeComposer
								submitting={busy}
								value={topic}
								onChange={(value) => {
									dictation.clearOutcome?.();
									topicRef.current = value;
									setTopic(value);
								}}
								onSend={() => {
									void start();
								}}
								canSend={(topic.trim().length > 0 || dictation.active || activePicks.length > 0 || (activeModeSpec.supportsAttachments && attachments.hasReadyItems)) && !busy && !attachments.busy}
								inputRef={topicInputRef}
								autoFocus={!hasRecent}
								onEscape={dictation.active ? dictation.cancel : undefined}
								attachmentsEnabled={activeModeSpec.supportsAttachments}
								attachmentDisabledReason={activeModeSpec.attachmentDisabledReason}
								attachmentSlot={
									<AttachmentTray
										returnFocusRef={topicInputRef}
										className="px-2.5 pt-2"
									/>
								}
								modeSwitchSlot={
									<div
										className="inline-flex max-w-full flex-nowrap items-center gap-0.5 rounded-full bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] p-[3px]"
										role="radiogroup"
										aria-label="Kind of session"
										data-testid="home-mode-switch"
										onKeyDown={(e) => {
											const idx = availableModes.findIndex((m) => m.id === mode);
											if (idx < 0) return;
											let nextIdx: number | null = null;
											if (e.key === "ArrowRight" || e.key === "ArrowDown") nextIdx = (idx + 1) % availableModes.length;
											else if (e.key === "ArrowLeft" || e.key === "ArrowUp") nextIdx = (idx - 1 + availableModes.length) % availableModes.length;
											else if (e.key === "Home") nextIdx = 0;
											else if (e.key === "End") nextIdx = availableModes.length - 1;
											if (nextIdx === null) return;
											e.preventDefault();
											const nextMode = availableModes[nextIdx]!;
											setMode(nextMode.id as ChatKind);
											e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="home-mode-${nextMode.id}"]`)?.focus();
										}}
									>
										{availableModes.map((m) => {
											const checked = mode === m.id;
											return (
												<button
													key={m.id}
													type="button"
													role="radio"
													aria-checked={checked}
													tabIndex={checked ? 0 : -1}
													data-testid={`home-mode-${m.id}`}
													onClick={(e) => {
														blurAfterPointerClick(e);
														setMode(m.id as ChatKind);
													}}
													className={
														"inline-flex h-[32px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 lg:px-3 font-ui text-sm font-medium transition-colors " +
														(checked
															? "bg-[var(--board)] text-[var(--ink)] ring-1 ring-[var(--line-strong)] shadow-xs"
															: "text-[var(--dust)] hover:text-[var(--chalk)]")
													}
												>
													{m.id === "curriculum-architect" ? (
														<CurriculaPathIcon className="size-3.5" />
													) : m.id === "teach" ? (
														<BookOpenIcon aria-hidden="true" className="size-3.5" />
													) : m.id === "practice" ? (
														<TargetIcon aria-hidden="true" className="size-3.5" />
													) : m.icon ? (
														<SafeSvgIcon svg={m.icon} className="size-3.5 [&>svg]:size-3.5" />
													) : (
														<FlagIcon aria-hidden="true" className="size-3.5" />
													)}
													{m.label}
												</button>
											);
										})}
									</div>
								}
								dictationSlot={<DictationMicButton dictation={dictation} />}
								drawSlot={
									draftDrawContext ? (
										<PluginInputInstruments
											context={draftDrawContext}
											size="md"
											disabled={busy || attachments.busy}
										/>
									) : undefined
								}
								placeholder={
									mode === "practice"
										? activePicks.length > 0
											? VOICE.placeholders.homePracticePicked
											: VOICE.placeholders.homePractice
										: mode === "curriculum-architect"
											? activePicks.length > 0
												? VOICE.placeholders.homeCurriculumPicked
												: (activeModeSpec.placeholder ?? VOICE.placeholders.homeCurriculum)
											: !activeModeSpec.builtin
												? (activeModeSpec.placeholder ?? `Start a ${activeModeSpec.label} ${activeModeSpec.sessionNoun}…`)
												: activePicks.length > 0
													? VOICE.placeholders.homeLessonPicked
													: VOICE.placeholders.homeLesson
								}
								submitAriaLabel={
									mode === "curriculum-architect" ? "Start curriculum" : mode === "practice" ? "Start practice" : "Start lesson"
								}
								inputAriaLabel={
									mode === "practice"
										? VOICE.placeholders.homePractice
										: mode === "curriculum-architect"
											? (activeModeSpec.placeholder ?? VOICE.placeholders.homeCurriculum)
											: !activeModeSpec.builtin
												? (activeModeSpec.placeholder ?? `Start a ${activeModeSpec.label} ${activeModeSpec.sessionNoun}…`)
												: VOICE.placeholders.homeLesson
								}
							/>
						</AttachmentDraftProvider>
					</div>
				</div>
			</div>

			<SurfaceRegion target={surfaceTarget} />
			</div>
			{/* Floating host chrome stays outside page-content coverage when idle,
			    and yields completely while a full-pane plugin surface (e.g. Drawing Pad)
			    is open so TopBar controls never collide with surface actions or Electron WCO. */}
			{!chromeStyle && (
				<header className="lh-wco-gutter pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-4 py-3 [--lh-header-pr:1rem]">
					<div className="lh-no-drag pointer-events-auto flex items-center gap-1.5">
						<SidebarToggle />
					</div>
					{!(isFreshWelcome && (zeroKeys || !configured)) && (
						<div className="lh-no-drag pointer-events-auto flex shrink-0 items-center gap-2">
							<SideWorkPill />
							<SessionControlsPopover
								slot={mode === "curriculum-architect" ? "curricula" : "strong"}
								initialModels={initialModels}
								initialCurricula={initialCurriculaSettings}
								onModelChange={handleSlotModelChange}
							/>
						</div>
					)}
				</header>
			)}

			{/* First-run setup (unconfigured): the CTA's target and the send
			    interception's landing surface — stage 1 is the self-contained
			    first-key screen (zero-keys wave); Save never sends — the
			    draft stays for the learner to send (owner 2026-10-09). */}
			<SetupDialog
				open={setupOpen}
				interceptedDraft={setupIntercepted}
				onClose={() => {
					setSetupOpen(false);
					setSetupIntercepted(false);
					writeSessionPrefRaw(SESSION_PREF_KEYS.firstRunSetupDismissed, "1");
				}}
				onDone={() => {
					setSetupOpen(false);
					setSetupIntercepted(false);
					// Save only saves: the draft waits in the composer.
					requestAnimationFrame(() => topicInputRef.current?.focus());
				}}
			/>
		</div>
	);
}
