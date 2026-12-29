"use client";

import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DraftShell, type DraftPick } from "@/components/new-session";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { SetupDialog } from "@/components/setup-dialog";
import {
	ModelSetupPill,
	ZeroKeysPill,
	openModelPicker,
	selectedModelUnavailable,
	useModelSetup,
} from "@/components/setup-cta";
import { AttachmentTray } from "@/components/attachment-tray";
import { AttachmentDraftProvider } from "@/components/platform/attachment-draft-context";
import { SESSION_PREF_KEYS, writeSessionPrefRaw } from "@/components/platform/client-prefs";
import { createCurriculumFromDraft } from "@/components/platform/start-curriculum";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useAttachmentDraft } from "@/components/use-attachment-draft";
import {
	resolveSessionMode,
	type CurriculaSettings,
	type GraphSnapshot,
	type ModelsSettings,
} from "@/src/core";

const LazyChainTableOverlay = lazy(() =>
	import("@/components/chain-table.tsx").then((m) => ({ default: m.ChainTableOverlay })),
);

/**
 * Sessionless `/curricula/new` room — identical in mechanics, typography, chrome,
 * TopBar model anchor (`<SessionControlsPopover />`), Sky idea picks, and
 * `[Attach · Sketch · Mic]` FileIngress to `/chat/new` (`DraftShell`).
 *
 * Zero DB row is created until Turn 1 is sent; attached documents (Desktop &
 * Browser) are strictly awaited into `corpus_sources` BEFORE routing.
 */
