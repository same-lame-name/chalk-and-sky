"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeftIcon, MoreHorizontalIcon, SparklesIcon, Trash2Icon, XIcon } from "lucide-react";
import { useActivity } from "@/components/activity-dock";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Chat } from "@/components/chat";
import { BOARD_TITLE, BoardTitleBlock } from "@/components/board/board-header";
import { ClassroomText } from "@/components/classroom-text";
import { type CompanionPanelItem } from "@/components/companion-sidebar";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem } from "@/components/platform/context-menu-item";
import { type SessionSeed } from "@/components/session-seed";
import { VOICE } from "@/components/teacher-voice";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { StableLabel } from "@/components/ui/stable-label";
import { cn } from "@/lib/utils";
import type {
	CurriculaViewMode,
	CurriculumProblem,
	CurriculumRecord,
	CurriculumSnapshot,
	CurriculumUnit,
	StagedAttachment,
} from "@/src/core";
import { CurriculumMaterialsPopover } from "./curriculum-materials-popover";
import { CurriculumMobileAccordion } from "./curriculum-mobile-accordion";
import { CurriculumLayoutSwitch } from "./curriculum-top-bar";

const CurriculumAtlas = dynamic(
	() => import("./curriculum-atlas").then((m) => m.CurriculumAtlas),
	{ ssr: false },
);

export interface CurriculumDraftStudioProps {
	initialSeed: SessionSeed;
	curriculum: CurriculumRecord;
	units: readonly CurriculumUnit[];
	sources: CurriculumSnapshot["sources"];
	problemsByUnit?: Readonly<Record<string, readonly CurriculumProblem[]>>;
	upNextUnitIds: readonly string[];
	shapingFullMapOpen: boolean;
	pathView?: CurriculaViewMode;
	onChangePathView?: (next: CurriculaViewMode) => void;
	onRequestDelete?: () => void;
	activating: boolean;
	architectBusy: boolean;
	shapingCompanionPanels: readonly CompanionPanelItem[];
	composerSeed: { text: string; nonce: number } | null;
	onSeedComposer?: (text: string) => void;
	onCloseFullMap: () => void;
	onActivate: () => void;
	onRefreshSnapshot: () => void;
	onRenameTitle: (title: string) => void;
	onBusyChange: (busy: boolean) => void;
	onBeforeSendAttachments: (items: readonly StagedAttachment[]) => Promise<readonly StagedAttachment[] | void>;
}

/**
 * Draft Posture (Shaping) view for `CurriculumStudio`:
 * Full-bleed `<Chat />` room kept mounted across full-screen Study Atlas peeks
 * so live streams, scroll position, and unsent drafts survive cleanly.
 * Surfaces live material indexing progress (`D10`) and a dismissible post-compile
 * composer-seed chip when extracted problems are ready to bind.
 */
