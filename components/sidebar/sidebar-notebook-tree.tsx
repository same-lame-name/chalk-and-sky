"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	BookOpenIcon,
	ChevronRightIcon,
	FolderIcon,
	FolderOpenIcon,
	MoreHorizontalIcon,
	TargetIcon,
	XIcon,
} from "lucide-react";
import { CurriculaPathIcon } from "@/components/room-rail";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import {
	buildSidebarVirtualLayout,
	computeScrollTopForRow,
	computeVisibleWindow,
	SIDEBAR_DEFAULT_VIEWPORT_PX,
	SIDEBAR_VIRTUALIZE_THRESHOLD,
} from "@/components/sidebar-virtual";
import { useActivity } from "@/components/activity-dock";
import { NotebookInlineInput } from "@/components/notebook-picker";
import { VOICE } from "@/components/teacher-voice";
import { RenameRow, SessionRow, recencyGroup } from "@/components/sidebar/sidebar-session-row";
import { useSidebarSessionDrop } from "@/components/sidebar/use-sidebar-dnd";
import { cn } from "@/lib/utils";
import {
	buildNotebookTree,
	curriculumSectionKey,
	looseSectionKey,
	type ChatListItem,
	type CurriculumSessionGroup,
	type NotebookGroup,
	type SourceEntry,
	type SourceFolder,
	type SourceOrganization,
} from "@/src/core";

const EMPTY_ORGANIZATION: SourceOrganization = { version: 1, folders: [], placements: {} };

/** Collect all collapsible group keys (recursive notebooks, curriculum groups, and non-empty loose section). */
export function collectCollapsibleGroupKeys(
	model: ReturnType<typeof buildNotebookTree>,
	looseKey: string,
): string[] {
	const keys: string[] = [];
	const visit = (group: NotebookGroup) => {
		keys.push(group.folder.id);
		for (const child of group.children) visit(child);
	};
	for (const group of model.notebooks) visit(group);
	for (const group of model.curriculumGroups) {
		keys.push(curriculumSectionKey(group.curriculumId));
	}
	if (model.loose.length > 0) {
		keys.push(looseKey);
	}
	return keys;
}

/** Flatten visible (expanded) Notebook, Curriculum, and Loose sessions in visual order so keyboard ↑/↓ skips collapsed groups. */
export function collectVisibleNotebookChats(
	model: ReturnType<typeof buildNotebookTree>,
	collapsed: ReadonlySet<string>,
	searching: boolean,
	looseKey?: string,
): ChatListItem[] {
	const out: ChatListItem[] = [];
	const visit = (group: NotebookGroup) => {
		const isOpen = searching || !collapsed.has(group.folder.id);
		if (!isOpen) return;
		for (const s of group.sessions) out.push(s);
		for (const child of group.children) visit(child);
	};
	for (const group of model.notebooks) visit(group);
	for (const group of model.curriculumGroups) {
		const isOpen = searching || !collapsed.has(curriculumSectionKey(group.curriculumId));
		if (!isOpen) continue;
		for (const s of group.sessions) out.push(s);
	}
	const looseOpen = searching || !looseKey || !collapsed.has(looseKey);
	if (looseOpen) {
		for (const s of model.loose) out.push(s);
	}
	return out;
}

/**
 * Windowed session list renderer: stays a zero-overhead plain list up to
 * `SIDEBAR_VIRTUALIZE_THRESHOLD` (60 rows), and engages O(viewport) windowing
 * past that so an open drawer with 800+ lessons mounts ~30 rows instead of
 * thousands of DOM nodes.
 */
