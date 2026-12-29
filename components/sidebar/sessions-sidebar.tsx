"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import { ChevronsDownUpIcon, ChevronsUpDownIcon, FolderPlusIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import {
	buildNotebookDeletionTarget,
	type NotebookDeletionTarget,
} from "@/components/delete-session-dialog";
import { SidebarPanel, PluginSidePanelMount } from "@/components/sidebar-panel";
import { usePluginSidePanels } from "@/components/sidebar-registry";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host.tsx";
import { flattenNotebookOptions } from "@/components/notebook-picker";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useInteractionLayers } from "@/components/interaction-layers";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useLightSwitch, useSidebar } from "@/components/sidebar/sidebar-context";
import { useCollapsedNotebooks } from "@/components/sidebar/use-sidebar-dnd";
import { useSidebarData } from "@/components/sidebar/use-sidebar-data";
import {
	LessonsList,
	collectCollapsibleGroupKeys,
	collectVisibleNotebookChats,
} from "@/components/sidebar/sidebar-notebook-tree";
import { CurriculaSidebarList } from "@/components/sidebar/curricula-sidebar-list";
import { SidebarDialogs } from "@/components/sidebar/sidebar-dialogs";
import { NarrowRoomNav } from "@/components/sidebar/room-rail-connected";
import { notifyNavigationPending } from "@/components/navigation-pending";
import {
	bindingForAction,
	buildNotebookTree,
	curriculumSectionKey,
	folderDeletionScope,
	formatBinding,
	fuzzyScore,
	kbdEventForAction,
	looseSectionKey,
	placementOf,
	SIDEBAR_PHYSICS,
	type ChatDeleteMode,
	type ChatListItem,
	type SourceDirectory,
	type SourceFolder,
} from "@/src/core";