export function CurriculumDraftStudio({
	initialSeed,
	curriculum,
	units,
	sources,
	problemsByUnit,
	upNextUnitIds,
	shapingFullMapOpen,
	pathView = "atlas",
	onChangePathView,
	onRequestDelete,
	activating,
	architectBusy,
	shapingCompanionPanels,
	composerSeed,
	onSeedComposer,
	onCloseFullMap,
	onActivate,
	onRefreshSnapshot,
	onRenameTitle,
	onBusyChange,
	onBeforeSendAttachments,
}: CurriculumDraftStudioProps) {
	const showingFullMap = shapingFullMapOpen && units.length > 0;
	const [menuOpen, setMenuOpen] = useState(false);
	const [dismissedReadyChip, setDismissedReadyChip] = useState(false);
	const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
	const { feed } = useActivity();

	const { compilingProgress, totalExtractedProblems, linkedCorpusProblems } = useMemo(() => {
		const sourceIdSet = new Set(sources.map((s) => s.corpusSourceId));
		const activeRuns = (feed.corpusCompilations ?? []).filter((run) => sourceIdSet.has(run.sourceId));
		let done = 0;
		let total = 0;
		let isCompiling = false;

		if (activeRuns.length > 0) {
			isCompiling = true;
			for (const run of activeRuns) {
				done += run.done;
				total += run.total;
			}
		} else {
			for (const att of sources) {
				const d = att.dossier;
				if (d && (d.compileStatus === "running" || d.compileStatus === "pending")) {
					isCompiling = true;
					done += d.windowsDone;
					total += d.windowsTotal;
				}
			}
		}

		const extracted = sources.reduce((sum, s) => sum + (s.dossier?.extractedProblemCount ?? 0), 0);
		let linked = 0;
		if (problemsByUnit) {
			for (const list of Object.values(problemsByUnit)) {
				for (const p of list) {
					if (p.corpusProblemId) linked++;
				}
			}
		}

		return {
			compilingProgress: isCompiling ? { done, total } : null,
			totalExtractedProblems: extracted,
			linkedCorpusProblems: linked,
		};
	}, [sources, feed.corpusCompilations, problemsByUnit]);

	const wasCompilingRef = useRef(false);
	useEffect(() => {
		const nowCompiling = compilingProgress !== null;
		if (wasCompilingRef.current && !nowCompiling) {
			onRefreshSnapshot();
		}
		wasCompilingRef.current = nowCompiling;
	}, [compilingProgress, onRefreshSnapshot]);

	const showIndexReadyChip =
		!compilingProgress &&
		!dismissedReadyChip &&
		units.length > 0 &&
		totalExtractedProblems > 0 &&
		linkedCorpusProblems === 0 &&
		Boolean(onSeedComposer);

	const aboveComposerExtra = showIndexReadyChip ? (
		<DisclosureMotion open={true}>
			<div
				data-testid="draft-material-index-ready"
				className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3 py-1.5 font-ui text-xs text-[var(--chalk-soft)]"
			>
				<button
					type="button"
					data-testid="draft-material-index-seed-chip"
					onClick={() => onSeedComposer?.(VOICE.curricula.linkMaterialsComposerPrompt(totalExtractedProblems))}
					className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-left text-[var(--chalk)] transition-colors hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [@media(pointer:coarse)]:min-h-11"
				>
					<SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />
					<span className="truncate tabular-nums">
						{VOICE.curricula.materialIndexReady(totalExtractedProblems)}
					</span>
				</button>
				<button
					type="button"
					aria-label="Dismiss"
					data-testid="draft-material-index-dismiss"
					onClick={() => setDismissedReadyChip(true)}
					className="inline-flex size-6 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
				>
					<XIcon aria-hidden="true" className="size-3.5" />
				</button>
			</div>
		</DisclosureMotion>
	) : undefined;

	return (
		<div className="relative h-dvh w-full">
			{/* Keep Draft <Chat /> mounted across full-map peeks so live streams, scroll, and unsent drafts survive. */}
			<div
				data-testid="curriculum-shaping-room"
				aria-hidden={showingFullMap}
				className={cn("h-dvh w-full", showingFullMap && "hidden")}
			>
				<Chat
					{...initialSeed}
					title={curriculum.title}
					curtainLabel="Opening the curriculum…"
					surfaceActive={!showingFullMap}
					shortcutPath={`/curricula/${encodeURIComponent(curriculum.id)}`}
					headerPhaseOverride={VOICE.curricula.shapingSubtitle}
					headerRightExtra={
						<div className="flex items-center gap-2">
							{compilingProgress && (
								<span
									role="status"
									aria-live="polite"
									data-testid="draft-compiling-indicator"
									className="lh-no-drag inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--dust)]"
								>
									<BrailleSpinner decorative className="text-[var(--ink)]" />
									<span className="tabular-nums">
										{VOICE.curricula.indexingMaterials(compilingProgress.done, compilingProgress.total)}
									</span>
								</span>
							)}
							<CurriculumMaterialsPopover
								curriculumId={curriculum.id}
								sources={sources}
								hideWhenEmpty
								onChanged={onRefreshSnapshot}
							/>
							{units.length > 0 && (
								<Button
									type="button"
									variant="ink"
									size="sm"
									disabled={activating || architectBusy}
									data-testid="curriculum-begin-path"
									onClick={onActivate}
									className="lh-no-drag h-8 rounded-full px-3.5 text-xs"
								>
									<StableLabel
										active={activating ? "busy" : "idle"}
										labels={{
											idle: VOICE.curricula.beginPath,
											busy: VOICE.curricula.beginningPath,
										}}
									/>
								</Button>
							)}
							{onRequestDelete && (
								<>
									<Hint label="Curriculum actions" side="bottom">
										<button
											ref={menuAnchorRef}
											type="button"
											aria-label="Curriculum actions"
											aria-expanded={menuOpen}
											data-testid="curriculum-more-menu"
											onClick={() => setMenuOpen((v) => !v)}
											className="lh-no-drag inline-flex size-8 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
										>
											<MoreHorizontalIcon aria-hidden="true" className="size-4" />
										</button>
									</Hint>
									{menuOpen && (
										<MenuShell
											anchorRef={menuAnchorRef}
											align="right"
											preferredSide="down"
											testid="curriculum-overflow-menu"
											onClose={() => {
												setMenuOpen(false);
												return "closed";
											}}
											role="menu"
											menuClass="w-52 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
										>
											<ContextMenuItem
												icon={<Trash2Icon className="size-3.5" />}
												label="Delete curriculum…"
												tone="destructive"
												testId="curriculum-menu-delete"
												onClick={() => {
													setMenuOpen(false);
													onRequestDelete();
												}}
											/>
										</MenuShell>
									)}
								</>
							)}
						</div>
					}
					extraCompanionPanels={shapingCompanionPanels}
					composerPlaceholder={VOICE.placeholders.draftShaping}
					aboveComposerExtra={aboveComposerExtra}
					onRenameTitle={onRenameTitle}
					composerSeed={composerSeed}
					onBusyChange={onBusyChange}
					onBeforeSendAttachments={onBeforeSendAttachments}
				/>
			</div>

			{showingFullMap && (
				<div data-testid="curriculum-shaping-full-map" className="flex h-dvh flex-col bg-[var(--board)]">
					<div className="shrink-0 border-b border-[var(--line)]/60">
						<TopBar board>
							<BoardTitleBlock
								title={
									<h1 className={BOARD_TITLE}>
										<ClassroomText variant="inline">{curriculum.title}</ClassroomText>
									</h1>
								}
								phase={`Draft path · ${units.length} ${units.length === 1 ? "step" : "steps"}`}
							/>
							<div className="ml-auto flex shrink-0 items-center gap-2 pt-0.5">
								{onChangePathView && (
									<CurriculumLayoutSwitch
										pathView={pathView}
										onChangePathView={onChangePathView}
										compactBelowXl={false}
									/>
								)}
								<Button
									type="button"
									variant="outline"
									size="sm"
									data-testid="shaping-back-to-chat"
									onClick={onCloseFullMap}
									className="lh-no-drag h-8 rounded-full px-3 text-xs"
								>
									<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
									<span>{VOICE.curricula.backToShaping}</span>
								</Button>
								<Button
									type="button"
									variant="ink"
									size="sm"
									disabled={activating || architectBusy}
									data-testid="curriculum-begin-path"
									onClick={onActivate}
									className="lh-no-drag h-8 rounded-full px-3.5 text-xs"
								>
									<StableLabel
										active={activating ? "busy" : "idle"}
										labels={{
											idle: VOICE.curricula.beginPath,
											busy: VOICE.curricula.beginningPath,
										}}
									/>
								</Button>
							</div>
						</TopBar>
					</div>
					<div className="min-h-0 flex-1">
						{pathView === "list" ? (
							<CurriculumMobileAccordion
								curriculumId={curriculum.id}
								goal={curriculum.goal}
								milestones={curriculum.milestones}
								units={units}
								upNextUnitIds={upNextUnitIds}
								selectedUnitId={null}
								readOnly
								onSelectUnit={() => {}}
							/>
						) : (
							<CurriculumAtlas
								curriculumId={curriculum.id}
								goal={curriculum.goal}
								milestones={curriculum.milestones}
								units={units}
								upNextUnitIds={upNextUnitIds}
								selectedUnitId={null}
								readOnly
								onSelectUnit={() => {}}
							/>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
