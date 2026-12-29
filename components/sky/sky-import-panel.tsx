"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {
	CheckIcon,
	ChevronRightIcon,
	CompassIcon,
	FileTextIcon,
	FileUpIcon,
	FolderIcon,
	FolderUpIcon,
	SparklesIcon,
	SquareIcon,
	XIcon,
} from "lucide-react";
import { IMPORT_ACCEPT } from "@/lib/notes-import-limits.ts";
import { type GroupedPipelineRun, type SourceFolder } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { useInteractionLayer } from "@/components/interaction-layers";
import { NotebookPicker } from "@/components/notebook-picker";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import {
	formatImportFileSize,
	type PendingDuplicateImport,
	type QueuedImportFile,
	type SkyImportDelta,
	type StagedNotesFile,
} from "@/components/sky/use-sky-notes-import";

/** Calm floating drawer anchored below Sky's top-right toolbar covering all 3 acts:
 *  (1) Transparent staging sheet before extraction runs,
 *  (2) Grouped live inspectable & stoppable build rows,
 *  (3) Honest post-import delta arrival card with Show in Sky / Teach / Practice. */
export function SkyImportPanel({
	variant = "tray",
	stagingOpen,
	stagedFiles,
	stagingNotices,
	selectedFolderId,
	onSelectFolderId,
	availableFolders,
	queuedFiles,
	pendingDuplicates = [],
	groupedRuns,
	stoppingChatIds,
	delta,
	onStageFiles,
	onRemoveStagedFile,
	onConfirmImport,
	onCloseStaging,
	onCancelQueuedFile,
	onReextractDuplicate,
	onSkipDuplicate,
	onStopRun,
	onCreateNotebook,
	onDismissDelta,
	onShowAddedInSky,
}: {
	variant?: "card" | "tray";
	stagingOpen: boolean;
	stagedFiles: readonly StagedNotesFile[];
	stagingNotices: readonly string[];
	selectedFolderId: string | null;
	onSelectFolderId: (id: string | null) => void;
	availableFolders: readonly SourceFolder[];
	queuedFiles: readonly QueuedImportFile[];
	pendingDuplicates?: readonly PendingDuplicateImport[];
	groupedRuns: readonly GroupedPipelineRun[];
	stoppingChatIds: ReadonlySet<string>;
	delta: SkyImportDelta | null;
	onStageFiles: (files: FileList | null) => void;
	onRemoveStagedFile: (key: string) => void;
	onConfirmImport: () => void;
	onCloseStaging: () => void;
	onCancelQueuedFile: (key: string) => void;
	onReextractDuplicate?: (key: string) => void;
	onSkipDuplicate?: (key: string) => void;
	onStopRun: (chatId: string) => void;
	onCreateNotebook?: (name: string) => Promise<string | void>;
	onDismissDelta: () => void;
	onShowAddedInSky: (ids: readonly string[]) => void;
}) {
	const rootRef = useRef<HTMLDivElement>(null);
	const filesRef = useRef<HTMLInputElement>(null);
	const folderRef = useRef<HTMLInputElement>(null);
	const [expandedRunDetails, setExpandedRunDetails] = useState<Set<string>>(() => new Set());
	const [notebookMenuOpen, setNotebookMenuOpen] = useState(false);
	const [nowMs, setNowMs] = useState(() => Date.now());
	const startedAtRef = useRef<number | null>(null);

	const hasLiveRuns = groupedRuns.length > 0 || queuedFiles.length > 0;
	useEffect(() => {
		if (!hasLiveRuns) {
			startedAtRef.current = null;
			return;
		}
		if (startedAtRef.current === null) startedAtRef.current = Date.now();
		setNowMs(Date.now());
		const id = window.setInterval(() => setNowMs(Date.now()), 1000);
		return () => window.clearInterval(id);
	}, [hasLiveRuns]);

	useInteractionLayer({
		kind: "popup",
		enabled: stagingOpen,
		rootRef,
		onClose: () => {
			setNotebookMenuOpen(false);
			onCloseStaging();
			return "closed";
		},
	});

	if (!stagingOpen && !hasLiveRuns && !delta && pendingDuplicates.length === 0) return null;

	const elapsedSec = startedAtRef.current ? Math.max(0, Math.floor((nowMs - startedAtRef.current) / 1000)) : 0;
	const elapsedLabel = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, "0")}`;

	const selectedFolder = availableFolders.find((f) => f.id === selectedFolderId) ?? null;

	const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
		onStageFiles(e.target.files);
		e.target.value = "";
	};

	const toggleRunDetails = (chatId: string) => {
		setExpandedRunDetails((prev) => {
			const next = new Set(prev);
			if (next.has(chatId)) next.delete(chatId);
			else next.add(chatId);
			return next;
		});
	};

	const tray = variant === "tray";
	const sectionClass = tray
		? "bg-[color-mix(in_oklab,var(--board-raised)_55%,transparent)] px-4 py-3"
		: "rounded-2xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_95%,transparent)] p-3.5 shadow-xl backdrop-blur-md";

	return (
		<div
			ref={rootRef}
			data-testid="sky-import-panel"
			data-variant={variant}
			className={
				tray
					? "flex max-h-[min(52vh,24rem)] w-full flex-col divide-y divide-[var(--line)] overflow-y-auto border-b border-[var(--line)] font-ui text-[var(--chalk)]"
					: "flex w-[min(32rem,calc(100vw-2rem))] flex-col gap-2.5 font-ui text-[var(--chalk)]"
			}
		>
			<input ref={filesRef} type="file" multiple accept={IMPORT_ACCEPT} className="hidden" onChange={onInputChange} />
			<input ref={folderRef} type="file" {...{ webkitdirectory: "" }} className="hidden" onChange={onInputChange} />

			{/* Act 1: Upfront Staging Sheet */}
			{stagingOpen && (
				<section
					data-testid="sky-import-staging"
					aria-label={VOICE.knowledge.import.title}
					className={
						tray
							? sectionClass
							: "rounded-2xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_95%,transparent)] p-4 shadow-xl backdrop-blur-md"
					}
				>
					<div className="flex items-start justify-between gap-2">
						<div>
							<h2 className="text-sm font-medium text-[var(--chalk)]">{VOICE.knowledge.import.title}</h2>
							<p className="mt-1 text-xs leading-relaxed text-[var(--dust)]">
								{VOICE.knowledge.import.description}
							</p>
						</div>
						<button
							type="button"
							onClick={onCloseStaging}
							aria-label={VOICE.knowledge.import.cancel}
							className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							<XIcon className="size-3.5" />
						</button>
					</div>

					<div className="mt-3 flex flex-wrap items-center gap-2">
						<button
							type="button"
							data-testid="sky-stage-choose-files"
							onClick={() => filesRef.current?.click()}
							className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1.5 text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							<FileUpIcon className="size-3.5" />
							{VOICE.knowledge.import.chooseFiles}
						</button>
						<button
							type="button"
							data-testid="sky-stage-choose-folder"
							onClick={() => folderRef.current?.click()}
							className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1.5 text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							<FolderUpIcon className="size-3.5" />
							{VOICE.knowledge.import.chooseFolder}
						</button>
					</div>

					{stagedFiles.length > 0 && (
						<div
							data-testid="sky-staged-file-list"
							className="mt-3 flex max-h-44 flex-col gap-1 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board)] p-1.5"
						>
							{stagedFiles.map((item) => (
								<div
									key={item.key}
									className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-[color-mix(in_oklab,var(--chalk)_4%,transparent)]"
								>
									<FileTextIcon className="size-3.5 shrink-0 text-[var(--dust)]" />
									<span className="min-w-0 flex-1 truncate text-[var(--chalk)]" title={item.path}>
										{item.path}
									</span>
									<span className="shrink-0 tabular-nums text-[var(--dust)]">
										{formatImportFileSize(item.size)}
									</span>
									<button
										type="button"
										onClick={() => onRemoveStagedFile(item.key)}
										aria-label={`Remove ${item.path}`}
										className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
									>
										<XIcon className="size-3" />
									</button>
								</div>
							))}
						</div>
					)}

					{stagingNotices.length > 0 && (
						<div className="mt-2.5 flex flex-col gap-1 text-xs text-[var(--caution)]" role="status">
							{stagingNotices.map((msg, i) => (
								<p key={i} className="leading-snug">{msg}</p>
							))}
						</div>
					)}

					<div className="mt-3 flex flex-col gap-1.5">
						<div className="flex items-center justify-between gap-2 text-xs">
							<span className="text-[var(--dust)]">{VOICE.knowledge.import.notebookLabel}</span>
							<button
								type="button"
								data-testid="sky-stage-notebook-toggle"
								aria-expanded={notebookMenuOpen}
								onClick={() => setNotebookMenuOpen((v) => !v)}
								className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-xs text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)]"
							>
								<FolderIcon className={cn("size-3.5", selectedFolder ? "text-[var(--ink)]" : "text-[var(--dust)]")} />
								<span className="max-w-44 truncate">
									{selectedFolder ? selectedFolder.name : VOICE.knowledge.import.notebookNone}
								</span>
								<ChevronRightIcon
									className={cn("size-3 text-[var(--dust)]", DISCLOSURE_CHEVRON_CLASS, notebookMenuOpen && "rotate-90")}
								/>
							</button>
						</div>
						<DisclosureMotion open={notebookMenuOpen} unmountWhenClosed>
							<NotebookPicker
								folders={availableFolders}
								selectedFolderId={selectedFolderId}
								showLooseOption
								looseLabel={VOICE.knowledge.import.notebookNone}
								onSelect={(id) => {
									onSelectFolderId(id);
									setNotebookMenuOpen(false);
								}}
								onCreateNotebook={onCreateNotebook}
								itemTestIdPrefix="sky-stage-nb-"
								looseTestId="sky-stage-nb-loose"
								newTestId="sky-stage-nb-new"
							/>
						</DisclosureMotion>
					</div>

					<p className="mt-2.5 text-xs leading-relaxed text-[var(--dust)]">
						{VOICE.knowledge.import.lessonNote}
					</p>

					<div className="mt-3 flex items-center justify-end gap-2 border-t border-[var(--line)] pt-3">
						<button
							type="button"
							onClick={onCloseStaging}
							className="cursor-pointer rounded-lg px-3 py-1.5 text-xs text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							{VOICE.knowledge.import.cancel}
						</button>
						<button
							type="button"
							data-testid="sky-stage-confirm"
							disabled={stagedFiles.length === 0}
							onClick={onConfirmImport}
							className="cursor-pointer rounded-lg bg-[var(--ink)] px-3.5 py-1.5 text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
						>
							{stagedFiles.length === 0
								? VOICE.knowledge.import.confirm(0).replace("0 files", "notes")
								: VOICE.knowledge.import.confirm(stagedFiles.length)}
						</button>
					</div>
				</section>
			)}

			{/* Act 2: Live Inspectable & Stoppable Build Card */}
			{hasLiveRuns && (
				<section
					data-testid="sky-import-live"
					aria-label={VOICE.knowledge.import.buildingTitle}
					className={sectionClass}
				>
					<div className="mb-1.5 flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<BrailleSpinner decorative className="text-[var(--ink)]" />
							<h3 className="text-xs font-medium text-[var(--chalk)]">{VOICE.knowledge.import.buildingTitle}</h3>
						</div>
						<span className="lh-data text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--dust)]" data-testid="sky-import-elapsed">
							{elapsedLabel}
						</span>
					</div>
					<p className="mb-2.5 text-[length:var(--lh-ui-micro)] leading-relaxed text-[var(--dust)]">
						You can leave Sky and start a lesson — we&apos;ll keep charting in the background.
					</p>
					<div className="flex flex-col gap-2">
						{groupedRuns.map((run) => {
							const stopping = stoppingChatIds.has(run.chatId);
							const expanded = expandedRunDetails.has(run.chatId);
							const doneParts = run.parts.filter((p) => p.phase === "merging" || p.phase === "auditing").length;
							const pct = run.totalParts > 1
								? Math.min(95, Math.max(8, Math.round((((run.currentPart ?? 1) - 0.5 + doneParts * 0.25) / run.totalParts) * 100)))
								: run.phase === "merging"
									? 85
									: run.phase === "auditing"
										? 65
										: run.phase === "extracting"
											? 35
											: 12;
							return (
								<div key={run.chatId} className="rounded-xl border border-[var(--line)] bg-[var(--board)] px-3 py-2.5">
									<div className="flex items-center justify-between gap-2">
										<div className="min-w-0 flex-1">
											<p className="truncate text-xs font-medium text-[var(--chalk)]" title={run.title}>
												{run.title}
											</p>
											<p className="mt-0.5 text-xs text-[var(--dust)]">
												{VOICE.knowledge.import.phaseLabel(run.phase, {
													current: run.currentPart,
													total: run.totalParts,
												})}
											</p>
										</div>
										<div className="flex shrink-0 items-center gap-1">
											{run.totalParts > 1 && (
												<button
													type="button"
													onClick={() => toggleRunDetails(run.chatId)}
													className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-1 text-xs text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
												>
													<ChevronRightIcon
														className={cn("size-3", DISCLOSURE_CHEVRON_CLASS, expanded && "rotate-90")}
													/>
													{expanded ? VOICE.knowledge.import.detailsHide : VOICE.knowledge.import.detailsShow}
												</button>
											)}
											<button
												type="button"
												data-testid={`sky-stop-run-${run.chatId}`}
												disabled={stopping}
												onClick={() => onStopRun(run.chatId)}
												className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-2 py-1 text-xs text-[var(--chalk-soft)] transition-colors hover:border-[color-mix(in_oklab,var(--miss)_50%,transparent)] hover:bg-[color-mix(in_oklab,var(--miss)_10%,transparent)] hover:text-[var(--miss)] disabled:opacity-50"
											>
												<SquareIcon className="size-2.5 fill-current" />
												{stopping ? VOICE.knowledge.import.stopping : VOICE.knowledge.import.stop}
											</button>
										</div>
									</div>
									<div
										className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)]"
										role="progressbar"
										aria-valuenow={pct}
										aria-valuemin={0}
										aria-valuemax={100}
									>
										<div
											className="h-full rounded-full bg-[var(--ink)] transition-[width] duration-500 ease-out motion-reduce:transition-none"
											style={{ width: `${pct}%` }}
										/>
									</div>
									{run.totalParts > 1 && (
										<DisclosureMotion open={expanded} unmountWhenClosed>
											<div className="mt-2 flex flex-col gap-1 border-t border-[var(--line)] pt-2">
												{run.parts.map((part) => (
													<div key={part.id} className="flex items-center justify-between text-xs text-[var(--dust)]">
														<span>{part.partLabel ? `Section ${part.partLabel}` : "Notes"}</span>
														<span>{VOICE.knowledge.import.phaseLabel(part.phase)}</span>
													</div>
												))}
											</div>
										</DisclosureMotion>
									)}
								</div>
							);
						})}

						{queuedFiles.map((queued) => (
							<div
								key={queued.key}
								className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board)] px-2.5 py-2"
							>
								<div className="min-w-0 flex-1">
									<p className="truncate text-xs font-medium text-[var(--chalk-soft)]">{queued.path}</p>
									<p className="mt-0.5 text-xs text-[var(--dust)]">
										{VOICE.knowledge.import.phaseLabel("queued")}
									</p>
								</div>
								<button
									type="button"
									onClick={() => onCancelQueuedFile(queued.key)}
									className="shrink-0 cursor-pointer rounded-md border border-[var(--line)] px-2 py-1 text-xs text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
								>
									{VOICE.knowledge.import.cancel}
								</button>
							</div>
						))}
					</div>
				</section>
			)}

			{/* Duplicate Consent Banner (architecture.md deliberate re-import policy) */}
			{pendingDuplicates.length > 0 ? (
				<section
					data-testid="sky-import-duplicates"
					aria-label="Already imported documents"
					className={sectionClass}
				>
					<div className="flex flex-col gap-2">
						{pendingDuplicates.map((dup) => (
							<div
								key={dup.key}
								className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board)] px-2.5 py-2 text-xs"
							>
								<div className="min-w-0 flex-1">
									<p className="truncate font-medium text-[var(--chalk)]" title={dup.path}>
										{dup.path}
									</p>
									<p className="mt-0.5 text-[var(--dust)]">
										Already imported{dup.existingFilePath ? ` as "${dup.existingFilePath}"` : ""}. Re-extract to update or skip.
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-1.5">
									<button
										type="button"
										data-testid="sky-duplicate-reextract"
										onClick={() => onReextractDuplicate?.(dup.key)}
										className="cursor-pointer rounded-md bg-[var(--ink)] px-2 py-1 font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
									>
										Re-extract
									</button>
									<button
										type="button"
										data-testid="sky-duplicate-skip"
										onClick={() => onSkipDuplicate?.(dup.key)}
										className="cursor-pointer rounded-md border border-[var(--line)] px-2 py-1 text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
									>
										Skip
									</button>
								</div>
							</div>
						))}
					</div>
				</section>
			) : null}

			{/* Act 3: Honest Post-Import Delta Arrival Card */}
			{delta && !hasLiveRuns && !(pendingDuplicates.length > 0 && delta.completedFiles === 0 && delta.failedFiles === 0) && (
				<section
					data-testid="sky-import-delta"
					aria-live="polite"
					className={sectionClass}
				>
					<div className="flex items-start justify-between gap-2">
						<div className="flex items-start gap-2">
							<span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--ink-wash)] text-[var(--ink)]">
								{delta.addedNodeIds.length > 0 ? (
									<SparklesIcon className="size-3" />
								) : (
									<CheckIcon className="size-3" />
								)}
							</span>
							<div>
								<h3 className="text-xs font-medium text-[var(--chalk)]">
									{delta.stoppedFiles > 0 && delta.completedFiles === 0
										? VOICE.knowledge.import.deltaStoppedTitle
										: delta.failedFiles > 0 || delta.notices.length > 0
											? VOICE.knowledge.import.deltaPartialTitle
											: delta.addedNodeIds.length > 0
												? VOICE.knowledge.import.deltaTitle
												: delta.reportedNodes > 0
													? "Linked to existing stars"
													: "Already in your Sky"}
								</h3>
								<p className="mt-0.5 text-xs text-[var(--chalk-soft)]">
									{delta.addedNodeIds.length > 0
										? VOICE.knowledge.import.deltaCounts(delta.addedNodeIds.length, delta.reportedChains)
										: delta.reportedNodes > 0
											? "These notes matched ideas already in your Sky — no duplicate stars were created."
											: "Everything in these notes was already charted — no duplicate stars were added."}
								</p>
								{delta.stoppedFiles > 0 && (
									<p className="mt-1 text-xs text-[var(--dust)]">
										{VOICE.knowledge.import.stoppedNote}
									</p>
								)}
							</div>
						</div>
						<button
							type="button"
							onClick={onDismissDelta}
							aria-label={VOICE.knowledge.import.dismiss}
							className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							<XIcon className="size-3.5" />
						</button>
					</div>

					{delta.errors.length > 0 && (
						<div className="mt-2.5 flex flex-col gap-1 rounded-xl border border-[color-mix(in_oklab,var(--miss)_35%,transparent)] bg-[color-mix(in_oklab,var(--miss)_8%,transparent)] p-2 text-xs text-[var(--miss)]" role="alert">
							{delta.errors.map((err, i) => (
								<p key={i} className="whitespace-pre-wrap break-words leading-snug">{err}</p>
							))}
						</div>
					)}

					{delta.notices.length > 0 && (
						<div className="mt-2 flex flex-col gap-1 text-xs text-[var(--dust)]" role="status">
							{delta.notices.map((notice, i) => (
								<p key={i} className="break-words leading-snug">{notice}</p>
							))}
						</div>
					)}

					{delta.addedNodeIds.length > 0 && (
						<div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] pt-2.5">
							<button
								type="button"
								data-testid="sky-delta-show"
								onClick={() => onShowAddedInSky(delta.addedNodeIds)}
								className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ink)] px-2.5 py-1 text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
							>
								<CompassIcon className="size-3" />
								{VOICE.knowledge.import.showInSky}
							</button>
							<Link
								href={`/chat/new?seed=${encodeURIComponent(delta.addedNodeIds.join(","))}`}
								className="inline-flex items-center rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
							>
								{VOICE.knowledge.import.teachThese}
							</Link>
							<Link
								href={`/chat/new?mode=practice&seed=${encodeURIComponent(delta.addedNodeIds.join(","))}`}
								className="inline-flex items-center rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
							>
								{VOICE.knowledge.import.practiceThese}
							</Link>
						</div>
					)}
				</section>
			)}
		</div>
	);
}