/** Left slide-out Lessons / Practice / Plugin sidebar drawer. */
export function SessionsSidebar() {
	const interactions = useInteractionLayers();
	const { open, sheet, mode, mounted, close, toggle, toggleSheet } = useSidebar();
	// Preserve the last active sheet while the drawer glides shut so closing Practice
	// never swaps its header/list back to Lessons mid-close or triggers state resets.
	const lastActiveSheetRef = useRef<Exclude<typeof sheet, null>>("lessons");
	if (sheet !== null) lastActiveSheetRef.current = sheet;
	const displayedSheet = sheet ?? lastActiveSheetRef.current;

	const { open: openSettings } = useSettingsDialog();
	const { activeTheme, switchLights } = useLightSwitch();
	const leftPluginPanels = usePluginSidePanels("left");
	const activePluginPanel = displayedSheet.startsWith("plugin:")
		? leftPluginPanels.find((p) => p.id === displayedSheet) ?? null
		: null;
	const isPracticeSheet = displayedSheet === "practice";
	const isCurriculaSheet = displayedSheet === "curricula";
	const pathname = usePathname();
	const router = useRouter();
	const nav = useOptionalNavigationHistory();

	const {
		chats,
		setChats,
		directory,
		setDirectory,
		notebookError,
		setNotebookError,
		refresh,
		mutateOrganization,
		commitRename: commitRenameApi,
	} = useSidebarData({ open, pathname });
	const [listHydrated, setListHydrated] = useState(open);
	useEffect(() => {
		if (!listHydrated && (open || chats !== null)) {
			setListHydrated(true);
		}
	}, [listHydrated, open, chats]);
	const {
		collapsedNotebooks,
		hydrated: collapsedHydrated,
		toggleNotebookCollapsed,
		setAllCollapsed,
		pruneCollapsed,
	} = useCollapsedNotebooks();

	const [query, setQuery] = useState("");
	const [visibleCurriculumIds, setVisibleCurriculumIds] = useState<readonly string[]>([]);
	const [creatingNotebook, setCreatingNotebook] = useState(false);
	const [creatingParentId, setCreatingParentId] = useState<string | null>(null);
	const [pendingMoveChatId, setPendingMoveChatId] = useState<string | null>(null);
	const [renamingNotebookId, setRenamingNotebookId] = useState<string | null>(null);
	const [kbdIndex, setKbdIndex] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const [ctxChatId, setCtxChatId] = useState<string | null>(null);
	const [movePickerOpen, setMovePickerOpen] = useState(false);
	const ctxAnchorRef = useRef<HTMLElement | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<ChatListItem | null>(null);
	const [deletingNotebook, setDeletingNotebook] = useState<NotebookDeletionTarget | null>(null);

	const [nbMenu, setNbMenu] = useState<{ folder: SourceFolder; count: number } | null>(null);
	const nbAnchorRef = useRef<HTMLElement | null>(null);

	const newSession = useCallback(() => {
		if (mode === "overlay") close();
		const target = isCurriculaSheet
			? "/curricula/new"
			: isPracticeSheet
				? "/chat/new?mode=practice"
				: "/chat/new";
		notifyNavigationPending(target);
		router.push(target);
	}, [close, isCurriculaSheet, isPracticeSheet, mode, router]);

	const kindChats = useMemo(() => {
		if (!chats) return null;
		return isPracticeSheet
			? chats.filter((c) => (c.kind ?? "teach") === "practice")
			: chats.filter((c) => (c.kind ?? "teach") === "teach");
	}, [chats, isPracticeSheet]);

	const currentKindLabel: "lessons" | "sittings" = isPracticeSheet ? "sittings" : "lessons";
	const looseKey = looseSectionKey(currentKindLabel);
	const deferredQuery = useDeferredValue(query);

	const notebookTree = useMemo(() => {
		if (!kindChats) return null;
		const effectiveOrg = directory?.organization ?? (kindChats.some((c) => Boolean(c.curriculumId)) ? { version: 1 as const, folders: [], placements: {} } : null);
		if (!effectiveOrg) return null;
		return buildNotebookTree(kindChats, effectiveOrg, deferredQuery, directory?.sources);
	}, [kindChats, directory, deferredQuery]);

	const shown = useMemo(() => {
		const q = deferredQuery.trim();
		if (!kindChats) return null;
		if (directory || kindChats.some((c) => Boolean(c.curriculumId))) return kindChats; // Notebook/curriculum tree handles query filtering.
		if (!q) return kindChats;
		return kindChats
			.map((c) => ({ c, score: fuzzyScore(q, c.title) }))
			.filter((r): r is { c: (typeof kindChats)[number]; score: number } => r.score !== null)
			.sort((a, b) => b.score - a.score)
			.map((r) => r.c);
	}, [kindChats, directory, deferredQuery]);

	const navigableChats = useMemo(() => {
		if (isCurriculaSheet) return [];
		if (!shown) return [];
		if (notebookTree && notebookTree.hasVisibleNotebooks) {
			return collectVisibleNotebookChats(notebookTree, collapsedNotebooks, deferredQuery.trim().length > 0, looseKey);
		}
		return shown;
	}, [isCurriculaSheet, shown, notebookTree, collapsedNotebooks, deferredQuery, looseKey]);

	const collapsibleKeys = useMemo(() => {
		if (isCurriculaSheet || !notebookTree || !notebookTree.hasVisibleNotebooks) return [];
		return collectCollapsibleGroupKeys(notebookTree, looseKey);
	}, [isCurriculaSheet, notebookTree, looseKey]);

	const allGroupsCollapsed =
		collapsibleKeys.length > 0 && collapsibleKeys.every((key) => collapsedNotebooks.has(key));

	// Safe stale-ID pruning: compute the union across BOTH rooms (Lessons & Practice)
	// so switching rooms never drops the sibling room's collapsed state.
	useEffect(() => {
		if (!collapsedHydrated || chats === null || directory === null || deferredQuery.trim()) return;
		const validKeys = new Set<string>([looseSectionKey("lessons"), looseSectionKey("sittings")]);
		for (const folder of directory.organization.folders) {
			validKeys.add(folder.id);
		}
		for (const chat of chats) {
			if (chat.curriculumId) validKeys.add(curriculumSectionKey(chat.curriculumId));
		}
		pruneCollapsed(validKeys);
	}, [collapsedHydrated, chats, directory, deferredQuery, pruneCollapsed]);

	const openContext = useCallback((e: React.MouseEvent<HTMLElement>, chat: ChatListItem) => {
		e.preventDefault();
		setNbMenu(null);
		setMovePickerOpen(false);
		ctxAnchorRef.current = e.currentTarget;
		setCtxChatId(chat.id);
	}, []);

	const openNotebookMenu = useCallback((e: React.MouseEvent<HTMLElement>, folder: SourceFolder, count: number) => {
		e.preventDefault();
		setCtxChatId(null);
		nbAnchorRef.current = e.currentTarget;
		setNbMenu({ folder, count });
	}, []);

	const handleOpenSession = useCallback(() => {
		setKbdIndex(null);
		if (mode === "overlay") close();
	}, [mode, close]);

	useEffect(() => {
		if (ctxChatId === null && nbMenu === null) return;
		const onPointerDown = (e: PointerEvent) => {
			const selector = ctxChatId !== null ? '[data-testid="session-context-menu"]' : '[data-testid="notebook-context-menu"]';
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>(selector))) return;
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (ctxChatId !== null && ctxAnchorRef.current?.contains(target)) return;
			if (nbMenu !== null && nbAnchorRef.current?.contains(target)) return;
			setCtxChatId(null);
			setNbMenu(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [ctxChatId, nbMenu, interactions]);

	const commitRename = useCallback(
		async (id: string, next: string) => {
			setRenamingId(null);
			await commitRenameApi(id, next);
		},
		[commitRenameApi],
	);
	const handleCommitRename = useCallback((id: string, next: string) => {
		void commitRename(id, next);
	}, [commitRename]);
	const handleCancelRename = useCallback(() => setRenamingId(null), []);
	const handleCreateNotebookCancel = useCallback(() => {
		setCreatingNotebook(false);
		setCreatingParentId(null);
		setPendingMoveChatId(null);
	}, []);
	const handleRenameNotebookSubmit = useCallback(
		(folderId: string, name: string) => {
			setRenamingNotebookId(null);
			void mutateOrganization({ action: "rename-folder", id: folderId, name });
		},
		[mutateOrganization],
	);
	const handleRenameNotebookCancel = useCallback(() => setRenamingNotebookId(null), []);
	const handleDismissNotebookError = useCallback(() => setNotebookError(null), [setNotebookError]);

	const onDeleted = useCallback(
		(id: string, _mode: ChatDeleteMode, graphRevision: number) => {
			setDeleting(null);
			setChats((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
			nav?.tombstone(`/chat/${id}`);
			if (pathname === `/chat/${id}`) {
				notifyNavigationPending("/");
				router.replace("/");
			}
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
		},
		[nav, pathname, router, setChats],
	);

	const onNotebookDeleted = useCallback(
		(result: { deletedChatIds: string[]; graphRevision: number; directory?: SourceDirectory }) => {
			setDeletingNotebook(null);
			const removed = new Set(result.deletedChatIds);
			if (removed.size > 0) {
				for (const id of removed) nav?.tombstone(`/chat/${id}`);
				setChats((prev) => (prev ? prev.filter((c) => !removed.has(c.id)) : prev));
				if (pathname && pathname.startsWith("/chat/")) {
					const activeId = decodeURIComponent(pathname.slice("/chat/".length));
					if (removed.has(activeId)) {
						notifyNavigationPending("/");
						router.replace("/");
					}
				}
			}
			if (result.directory) setDirectory(result.directory);
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: result.graphRevision } }));
		},
		[nav, pathname, router, setChats, setDirectory],
	);

	const onNotebookStale = useCallback(
		(message: string) => {
			setDeletingNotebook(null);
			setNotebookError(message);
			void refresh();
		},
		[refresh, setNotebookError],
	);

	useEffect(() => {
		const onFocusSearch = () => {
			if (interactions.getActiveModal() || interactions.getTopLayer()?.kind === "popup") return;
			if (!open) toggle();
			requestAnimationFrame(() => {
				if (isInteractionScopeEligible(searchRef.current, interactions)) searchRef.current?.focus();
			});
		};
		window.addEventListener("lh:kbd-sessions-search", onFocusSearch);
		return () => window.removeEventListener("lh:kbd-sessions-search", onFocusSearch);
	}, [open, toggle, interactions]);

	useEffect(() => {
		if (kbdIndex === null) return;
		const target = navigableChats[kbdIndex];
		if (!target) return;
		const escaped =
			typeof CSS !== "undefined" && typeof CSS.escape === "function"
				? CSS.escape(target.id)
				: target.id.replace(/"/g, '\\"');
		listRef.current
			?.querySelector<HTMLElement>(`[data-session-id="${escaped}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [kbdIndex, navigableChats]);

	// Reset transient search/creation state only when switching between sheets,
	// never during a plain close glide (`sheet -> null`).
	useEffect(() => {
		setQuery("");
		setKbdIndex(null);
		setCreatingNotebook(false);
		setCreatingParentId(null);
		setPendingMoveChatId(null);
		setRenamingNotebookId(null);
		setNotebookError(null);
	}, [displayedSheet, setNotebookError]);

	// Focus search only after the open glide settles so focus never triggers
	// a frame-1 synchronous layout/scroll flush mid-slide.
	const prevOpenRef = useRef(false);
	useEffect(() => {
		const wasOpen = prevOpenRef.current;
		prevOpenRef.current = open;
		const hasItems =
			sheet === "curricula" ? visibleCurriculumIds.length > 0 : (shown?.length ?? 0) > 0;
		if (
			open &&
			!wasOpen &&
			(sheet === "lessons" || sheet === "practice" || sheet === "curricula") &&
			hasItems
		) {
			const timer = window.setTimeout(() => {
				searchRef.current?.focus({ preventScroll: true });
			}, 240);
			return () => window.clearTimeout(timer);
		}
	}, [open, sheet, shown?.length, visibleCurriculumIds.length]);

	// In narrow overlay mode, navigating closes the drawer; desktop inline keeps browsing fluid.
	const lastPathRef = useRef(pathname);
	useEffect(() => {
		if (lastPathRef.current !== pathname) {
			lastPathRef.current = pathname;
			if (open && mode === "overlay") close();
		}
	}, [pathname, open, mode, close]);

	const handleCreateNotebook = useCallback(
		async (name: string, parentId: string | null) => {
			const moveChatId = pendingMoveChatId;
			setCreatingNotebook(false);
			setCreatingParentId(null);
			setPendingMoveChatId(null);
			const res = await mutateOrganization({ action: "create-folder", name, parentId });
			if (res?.createdFolderId && moveChatId) {
				await mutateOrganization({ action: "move", kind: "source", id: moveChatId, parentId: res.createdFolderId });
			}
		},
		[mutateOrganization, pendingMoveChatId],
	);

	const handleMoveChat = useCallback(
		async (chatId: string, folderId: string | null) => {
			await mutateOrganization({ action: "move", kind: "source", id: chatId, parentId: folderId });
			if (folderId && collapsedNotebooks.has(folderId)) {
				toggleNotebookCollapsed(folderId);
			} else if (folderId === null && collapsedNotebooks.has(looseKey)) {
				toggleNotebookCollapsed(looseKey);
			}
		},
		[mutateOrganization, collapsedNotebooks, toggleNotebookCollapsed, looseKey],
	);

	const searchShortcutLabel = formatBinding(bindingForAction("sessions-search"));
	const folderOptions = useMemo(
		() => (directory ? flattenNotebookOptions(directory.organization.folders) : []),
		[directory],
	);
	const ctxChatCurrentFolderId =
		ctxChatId && directory ? placementOf(directory.organization, ctxChatId)?.folderId ?? null : null;
	const ctxChat = ctxChatId ? chats?.find((c) => c.id === ctxChatId) ?? null : null;
	const nbDeletionTarget = useMemo(() => {
		if (!nbMenu || !directory) return null;
		const scope = folderDeletionScope(directory, nbMenu.folder.id);
		return scope ? buildNotebookDeletionTarget(directory, nbMenu.folder.id, scope) : null;
	}, [nbMenu, directory]);

	const headerTitle = activePluginPanel
		? activePluginPanel.title
		: isCurriculaSheet
			? VOICE.curricula.title
			: isPracticeSheet
				? "Practice"
				: VOICE.lessons.title;

	const showCollapseAll =
		!activePluginPanel && !isCurriculaSheet && collapsibleKeys.length >= 2 && !deferredQuery.trim();
	const headerActions = !activePluginPanel && !isCurriculaSheet ? (
		<div className="flex items-center gap-1">
			{showCollapseAll && (
				<Hint
					label={allGroupsCollapsed ? VOICE.sidebar.expandAll : VOICE.sidebar.collapseAll}
					side="bottom"
				>
					<button
						type="button"
						data-testid="sidebar-collapse-all"
						aria-label={allGroupsCollapsed ? VOICE.sidebar.expandAll : VOICE.sidebar.collapseAll}
						onClick={(e) => {
							blurAfterPointerClick(e);
							setAllCollapsed(collapsibleKeys, !allGroupsCollapsed);
						}}
						className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
					>
						{allGroupsCollapsed ? (
							<ChevronsUpDownIcon aria-hidden="true" className="size-4" />
						) : (
							<ChevronsDownUpIcon aria-hidden="true" className="size-4" />
						)}
					</button>
				</Hint>
			)}
			<Hint label={VOICE.notebooks.newAction} side="bottom">
				<button
					type="button"
					data-testid="new-notebook-button"
					aria-label={VOICE.notebooks.newAction}
					onClick={(e) => {
						blurAfterPointerClick(e);
						setPendingMoveChatId(null);
						setCreatingParentId(null);
						setCreatingNotebook((v) => !v);
					}}
					className={cn(
						"inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors",
						creatingNotebook && creatingParentId === null
							? "bg-[var(--ink-wash)] text-[var(--ink)]"
							: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]",
					)}
				>
					<FolderPlusIcon aria-hidden="true" className="size-4" />
				</button>
			</Hint>
		</div>
	) : undefined;

	const subHeader = !activePluginPanel ? (
		<div className="space-y-2.5">
			<NarrowRoomNav
				pathname={pathname}
				sheet={sheet}
				activeThemeMode={activeTheme.mode}
				onClose={close}
				onNavigate={(href) => {
					if (href !== pathname) notifyNavigationPending(href);
					router.push(href);
				}}
				onToggleSheet={toggleSheet}
				onSwitchLights={() => void switchLights()}
				onOpenSettings={() => openSettings("appearance")}
				onSearch={() => window.dispatchEvent(new CustomEvent(kbdEventForAction("global-search")))}
			/>
			<button
				type="button"
				data-testid={isCurriculaSheet ? "new-curriculum" : isPracticeSheet ? "new-session-practice" : "new-session"}
				data-cta-tone="secondary"
				onClick={(e) => {
					blurAfterPointerClick(e);
					newSession();
				}}
				className="flex w-full cursor-pointer items-center justify-start gap-2 rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] px-3 py-2 font-ui text-sm font-semibold text-[var(--chalk)] transition-colors hover:border-[var(--ink)]/55 hover:bg-[color-mix(in_oklab,var(--ink)_6%,var(--board-raised))]"
			>
				<PlusIcon aria-hidden className="size-4 shrink-0 text-[var(--ink)]" />
				<span>
					{isCurriculaSheet
						? VOICE.curricula.startNew
						: isPracticeSheet
							? "Start a new sitting"
							: "Start a new lesson"}
				</span>
			</button>

			<div className="relative block">
				<Input
					ref={searchRef}
					data-testid="session-search"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setKbdIndex(null);
					}}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							if (!interactions.isElementEligible(e.currentTarget)) return;
							if (query) {
								interactions.claimEscape(e);
								e.stopPropagation();
								setQuery("");
								setKbdIndex(null);
							}
							return;
						}
						if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
						const n = isCurriculaSheet ? visibleCurriculumIds.length : navigableChats.length;
						if (n === 0) return;
						if (e.key === "ArrowDown" || e.key === "ArrowUp") {
							e.preventDefault();
							const dir = e.key === "ArrowDown" ? 1 : -1;
							setKbdIndex((i) =>
								i === null || i >= n ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n,
							);
							return;
						}
						if (e.key === "Enter") {
							const idx = kbdIndex !== null && kbdIndex < n ? kbdIndex : 0;
							if (isCurriculaSheet) {
								const currId = visibleCurriculumIds[idx];
								if (!currId) return;
								e.preventDefault();
								if (mode === "overlay") close();
								const currHref = `/curricula/${currId}`;
								notifyNavigationPending(currHref);
								router.push(currHref);
								setKbdIndex(null);
								e.currentTarget.blur();
								return;
							}
							const target = navigableChats[idx];
							if (!target) return;
							e.preventDefault();
							if (mode === "overlay") close();
							const chatHref = `/chat/${target.id}`;
							notifyNavigationPending(chatHref);
							router.push(chatHref);
							setKbdIndex(null);
							e.currentTarget.blur();
						}
					}}
					placeholder={
						isCurriculaSheet
							? "Search curricula…"
							: isPracticeSheet
								? "Search practice…"
								: "Search lessons…"
					}
					aria-label={
						isCurriculaSheet
							? "Search curricula"
							: isPracticeSheet
								? "Search practice sittings"
								: "Search lessons"
					}
					className={cn(
						"h-8 rounded-lg border-[var(--line)] bg-[var(--board)] dark:bg-[var(--board)] pl-9 text-xs text-[var(--chalk)] placeholder:text-[var(--dust)]",
						query ? "pr-8" : "pr-16",
					)}
				/>
				<SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--dust-faint)]" />
				{query ? (
					<button
						type="button"
						aria-label="Clear search"
						onClick={() => {
							setQuery("");
							setKbdIndex(null);
							searchRef.current?.focus();
						}}
						className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--dust)] hover:text-[var(--chalk)]"
					>
						<XIcon aria-hidden="true" className="size-3.5" />
					</button>
				) : (
					<kbd
						aria-hidden="true"
						className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 select-none font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust-faint)]"
					>
						{searchShortcutLabel}
					</kbd>
				)}
			</div>
		</div>
	) : undefined;

	const handleMoveChatSync = useCallback(
		(chatId: string, folderId: string | null) => {
			void handleMoveChat(chatId, folderId);
		},
		[handleMoveChat],
	);
	const handleCreateNotebookSync = useCallback(
		(name: string, parentId: string | null) => {
			void handleCreateNotebook(name, parentId);
		},
		[handleCreateNotebook],
	);
	const activeChatId = pathname?.startsWith("/chat/") ? pathname.slice("/chat/".length) : null;

	return (
		<div
			data-sheet={sheet ?? "closed"}
			onKeyDown={(e) => {
				if (e.key === "Escape" && !e.defaultPrevented && open && mode === "inline") {
					if (!interactions.isElementEligible(e.currentTarget)) return;
					interactions.claimEscape(e);
					e.stopPropagation();
					close();
				}
			}}
			className="contents"
		>
			<SidebarPanel
				side="left"
				open={open}
				mode={mode}
				mounted={mounted}
				widthPx={SIDEBAR_PHYSICS.leftWidthPx}
				ariaLabel={
					activePluginPanel
						? activePluginPanel.title
						: isCurriculaSheet
							? "Curricula"
							: isPracticeSheet
								? "Practice sittings"
								: "Lessons"
				}
				testId="lessons-drawer"
				scrimTestId="lessons-scrim"
				onClose={close}
				title={headerTitle}
				headerActions={headerActions}
				subHeader={subHeader}
				collapseShortcutAction="toggle-sidebar"
			>
				{activePluginPanel ? (
					<PluginSidePanelMount element={activePluginPanel.hostElement} />
				) : isCurriculaSheet ? (
					<CurriculaSidebarList
						open={open && isCurriculaSheet}
						query={deferredQuery}
						kbdIndex={kbdIndex}
						onVisibleIdsChange={setVisibleCurriculumIds}
						onNavigate={mode === "overlay" ? close : undefined}
					/>
				) : listHydrated && collapsedHydrated ? (
					<LessonsList
						shown={shown}
						query={deferredQuery}
						activeId={activeChatId}
						kbdIndex={kbdIndex}
						renamingId={renamingId}
						listRef={listRef}
						onOpen={handleOpenSession}
						onContextMenu={openContext}
						onCommitRename={handleCommitRename}
						onCancelRename={handleCancelRename}
						organization={directory?.organization}
						allSources={directory?.sources}
						kindLabel={currentKindLabel}
						collapsedNotebooks={collapsedNotebooks}
						onToggleNotebook={toggleNotebookCollapsed}
						onMoveChat={handleMoveChatSync}
						creatingNotebook={creatingNotebook}
						creatingParentId={creatingParentId}
						renamingNotebookId={renamingNotebookId}
						onCreateNotebookSubmit={handleCreateNotebookSync}
						onCreateNotebookCancel={handleCreateNotebookCancel}
						onOpenNotebookMenu={openNotebookMenu}
						onRenameNotebookSubmit={handleRenameNotebookSubmit}
						onRenameNotebookCancel={handleRenameNotebookCancel}
						notebookError={notebookError}
						onDismissNotebookError={handleDismissNotebookError}
					/>
				) : null}

				<SidebarDialogs
					ctxChatId={ctxChatId}
					ctxChat={ctxChat}
					ctxAnchorRef={ctxAnchorRef}
					ctxChatCurrentFolderId={ctxChatCurrentFolderId}
					movePickerOpen={movePickerOpen}
					onToggleMovePicker={() => setMovePickerOpen((v) => !v)}
					onCloseSessionMenu={() => setCtxChatId(null)}
					onStartRenameSession={(id) => {
						setRenamingId(id);
						setCtxChatId(null);
					}}
					onMoveSession={(chatId, folderId) => void handleMoveChat(chatId, folderId)}
					onRequestCreateNotebookForSession={(chatId) => {
						setCtxChatId(null);
						setPendingMoveChatId(chatId);
						setCreatingParentId(null);
						setCreatingNotebook(true);
					}}
					onRequestDeleteSession={(chat) => setDeleting(chat)}
					folderOptions={folderOptions}
					nbMenu={nbMenu}
					nbAnchorRef={nbAnchorRef}
					nbDeletionTarget={nbDeletionTarget}
					onCloseNotebookMenu={() => setNbMenu(null)}
					onRequestNewSubNotebook={(parent) => {
						setNbMenu(null);
						if (collapsedNotebooks.has(parent)) toggleNotebookCollapsed(parent);
						setPendingMoveChatId(null);
						setCreatingParentId(parent);
						setCreatingNotebook(true);
					}}
					onStartRenameNotebook={(folderId) => {
						setNbMenu(null);
						setRenamingNotebookId(folderId);
					}}
					onRequestDeleteNotebook={(target) => {
						setNbMenu(null);
						setDeletingNotebook(target);
					}}
					deleting={deleting}
					onCloseDeleteSession={() => setDeleting(null)}
					onDeletedSession={onDeleted}
					deletingNotebook={deletingNotebook}
					onCloseDeleteNotebook={() => setDeletingNotebook(null)}
					onDeletedNotebook={onNotebookDeleted}
					onStaleNotebook={onNotebookStale}
				/>
			</SidebarPanel>
		</div>
	);
}