export function NewCurriculumRoom({
	initialConfigured,
	initialModels,
	initialCurricula,
	hasSkyIdeas = true,
}: {
	initialConfigured: boolean;
	initialModels?: ModelsSettings;
	initialCurricula?: CurriculaSettings;
	hasSkyIdeas?: boolean;
}) {
	const router = useRouter();
	const modeSpec = resolveSessionMode("curriculum-architect");
	const { catalog, configured, zeroKeys, refreshing: catalogRefreshing } = useModelSetup(initialConfigured);
	const initialEffectiveModel = initialCurricula?.model?.model ?? initialModels?.strong?.model;
	const activeModelKeyRef = useRef<string | undefined>(
		initialEffectiveModel ? `${initialEffectiveModel.provider}:${initialEffectiveModel.id}` : undefined,
	);
	const handleModelChange = useCallback((modelKey: string | undefined) => {
		activeModelKeyRef.current = modelKey;
	}, []);
	const [text, setText] = useState("");
	const textRef = useRef("");
	const [picks, setPicks] = useState<DraftPick[]>([]);
	const picksRef = useRef<DraftPick[]>([]);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [graphSnapshot, setGraphSnapshot] = useState<GraphSnapshot | null>(null);
	const [busy, setBusy] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const [setupOpen, setSetupOpen] = useState(false);
	const [setupIntercepted, setSetupIntercepted] = useState(false);
	const [focusToken, setFocusToken] = useState(0);
	const startingRef = useRef(false);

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
			: {
					active: true,
					priority: 100,
					policy: "chat",
					label: "Drop a book, syllabus, or notes to shape a curriculum",
					onAcceptFiles: (files, directories) => attachments.ingestFiles(files, directories),
					onPasteFiles: (files) => attachments.ingestFiles(files),
				},
	);

	const applyPicks = useCallback((next: DraftPick[]) => {
		picksRef.current = next;
		setPicks(next);
	}, []);

	const pickedIds = useMemo(() => new Set(picks.map((p) => p.id)), [picks]);

	const openSkyPicker = useCallback(() => {
		setPickerOpen(true);
		if (!graphSnapshot) {
			fetch("/api/graph")
				.then((r) => (r.ok ? (r.json() as Promise<GraphSnapshot>) : null))
				.then((snap) => {
					if (snap) setGraphSnapshot(snap);
				})
				.catch(() => {});
		}
	}, [graphSnapshot]);

	const closeSkyPicker = useCallback(() => {
		setPickerOpen(false);
		setFocusToken((t) => t + 1);
	}, []);

	const handleChange = useCallback((v: string) => {
		textRef.current = v;
		setText(v);
		setStartError(null);
	}, []);

	const handleSend = useCallback(async () => {
		if (attachments.busy || startingRef.current) return;
		const trimmed = textRef.current.trim();
		if (!trimmed && attachments.readyItems.length === 0 && picksRef.current.length === 0) return;

		if (!configured || zeroKeys) {
			setSetupIntercepted(true);
			setSetupOpen(true);
			return;
		}
		const fallbackModel = initialCurricula?.model?.model ?? catalog?.slots.strong?.model;
		const effectiveModelKey =
			activeModelKeyRef.current ??
			(fallbackModel ? `${fallbackModel.provider}:${fallbackModel.id}` : undefined);
		if (selectedModelUnavailable(catalog, effectiveModelKey, catalogRefreshing)) {
			openModelPicker();
			return;
		}

		startingRef.current = true;
		setBusy(true);
		setStartError(null);
		try {
			const { curriculumId } = await createCurriculumFromDraft({
				text: textRef.current,
				readyItems: attachments.readyItems,
				picks: picksRef.current,
			});
			attachments.clear();
			const target = `/curricula/${curriculumId}`;
			notifyNavigationPending(target);
			router.replace(target);
		} catch (err) {
			startingRef.current = false;
			setBusy(false);
			setStartError(err instanceof Error && err.message ? err.message : "Could not start curriculum.");
		}
	}, [attachments, catalog, catalogRefreshing, configured, initialCurricula, router, zeroKeys]);

	const setupCta = zeroKeys ? (
		<ZeroKeysPill inline onOpen={() => setSetupOpen(true)} />
	) : !configured ? (
		<ModelSetupPill inline onOpen={() => setSetupOpen(true)} />
	) : undefined;

	return (
		<div data-testid="new-curriculum-room" className="relative h-dvh w-full">
			<RoomArrivalCurtain label="Opening the board…" />
			<AttachmentDraftProvider controller={attachments} enabled={true}>
				<DraftShell
					surfacePath="/curricula/new"
					busy={busy}
					text={text}
					onChange={handleChange}
					onSend={() => void handleSend()}
					startError={startError}
					setupCta={setupCta}
					mode="curriculum-architect"
					modeSpec={modeSpec}
					picks={picks}
					onOpenPicker={openSkyPicker}
					onClearPicks={() => applyPicks([])}
					onRemovePick={(id) => applyPicks(picksRef.current.filter((p) => p.id !== id))}
					focusComposerToken={focusToken}
					showSkyPicker={hasSkyIdeas}
					modelSlot="curricula"
					initialModels={initialModels}
					initialCurricula={initialCurricula}
					onModelChange={handleModelChange}
					attachmentsBusy={attachments.busy}
					hasReadyAttachments={attachments.hasReadyItems}
					onAttachFiles={(files) => attachments.ingestFiles(files)}
					onAttachFolder={(folder) => attachments.ingestFolderPath(folder)}
					onPasteFiles={(files) => attachments.ingestFiles(files)}
					attachmentSlot={<AttachmentTray className="px-2.5 pt-2" />}
					overlay={
						pickerOpen && graphSnapshot ? (
							<Suspense fallback={null}>
								<LazyChainTableOverlay
									open={pickerOpen}
									nodes={graphSnapshot.propositions ?? []}
									chains={graphSnapshot.chains ?? []}
									sessions={graphSnapshot.sessions ?? {}}
									fileSources={graphSnapshot.fileSources ?? {}}
									selectMode
									controlledSelection={pickedIds}
									onSelectionChange={(ids) => {
										const byId = new Map((graphSnapshot.propositions ?? []).map((n) => [n.id, n]));
										const next: DraftPick[] = [];
										for (const id of ids) {
											const n = byId.get(id);
											if (n) next.push({ id: n.id, name: n.name, statement: n.statement });
										}
										applyPicks(next);
									}}
									onClose={closeSkyPicker}
								/>
							</Suspense>
						) : undefined
					}
				/>
			</AttachmentDraftProvider>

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
					setFocusToken((t) => t + 1);
				}}
			/>
		</div>
	);
}
