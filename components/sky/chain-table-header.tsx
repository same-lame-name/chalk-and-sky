"use client";

import type { RefObject } from "react";
import { ChevronDownIcon, ChevronUpIcon, FolderPlusIcon, SearchIcon, XIcon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { VOICE } from "@/components/teacher-voice";
import { TreeHeader, treeColumnLayout } from "@/components/tree-presentation";
import { StableLabel } from "@/components/ui/stable-label";

export type ChainSortCol = "name" | "props" | "created";
export interface ChainSort {
	/** 1 = ascending (A->Z, oldest-first, smallest-first), -1 = descending. */
	col: ChainSortCol;
	dir: 1 | -1;
}

export interface ChainTableHeaderProps {
	pickerChrome: boolean;
	nodeCount: number;
	chainCount: number;
	isLedgerEmpty: boolean;
	sourceFilter: "all" | "lesson" | "notes";
	onSourceFilter?: (next: "all" | "lesson" | "notes") => void;
	canCreateFolder: boolean;
	onRequestCreateFolder: () => void;
	selectMode?: boolean;
	ideaSelectActive: boolean;
	onToggleIdeaSelect?: () => void;
	query: string;
	onQuery: (next: string) => void;
	searchRef: RefObject<HTMLInputElement | null>;
	onClose: () => void;
}

/** Shared TopBar for the All-Ideas / ChainTable surface. */
export function ChainTableHeader({
	pickerChrome,
	nodeCount,
	chainCount,
	isLedgerEmpty,
	sourceFilter,
	onSourceFilter,
	canCreateFolder,
	onRequestCreateFolder,
	selectMode,
	ideaSelectActive,
	onToggleIdeaSelect,
	query,
	onQuery,
	searchRef,
	onClose,
}: ChainTableHeaderProps) {
	return (
		<TopBar sidebarToggle={!pickerChrome}>
			<span className="hidden min-w-0 flex-1 truncate font-ui text-xs text-[var(--dust)] sm:inline">
				{nodeCount} {nodeCount === 1 ? "idea" : "ideas"}
				{chainCount > 0 && ` · ${chainCount} ${chainCount === 1 ? "connection" : "connections"}`}
			</span>
			{onSourceFilter && !isLedgerEmpty && (
				<div className="lh-no-drag hidden items-center rounded-full bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] p-0.5 font-ui text-xs sm:flex">
					{([
						["all", VOICE.knowledge.filterAll],
						["lesson", VOICE.knowledge.filterLessons],
						["notes", VOICE.knowledge.filterNotes],
					] as const).map(([key, label]) => {
						const active = sourceFilter === key;
						return (
							<button
								key={key}
								type="button"
								aria-pressed={active}
								onClick={() => onSourceFilter(key)}
								className={`cursor-pointer rounded-full px-2.5 py-1 transition-colors ${
									active
										? "bg-[var(--board)] font-medium text-[var(--ink)] ring-1 ring-[var(--line-strong)] shadow-xs"
										: "text-[var(--dust)] hover:text-[var(--chalk)]"
								}`}
							>
								{label}
							</button>
						);
					})}
				</div>
			)}
			{canCreateFolder && (
				<button
					type="button"
					aria-label={VOICE.knowledge.indexAddNotebookAria}
					data-testid="add-source-folder"
					onClick={onRequestCreateFolder}
					className="lh-no-drag cursor-pointer rounded-lg p-2 text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
				>
					<FolderPlusIcon className="size-4" />
				</button>
			)}
			{!selectMode && onToggleIdeaSelect && !isLedgerEmpty && (
				<button
					type="button"
					data-testid="chain-idea-select-toggle"
					aria-pressed={ideaSelectActive}
					aria-label={ideaSelectActive ? VOICE.knowledge.doneSelectingAria : VOICE.knowledge.selectIdeasAria}
					onClick={onToggleIdeaSelect}
					className={`lh-no-drag inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border px-2.5 font-ui text-xs font-medium transition-colors ${
						ideaSelectActive
							? "border-[var(--ink)]/50 bg-[var(--ink-wash)] text-[var(--ink)] hover:bg-[color-mix(in_oklab,var(--ink)_18%,transparent)]"
							: "border-[var(--line)] bg-[var(--board)] text-[var(--chalk-soft)] hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					}`}
				>
					<StableLabel
						active={ideaSelectActive ? "done" : "select"}
						labels={{
							select: VOICE.knowledge.selectAction,
							done: VOICE.knowledge.doneSelecting,
						}}
					/>
				</button>
			)}
			<div className="relative min-w-0 flex-1 sm:flex-initial sm:shrink-0">
				<SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-[var(--dust)]" />
				<input
					ref={searchRef}
					value={query}
					data-testid="chain-table-search"
					onChange={(e) => onQuery(e.target.value)}
					placeholder={VOICE.knowledge.indexSearchPlaceholder}
					aria-label={VOICE.knowledge.indexSearchAria}
					spellCheck={false}
					className={`lh-no-drag h-9 w-full sm:w-64 rounded-xl border border-[var(--line)] bg-[var(--board)] pl-8 ${query ? "pr-8" : "pr-3"} font-[family-name:var(--font-student)] text-sm text-[var(--ink)] caret-[var(--ink)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]`}
				/>
				{query && (
					<button
						type="button"
						aria-label="Clear search"
						onClick={() => onQuery("")}
						className="lh-no-drag absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					>
						<XIcon className="size-3" />
					</button>
				)}
			</div>
			<button
				type="button"
				data-testid="chain-table-close"
				onClick={onClose}
				aria-label={VOICE.knowledge.indexCloseAria}
				className="lh-no-drag flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--board-raised)] text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
			>
				<XIcon className="size-4" />
			</button>
		</TopBar>
	);
}

/** Sticky sortable column headers (Name / Ideas / Created). */
export function ChainTableColumns({
	sort,
	onSort,
}: {
	sort: ChainSort;
	onSort: (col: ChainSortCol) => void;
}) {
	const dirIcon = (col: ChainSortCol) =>
		sort.col !== col ? null : sort.dir === 1 ? <ChevronUpIcon className="size-3" /> : <ChevronDownIcon className="size-3" />;

	return (
		<TreeHeader sticky className="bg-[var(--board)] border-b border-[var(--line)]/50 text-xs text-[var(--dust-faint)]">
			<button
				type="button"
				data-testid="sort-name"
				onClick={() => onSort("name")}
				aria-sort={sort.col === "name" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
				{...treeColumnLayout({ grow: true, align: "left", className: "flex items-center gap-1 transition-colors hover:text-[var(--chalk)]" })}
			>
				Name {dirIcon("name")}
			</button>
			<button
				type="button"
				data-testid="sort-props"
				onClick={() => onSort("props")}
				aria-sort={sort.col === "props" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
				{...treeColumnLayout({ widthClassName: "w-14", align: "right", className: "flex items-center justify-end gap-1 transition-colors hover:text-[var(--chalk)]" })}
			>
				{VOICE.knowledge.indexIdeasColumn} {dirIcon("props")}
			</button>
			<button
				type="button"
				data-testid="sort-created"
				onClick={() => onSort("created")}
				aria-sort={sort.col === "created" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
				{...treeColumnLayout({ widthClassName: "w-20", align: "right", className: "flex items-center justify-end gap-1 transition-colors hover:text-[var(--chalk)]" })}
			>
				Created {dirIcon("created")}
			</button>
		</TreeHeader>
	);
}