function WindowedSessionList({
	list,
	includeRecencyGroups,
	now,
	scrollElRef,
	scrollTop,
	viewportHeight,
	focusChatId,
	renderItem,
}: {
	list: readonly ChatListItem[];
	includeRecencyGroups: boolean;
	now: Date;
	scrollElRef: React.RefObject<HTMLDivElement | null>;
	scrollTop: number;
	viewportHeight: number;
	focusChatId: string | null;
	renderItem: (chat: ChatListItem) => React.ReactNode;
}) {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const [containerOffsetTop, setContainerOffsetTop] = useState(0);
	const shouldVirtualize = list.length > SIDEBAR_VIRTUALIZE_THRESHOLD;

	const layout = useMemo(() => {
		if (!shouldVirtualize) return null;
		return buildSidebarVirtualLayout(list, {
			includeRecencyGroups,
			recencyGroupOf: (iso) => recencyGroup(iso, now),
		});
	}, [shouldVirtualize, list, includeRecencyGroups, now]);

	// Measure this section's vertical offset inside the shared sidebar scroller
	// (important when Loose lessons sits below expanded Notebooks).
	useEffect(() => {
		if (!shouldVirtualize) return;
		const scroller = scrollElRef.current;
		const container = containerRef.current;
		if (!scroller || !container) return;
		const measure = () => {
			const next = Math.max(
				0,
				Math.round(container.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop),
			);
			setContainerOffsetTop((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(scroller);
		return () => ro.disconnect();
	}, [shouldVirtualize, scrollElRef, list.length, scrollTop]);

	// Bring keyboard-selected or actively-renamed rows into view when virtualized.
	useEffect(() => {
		if (!shouldVirtualize || !layout || !focusChatId) return;
		const rowIndex = layout.chatRowIndex.get(focusChatId);
		if (rowIndex === undefined) return;
		const scroller = scrollElRef.current;
		if (!scroller || scroller.clientHeight <= 0) return;
		const container = containerRef.current;
		const offsetTop = container
			? Math.max(0, Math.round(container.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop))
			: containerOffsetTop;
		const nextTop = computeScrollTopForRow({
			rowIndex,
			rows: layout.rows,
			offsets: layout.offsets,
			scrollTop: scroller.scrollTop,
			viewportHeight: scroller.clientHeight,
			containerOffsetTop: offsetTop,
		});
		if (nextTop !== null) {
			scroller.scrollTop = nextTop;
		}
	}, [shouldVirtualize, layout, focusChatId, scrollElRef, containerOffsetTop]);

	if (!shouldVirtualize || !layout) {
		return (
			<>
				{list.map((c, i) => {
					const g = includeRecencyGroups ? recencyGroup(c.updatedAt, now) : null;
					const head = g && g !== (i > 0 ? recencyGroup(list[i - 1]!.updatedAt, now) : null);
					return (
						<Fragment key={c.id}>
							{head && (
								<div className="px-3 pb-1 pt-2.5 font-ui text-xs text-[var(--dust-faint)]" data-testid="lessons-group">
									{g}
								</div>
							)}
							{renderItem(c)}
						</Fragment>
					);
				})}
			</>
		);
	}

	const win = computeVisibleWindow({
		rows: layout.rows,
		offsets: layout.offsets,
		totalHeight: layout.totalHeight,
		scrollTop,
		viewportHeight,
		containerOffsetTop,
	});

	return (
		<div ref={containerRef} data-testid="virtualized-session-list">
			{win.topSpacerPx > 0 && <div aria-hidden="true" style={{ height: win.topSpacerPx }} />}
			{layout.rows.slice(win.startIndex, win.endIndex).map((row) =>
				row.kind === "group" ? (
					<div
						key={row.key}
						className="px-3 pb-1 pt-2.5 font-ui text-xs text-[var(--dust-faint)]"
						data-testid="lessons-group"
					>
						{row.label}
					</div>
				) : (
					<Fragment key={row.key}>{renderItem(row.chat)}</Fragment>
				),
			)}
			{win.bottomSpacerPx > 0 && <div aria-hidden="true" style={{ height: win.bottomSpacerPx }} />}
		</div>
	);
}

/** Shared grouped Lessons/Notebooks list. Falls back to recency groups when no notebooks are visible in this room. */
const EMPTY_SET: ReadonlySet<string> = new Set();

export const LessonsList = memo(function LessonsList({
	shown,
	query = "",
	activeId,
	kbdIndex = null,
	renamingId = null,
	now,
	listRef,
	onOpen,
	onContextMenu,
	onCommitRename,
	onCancelRename,
	organization,
	allSources,
	kindLabel = "lessons",
	collapsedNotebooks,
	onToggleNotebook,
	onMoveChat,
	creatingNotebook = false,
	creatingParentId = null,
	renamingNotebookId = null,
	onCreateNotebookSubmit,
	onCreateNotebookCancel,
	onOpenNotebookMenu,
	onRenameNotebookSubmit,
	onRenameNotebookCancel,
	notebookError,
	onDismissNotebookError,
}: {
	shown: ChatListItem[] | null;
	query?: string;
	activeId?: string | null;
	kbdIndex?: number | null;
	renamingId?: string | null;
	now?: Date;
	listRef?: React.RefObject<HTMLDivElement | null>;
	onOpen: (chat: ChatListItem) => void;
	onContextMenu?: (e: React.MouseEvent<HTMLElement>, chat: ChatListItem) => void;
	onCommitRename?: (id: string, next: string) => void;
	onCancelRename?: () => void;
	organization?: SourceOrganization;
	allSources?: readonly SourceEntry[];
	kindLabel?: "lessons" | "sittings";
	collapsedNotebooks?: ReadonlySet<string>;
	onToggleNotebook?: (folderId: string) => void;
	onMoveChat?: (chatId: string, folderId: string | null) => void;
	creatingNotebook?: boolean;
	creatingParentId?: string | null;
	renamingNotebookId?: string | null;
	onCreateNotebookSubmit?: (name: string, parentId: string | null) => void;
	onCreateNotebookCancel?: () => void;
	onOpenNotebookMenu?: (e: React.MouseEvent<HTMLElement>, folder: SourceFolder, count: number) => void;
	onRenameNotebookSubmit?: (folderId: string, name: string) => void;
	onRenameNotebookCancel?: () => void;
	notebookError?: string | null;
	onDismissNotebookError?: () => void;
}) {
	const groupNow = useMemo(() => now ?? new Date(), [now]);
	const { dropTarget, dropHandlers } = useSidebarSessionDrop(onMoveChat);
	const searching = query.trim().length > 0;
	const collapsed = collapsedNotebooks ?? EMPTY_SET;
	const looseKey = looseSectionKey(kindLabel);
	const emptyCopy = kindLabel === "sittings" ? VOICE.lessons.practiceEmpty : VOICE.lessons.empty;
	const noMatchCopy = kindLabel === "sittings" ? VOICE.lessons.practiceNoMatch : VOICE.lessons.noMatch;

	const internalScrollRef = useRef<HTMLDivElement | null>(null);
	const setScrollRef = useCallback(
		(el: HTMLDivElement | null) => {
			internalScrollRef.current = el;
			if (listRef) listRef.current = el;
		},
		[listRef],
	);
	const needsScrollTracking = (shown?.length ?? 0) > SIDEBAR_VIRTUALIZE_THRESHOLD;
	const [scrollMetrics, setScrollMetrics] = useState<{ scrollTop: number; viewportHeight: number }>({
		scrollTop: 0,
		viewportHeight: SIDEBAR_DEFAULT_VIEWPORT_PX,
	});
	useEffect(() => {
		if (!needsScrollTracking) return;
		const el = internalScrollRef.current;
		if (!el) return;
		let rafId = 0;
		const sync = () => {
			rafId = 0;
			const nextTop = el.scrollTop;
			const nextHeight = el.clientHeight > 0 ? el.clientHeight : SIDEBAR_DEFAULT_VIEWPORT_PX;
			setScrollMetrics((prev) =>
				Math.abs(prev.scrollTop - nextTop) < 1 && Math.abs(prev.viewportHeight - nextHeight) < 1
					? prev
					: { scrollTop: nextTop, viewportHeight: nextHeight },
			);
		};
		const onScroll = () => {
			if (rafId === 0) rafId = requestAnimationFrame(sync);
		};
		sync();
		el.addEventListener("scroll", onScroll, { passive: true });
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
		ro?.observe(el);
		return () => {
			el.removeEventListener("scroll", onScroll);
			ro?.disconnect();
			if (rafId !== 0) cancelAnimationFrame(rafId);
		};
	}, [needsScrollTracking]);

	const notebookModel = useMemo(() => {
		if (shown === null) return null;
		const effectiveOrg = organization ?? (shown.some((c) => Boolean(c.curriculumId)) ? EMPTY_ORGANIZATION : null);
		if (!effectiveOrg) return null;
		return buildNotebookTree(shown, effectiveOrg, query, organization ? allSources : undefined);
	}, [organization, shown, query, allSources]);

	const useNotebookLayout = Boolean(notebookModel && notebookModel.hasVisibleNotebooks);

	const visibleKbdIds = useMemo(() => {
		if (!shown) return [];
		if (notebookModel && useNotebookLayout) {
			return collectVisibleNotebookChats(notebookModel, collapsed, searching, looseKey);
		}
		return shown;
	}, [shown, notebookModel, useNotebookLayout, collapsed, searching, looseKey]);

	const kbdSelectedChatId =
		kbdIndex !== null && kbdIndex >= 0 && kbdIndex < visibleKbdIds.length
			? visibleKbdIds[kbdIndex]!.id
			: null;

	const { feed: activityFeed } = useActivity();
	const namingChatIds = useMemo(
		() => new Set((activityFeed.autoTitles ?? []).map((run) => run.chatId)),
		[activityFeed.autoTitles],
	);

	const renderSessionItem = (c: ChatListItem) =>
		renamingId === c.id && onCommitRename && onCancelRename ? (
			<RenameRow
				key={c.id}
				chat={c}
				onCommit={(next) => onCommitRename(c.id, next)}
				onCancel={onCancelRename}
			/>
		) : (
			<SessionRow
				key={c.id}
				chat={c}
				active={activeId === c.id}
				kbdSelected={kbdSelectedChatId === c.id}
				naming={namingChatIds.has(c.id)}
				now={now}
				draggable={Boolean(onMoveChat)}
				onOpen={() => onOpen(c)}
				onContextMenu={onContextMenu ? (e) => onContextMenu(e, c) : undefined}
			/>
		);

	const renderRecencyRows = (list: readonly ChatListItem[]) => (
		<WindowedSessionList
			list={list}
			includeRecencyGroups={!searching}
			now={groupNow}
			scrollElRef={internalScrollRef}
			scrollTop={scrollMetrics.scrollTop}
			viewportHeight={scrollMetrics.viewportHeight}
			focusChatId={kbdSelectedChatId ?? renamingId}
			renderItem={renderSessionItem}
		/>
	);

	const renderNotebookGroup = (group: NotebookGroup): React.ReactNode => {
		const isOpen = searching || !collapsed.has(group.folder.id);
		const isRenaming = renamingNotebookId === group.folder.id;
		const isDropActive = dropTarget === group.folder.id;
		return (
			<div
				key={group.folder.id}
				data-testid={`notebook-group-${group.folder.id}`}
				className="mb-1"
				{...dropHandlers(group.folder.id)}
			>
				{isRenaming && onRenameNotebookSubmit && onRenameNotebookCancel ? (
					<div style={{ paddingLeft: `${group.depth * 14}px` }}>
						<NotebookInlineInput
							initialValue={group.folder.name}
							ariaLabel={VOICE.notebooks.rename}
							testId="notebook-rename-input"
							onSubmit={(name) => onRenameNotebookSubmit(group.folder.id, name)}
							onCancel={onRenameNotebookCancel}
						/>
					</div>
				) : (
					<div
						style={{ paddingLeft: `${6 + group.depth * 14}px` }}
						className={cn(
							"group flex items-center gap-1 rounded-lg py-1.5 pr-1.5 transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]",
							isDropActive && "bg-[var(--ink-wash)] ring-1 ring-[var(--ink)]/50",
						)}
					>
						<button
							type="button"
							data-testid={`notebook-toggle-${group.folder.id}`}
							aria-expanded={isOpen}
							onClick={() => onToggleNotebook?.(group.folder.id)}
							className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
						>
							<ChevronRightIcon
								aria-hidden="true"
								className={cn(
									"size-3.5 shrink-0 text-[var(--dust-faint)]",
									DISCLOSURE_CHEVRON_CLASS,
									isOpen && "rotate-90",
								)}
							/>
							{isOpen ? (
								<FolderOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />
							) : (
								<FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
							)}
							<span className="min-w-0 flex-1 truncate font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)]">
								<ClassroomText variant="inline">{group.folder.name}</ClassroomText>
							</span>
							<span
								data-testid="sidebar-group-count"
								className="lh-data min-w-[1.5rem] shrink-0 px-1 text-right font-ui text-xs tabular-nums text-[var(--dust-faint)]"
							>
								{group.totalCount}
							</span>
						</button>
						{onOpenNotebookMenu ? (
							<button
								type="button"
								data-testid={`notebook-menu-button-${group.folder.id}`}
								aria-label={`Notebook actions for ${group.folder.name}`}
								onClick={(e) => {
									e.stopPropagation();
									onOpenNotebookMenu(e, group.folder, group.totalCount);
								}}
								className="flex size-6 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] opacity-0 [@media(hover:none)]:opacity-100 transition-[opacity,background-color,color] hover:bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] hover:text-[var(--chalk)] group-hover:opacity-100 focus-visible:opacity-100"
							>
								<MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
							</button>
						) : (
							<span aria-hidden="true" className="size-6 shrink-0" />
						)}
					</div>
				)}

				<DisclosureMotion open={isOpen} unmountWhenClosed>
					<div
						className="mt-0.5 space-y-0.5 border-l border-[var(--line)]/60 pl-2"
						style={{ marginLeft: `${13 + group.depth * 14}px` }}
					>
						{creatingNotebook && creatingParentId === group.folder.id && onCreateNotebookSubmit && onCreateNotebookCancel && (
							<NotebookInlineInput
								ariaLabel={VOICE.notebooks.newAction}
								testId="notebook-create-input"
								onSubmit={(name) => onCreateNotebookSubmit(name, group.folder.id)}
								onCancel={onCreateNotebookCancel}
							/>
						)}
						<WindowedSessionList
							list={group.sessions}
							includeRecencyGroups={false}
							now={groupNow}
							scrollElRef={internalScrollRef}
							scrollTop={scrollMetrics.scrollTop}
							viewportHeight={scrollMetrics.viewportHeight}
							focusChatId={kbdSelectedChatId ?? renamingId}
							renderItem={renderSessionItem}
						/>
						{group.children.map(renderNotebookGroup)}
						{group.sessions.length === 0 && group.children.length === 0 && (
							<div className="px-3 py-1.5 font-ui text-xs italic text-[var(--dust-faint)]">
								{VOICE.notebooks.emptyNotebook}
							</div>
						)}
					</div>
				</DisclosureMotion>
			</div>
		);
	};

	const renderCurriculumGroup = (group: CurriculumSessionGroup): React.ReactNode => {
		const sectionKey = curriculumSectionKey(group.curriculumId);
		const isOpen = searching || !collapsed.has(sectionKey);
		return (
			<div
				key={sectionKey}
				data-testid={`curriculum-group-${group.curriculumId}`}
				className="mb-1"
			>
				<div
					style={{ paddingLeft: "6px" }}
					className="group flex items-center gap-1 rounded-lg py-1.5 pr-1.5 transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
				>
					<button
						type="button"
						data-testid={`curriculum-group-toggle-${group.curriculumId}`}
						aria-expanded={isOpen}
						onClick={() => onToggleNotebook?.(sectionKey)}
						className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
					>
						<ChevronRightIcon
							aria-hidden="true"
							className={cn(
								"size-3.5 shrink-0 text-[var(--dust-faint)]",
								DISCLOSURE_CHEVRON_CLASS,
								isOpen && "rotate-90",
							)}
						/>
						<CurriculaPathIcon
							className={cn("size-3.5 shrink-0", isOpen ? "text-[var(--ink)]" : "text-[var(--dust)]")}
						/>
						<span className="min-w-0 flex-1 truncate font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)]">
							<ClassroomText variant="inline">{group.title}</ClassroomText>
						</span>
						<span
							data-testid="sidebar-group-count"
							className="lh-data min-w-[1.5rem] shrink-0 px-1 text-right font-ui text-xs tabular-nums text-[var(--dust-faint)]"
						>
							{group.sessions.length}
						</span>
					</button>
					<span aria-hidden="true" className="size-6 shrink-0" />
				</div>
				<DisclosureMotion open={isOpen} unmountWhenClosed>
					<div
						className="mt-0.5 space-y-0.5 border-l border-[var(--line)]/60 pl-2"
						style={{ marginLeft: "13px" }}
					>
						<WindowedSessionList
							list={group.sessions}
							includeRecencyGroups={false}
							now={groupNow}
							scrollElRef={internalScrollRef}
							scrollTop={scrollMetrics.scrollTop}
							viewportHeight={scrollMetrics.viewportHeight}
							focusChatId={kbdSelectedChatId ?? renamingId}
							renderItem={renderSessionItem}
						/>
					</div>
				</DisclosureMotion>
			</div>
		);
	};

	const hasAnyContent =
		shown !== null &&
		(shown.length > 0 || useNotebookLayout || creatingNotebook);

	const looseOpen = searching || !collapsed.has(looseKey);
	const looseTitle =
		kindLabel === "sittings" ? VOICE.notebooks.loosePractice : VOICE.notebooks.looseLessons;

	return (
		<div ref={setScrollRef} className="flex-1 overflow-y-auto p-2">
			{notebookError && (
				<div
					role="alert"
					className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[color-mix(in_oklab,var(--miss)_40%,transparent)] bg-[color-mix(in_oklab,var(--miss)_10%,transparent)] px-2.5 py-1.5 font-ui text-xs text-[var(--miss)]"
				>
					<span className="min-w-0 flex-1">{notebookError}</span>
					{onDismissNotebookError && (
						<button type="button" aria-label="Dismiss error" onClick={onDismissNotebookError} className="shrink-0 cursor-pointer">
							<XIcon className="size-3.5" />
						</button>
					)}
				</div>
			)}

			{creatingNotebook && creatingParentId === null && onCreateNotebookSubmit && onCreateNotebookCancel && (
				<NotebookInlineInput
					ariaLabel={VOICE.notebooks.newAction}
					testId="notebook-create-input"
					onSubmit={(name) => onCreateNotebookSubmit(name, null)}
					onCancel={onCreateNotebookCancel}
				/>
			)}

			{shown === null ? (
				<div role="status" className="flex items-center gap-2 px-2 py-4 text-xs text-[var(--dust)]">
					<BrailleSpinner decorative className="text-[var(--ink)]" />
					<span>{VOICE.lessons.loading}</span>
				</div>
			) : !hasAnyContent ? (
				<div className="px-2 py-4 text-xs text-[var(--dust)]">
					{searching ? noMatchCopy : emptyCopy}
				</div>
			) : (
				<>
					{notebookModel && useNotebookLayout ? (
						notebookModel.notebooks.length === 0 &&
						notebookModel.curriculumGroups.length === 0 &&
						notebookModel.loose.length === 0 ? (
							<div className="px-2 py-4 text-xs text-[var(--dust)]">{noMatchCopy}</div>
						) : (
							<>
								{notebookModel.notebooks.map(renderNotebookGroup)}
								{notebookModel.curriculumGroups.map(renderCurriculumGroup)}
								{(notebookModel.loose.length > 0 || dropTarget !== undefined) && (
									<div
										data-testid="loose-sessions-section"
										className={cn(
											"mt-2 rounded-lg transition-colors",
											dropTarget === null && "bg-[var(--ink-wash)] ring-1 ring-[var(--ink)]/45",
										)}
										{...dropHandlers(null)}
									>
										<div
											style={{ paddingLeft: "6px" }}
											className="group flex items-center gap-1 rounded-lg py-1.5 pr-1.5 transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
										>
											<button
												type="button"
												data-testid="loose-sessions-toggle"
												aria-expanded={looseOpen}
												onClick={() => onToggleNotebook?.(looseKey)}
												className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
											>
												<ChevronRightIcon
													aria-hidden="true"
													className={cn(
														"size-3.5 shrink-0 text-[var(--dust-faint)]",
														DISCLOSURE_CHEVRON_CLASS,
														looseOpen && "rotate-90",
													)}
												/>
												{kindLabel === "sittings" ? (
													<TargetIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
												) : (
													<BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
												)}
												<span className="min-w-0 flex-1 truncate font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--dust)]">
													{looseTitle}
												</span>
												<span
													data-testid="sidebar-group-count"
													className="lh-data min-w-[1.5rem] shrink-0 px-1 text-right font-ui text-xs tabular-nums text-[var(--dust-faint)]"
												>
													{notebookModel.loose.length}
												</span>
											</button>
											<span aria-hidden="true" className="size-6 shrink-0" />
										</div>
										<DisclosureMotion open={looseOpen} unmountWhenClosed>
											<div
												className="mt-0.5 space-y-0.5 border-l border-[var(--line)]/60 pl-2"
												style={{ marginLeft: "13px" }}
											>
												{renderRecencyRows(notebookModel.loose)}
											</div>
										</DisclosureMotion>
									</div>
								)}
							</>
						)
					) : (
						renderRecencyRows(notebookModel ? notebookModel.loose : shown)
					)}
				</>
			)}
		</div>
	);
});
