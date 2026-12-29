"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, ChevronDownIcon, Trash2Icon } from "lucide-react";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { VOICE } from "@/components/teacher-voice";
import type { GraphNode } from "@/src/core";

export interface ChainSelectionBarProps {
	selectMode?: boolean;
	ideaSelectActive: boolean;
	selectionCount: number;
	derivedChainCount: number;
	selectedSourceCount: number;
	fullySelectedFolderCount: number;
	selectionConnections: {
		selectedIds: readonly string[];
		relatedIds: readonly string[];
		expandedIds: readonly string[];
	};
	singleSelectedIdea?: GraphNode;
	onClear: () => void;
	onDelete: () => void;
	onSelect?: () => void;
	onClose: () => void;
}

/** Floating bottom action bar for idea picking, browse-mode selection, and source/notebook deletion. */
export function ChainSelectionBar({
	selectMode,
	ideaSelectActive,
	selectionCount,
	derivedChainCount,
	selectedSourceCount,
	fullySelectedFolderCount,
	selectionConnections,
	singleSelectedIdea,
	onClear,
	onDelete,
	onSelect,
	onClose,
}: ChainSelectionBarProps) {
	const [practiceMenuOpen, setPracticeMenuOpen] = useState(false);
	const practiceMenuAnchorRef = useRef<HTMLButtonElement>(null);
	const interactions = useOptionalInteractionLayers();

	useEffect(() => {
		if (!ideaSelectActive || selectionConnections.relatedIds.length === 0) {
			setPracticeMenuOpen(false);
		}
	}, [ideaSelectActive, selectionConnections.relatedIds.length]);

	useEffect(() => {
		if (!practiceMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (interactions && !interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="chain-idea-practice-menu"]'))) {
				return;
			}
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (practiceMenuAnchorRef.current?.contains(target)) return;
			setPracticeMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [practiceMenuOpen, interactions]);

	const visible = selectMode
		? selectionCount > 0
		: ideaSelectActive
			? selectionConnections.selectedIds.length > 0
			: selectedSourceCount > 0 || fullySelectedFolderCount > 0;
	if (!visible) return null;

	const ideaTopicQuery = singleSelectedIdea ? `&topic=${encodeURIComponent(singleSelectedIdea.name)}` : "";
	const practiceSelectedHref = `/chat/new?mode=practice&seed=${encodeURIComponent(selectionConnections.selectedIds.join(","))}${ideaTopicQuery}`;
	const practiceExpandedHref = `/chat/new?mode=practice&seed=${encodeURIComponent(selectionConnections.expandedIds.join(","))}${ideaTopicQuery}`;
	const teachSelectedHref = `/chat/new?seed=${encodeURIComponent(selectionConnections.selectedIds.join(","))}${ideaTopicQuery}`;

	return (
		<>
			<div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center px-3 pb-4">
				<div
					data-testid="chain-selection-bar"
					className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] py-2 pl-4 pr-2 text-[var(--chalk)] shadow-lg sm:rounded-full"
				>
					<span data-testid="chain-selected-summary" className="text-xs font-medium">
						{selectMode ? (
							<span className="inline-flex items-center gap-1.5">
								<span>{selectionCount} {selectionCount === 1 ? "idea" : "ideas"}</span>
								<ArrowRightIcon aria-hidden="true" className="size-3 text-[var(--dust)]" />
								<span className="sr-only"> in </span>
								<span>{derivedChainCount} {derivedChainCount === 1 ? "chain" : "chains"}</span>
							</span>
						) : ideaSelectActive ? (
							<>
								{selectionConnections.selectedIds.length}{" "}
								{selectionConnections.selectedIds.length === 1 ? "idea" : "ideas"}
								{selectionConnections.relatedIds.length > 0 && (
									<span className="ml-1.5 font-normal text-[var(--dust)]">
										· +{selectionConnections.relatedIds.length} related
									</span>
								)}
							</>
						) : (
							<>
								{selectedSourceCount} {selectedSourceCount === 1 ? "source" : "sources"}
								{fullySelectedFolderCount > 0 && ` · ${fullySelectedFolderCount} ${fullySelectedFolderCount === 1 ? "notebook" : "notebooks"}`}
							</>
						)}
					</span>
					<button
						type="button"
						data-testid="chain-clear"
						onClick={onClear}
						className="cursor-pointer rounded-full px-2.5 py-1 text-xs text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					>
						Clear
					</button>
					{selectMode ? (
						<button
							type="button"
							data-testid="chain-practice-done"
							onClick={onSelect}
							aria-label={`Done picking — ${selectionCount} ${selectionCount === 1 ? "proposition" : "propositions"} selected`}
							className="flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 py-1.5 text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
						>
							Done
						</button>
					) : ideaSelectActive ? (
						<>
							<Link
								href={teachSelectedHref}
								data-testid="chain-idea-teach"
								onClick={onClose}
								className="inline-flex items-center rounded-full border border-[var(--line)] bg-[var(--board)] px-3 py-1.5 font-ui text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
							>
								{selectionConnections.selectedIds.length === 1
									? VOICE.knowledge.teachMore
									: VOICE.knowledge.teachThese}
							</Link>
							{selectionConnections.relatedIds.length > 0 ? (
								<div className="inline-flex items-stretch overflow-hidden rounded-full bg-[var(--ink)] text-[var(--on-ink)]">
									<Link
										href={practiceSelectedHref}
										data-testid="chain-idea-practice"
										onClick={onClose}
										className="inline-flex items-center px-3 py-1.5 font-ui text-xs font-medium transition-opacity hover:opacity-90"
									>
										{selectionConnections.selectedIds.length === 1
											? VOICE.knowledge.practiceThis
											: VOICE.knowledge.practiceThese}
									</Link>
									<span aria-hidden="true" className="my-1.5 w-px shrink-0 bg-[var(--on-ink)]/25" />
									<button
										ref={practiceMenuAnchorRef}
										type="button"
										data-testid="chain-idea-practice-menu-trigger"
										aria-label={VOICE.knowledge.practiceOptionsAria}
										aria-expanded={practiceMenuOpen}
										aria-haspopup="menu"
										onClick={() => setPracticeMenuOpen((v) => !v)}
										className="inline-flex shrink-0 cursor-pointer items-center justify-center px-2 transition-opacity hover:opacity-85"
									>
										<ChevronDownIcon aria-hidden="true" className="size-3.5" />
									</button>
								</div>
							) : (
								<Link
									href={practiceSelectedHref}
									data-testid="chain-idea-practice"
									onClick={onClose}
									className="inline-flex items-center rounded-full bg-[var(--ink)] px-3 py-1.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
								>
									{selectionConnections.selectedIds.length === 1
										? VOICE.knowledge.practiceThis
										: VOICE.knowledge.practiceThese}
								</Link>
							)}
						</>
					) : (
						<>
							<span data-testid="chain-danger-divider" aria-hidden="true" className="h-4 w-px bg-[var(--line)]" />
							<button
								type="button"
								data-testid="chain-delete"
								onClick={onDelete}
								aria-label="Delete selected sources and notebooks"
								className="flex cursor-pointer items-center gap-1.5 rounded-full border border-[color-mix(in_oklab,var(--miss)_50%,transparent)] bg-[color-mix(in_oklab,var(--miss)_12%,transparent)] px-3 py-1.5 text-xs font-medium text-[var(--miss)] transition-colors hover:bg-[color-mix(in_oklab,var(--miss)_20%,transparent)]"
							>
								<Trash2Icon aria-hidden="true" className="size-3.5" />
								Delete
							</button>
						</>
					)}
				</div>
			</div>

			{ideaSelectActive && practiceMenuOpen && selectionConnections.relatedIds.length > 0 && (
				<MenuShell
					anchorRef={practiceMenuAnchorRef}
					onClose={() => {
						setPracticeMenuOpen(false);
						return "closed";
					}}
					testid="chain-idea-practice-menu"
					preferredSide="up"
					menuClass="flex w-56 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs shadow-xl"
				>
					<Link
						data-testid="chain-idea-practice-just"
						href={practiceSelectedHref}
						onClick={() => {
							setPracticeMenuOpen(false);
							onClose();
						}}
						className="flex items-center rounded-lg px-2.5 py-1.5 text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)]"
					>
						{VOICE.knowledge.practiceJustSelected(selectionConnections.selectedIds.length)}
					</Link>
					<Link
						data-testid="chain-idea-practice-related"
						href={practiceExpandedHref}
						onClick={() => {
							setPracticeMenuOpen(false);
							onClose();
						}}
						className="flex items-center rounded-lg px-2.5 py-1.5 text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)]"
					>
						{VOICE.knowledge.practiceWithRelated(
							selectionConnections.selectedIds.length,
							selectionConnections.relatedIds.length,
						)}
					</Link>
				</MenuShell>
			)}
		</>
	);
}
