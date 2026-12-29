import type { ChatListItem } from "./contracts/chat.ts";
import type { GraphChain, GraphNode } from "./contracts/graph.ts";
import { fuzzyScore } from "./fuzzy.ts";
import { MOTION_CONTRACT } from "./motion-contract.ts";
import { placementOf, type SourceEntry, type SourceFolder, type SourceOrganization } from "./source-organization.ts";

/**
 * UNIFIED SIDEBAR PHYSICS & NOTEBOOKS MODEL (sidebar redesign).
 *
 * Pure, DOM-free contract governing every sidebar across Brain Workbench:
 *   1. Left App Shelf (`Lessons`, `Practice`, and future plugin shelves)
 *   2. Right Companion Panel (`Today's plan`, docked `Side question`, and
 *      future plugin panels)
 *   3. Shared Notebook tree projection over `SourceOrganization` so Lessons,
 *      Practice sittings, and Sky notes share one human-facing hierarchy.
 */

export type SidebarSide = "left" | "right";
export type SidebarMode = "inline" | "overlay";
export type SidebarPanelWidth = "default" | "wide";

export interface SidebarPanelDescriptor {
	id: string;
	side: SidebarSide;
	title: string;
	label?: string;
	iconSvg?: string;
	badge?: string | number;
	width?: SidebarPanelWidth;
	order?: number;
	source: "core" | "plugin";
	pluginId?: string;
}

export const SIDEBAR_PHYSICS = {
	railWidthPx: 84,
	leftWidthPx: 288,
	rightWidthPx: 384,
	/** Unified with `rightWidthPx`: switching Plan ↔ Side note never wobbles the board. */
	rightWideWidthPx: 384,
	bounds: {
		left: { minPx: 240, maxPx: 420, defaultMinPx: 248, defaultVw: 20, defaultMaxPx: 312, maxVw: 36 },
		right: { minPx: 320, maxPx: 560, defaultMinPx: 344, defaultVw: 28, defaultMaxPx: 432, maxVw: 46 },
	},
	desktopPushMinWidthPx: 960,
	motion: {
		openMs: MOTION_CONTRACT.durationMs.panel,
		closeMs: MOTION_CONTRACT.durationMs.close,
		openEasing: MOTION_CONTRACT.easing.glide,
		closeEasing: MOTION_CONTRACT.easing.glide,
		reducedMs: MOTION_CONTRACT.durationMs.reduced,
	},
} as const;

/** Desktop >= 960px pushes content inline; narrower viewports slide as an overlay. */
export function resolveSidebarMode(viewportWidth: number): SidebarMode {
	return viewportWidth >= SIDEBAR_PHYSICS.desktopPushMinWidthPx ? "inline" : "overlay";
}

/** Width in pixels for a sidebar side (SSR/fallback scalar; live desktop panels use proportional CSS clamp). */
export function resolveSidebarWidthPx(side: SidebarSide, _width: SidebarPanelWidth = "default"): number {
	return side === "left" ? SIDEBAR_PHYSICS.leftWidthPx : SIDEBAR_PHYSICS.rightWidthPx;
}

/** Proportional CSS clamp width for a sidebar side so default width scales cleanly with the screen. */
export function sidebarDefaultCssWidth(side: SidebarSide): string {
	const b = SIDEBAR_PHYSICS.bounds[side];
	return `clamp(${b.defaultMinPx}px, ${b.defaultVw}vw, ${b.defaultMaxPx}px)`;
}

/** Clamp a user-dragged sidebar width proportionally against the current viewport so the reading board always has room. */
export function clampSidebarWidthPx(side: SidebarSide, widthPx: number, viewportWidth?: number): number {
	const b = SIDEBAR_PHYSICS.bounds[side];
	const vwCap =
		typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth > 0
			? Math.round(viewportWidth * (b.maxVw / 100))
			: b.maxPx;
	const maxAllowed = Math.max(b.minPx, Math.min(b.maxPx, vwCap));
	return Math.round(Math.min(maxAllowed, Math.max(b.minPx, widthPx)));
}

/** Storage key for user-resized sidebar widths (shared across all sidebars on the same edge). */
export function sidebarWidthStorageKey(side: SidebarSide): string {
	return `lh:sidebar-width:${side}`;
}

/** Lightweight UI preference cookie names hydrated on SSR for 0.000 CLS (Initiative 18 Law 5). */
export const COMPANION_OPEN_COOKIE = "lh_companion_open";

export function sidebarWidthCookieName(side: SidebarSide): string {
	return `lh_sidebar_w_${side}`;
}

export function parseCompanionOpenCookie(raw: string | undefined | null): boolean | null {
	if (raw === "1") return true;
	if (raw === "0") return false;
	return null;
}

export function parseSidebarWidthCookie(side: SidebarSide, raw: string | undefined | null): number | null {
	if (!raw) return null;
	const parsed = Number.parseFloat(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) return null;
	return clampSidebarWidthPx(side, parsed);
}

export function serializeUiCookie(name: string, value: string | null): string {
	if (value === null) {
		return `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
	}
	return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** Resolve active tab/panel id from available panels and preferred selection. */
export function resolveActivePanelId(
	panels: readonly SidebarPanelDescriptor[],
	preferred: string | null,
): string | null {
	if (panels.length === 0) return null;
	if (preferred && panels.some((panel) => panel.id === preferred)) return preferred;
	return panels[0]!.id;
}

export interface NotebookGroup {
	folder: SourceFolder;
	depth: number;
	sessions: ChatListItem[];
	totalCount: number;
	children: NotebookGroup[];
	matchedByQuery: boolean;
}

/** Virtual per-curriculum folder grouping curriculum-linked sessions out of Loose lessons/practice. */
export interface CurriculumSessionGroup {
	curriculumId: string;
	title: string;
	sessions: ChatListItem[];
	matchedByQuery: boolean;
}

export interface NotebookTreeModel {
	notebooks: NotebookGroup[];
	curriculumGroups: CurriculumSessionGroup[];
	loose: ChatListItem[];
	hasAnyNotebooks: boolean;
	hasVisibleNotebooks: boolean;
	flatVisible: ChatListItem[];
}

/** Persistent collapse key for the per-room Loose tray. */
export function looseSectionKey(kind: "lessons" | "sittings"): string {
	return `__loose__:${kind}`;
}

/** Persistent collapse key for a virtual per-curriculum sidebar group. */
export function curriculumSectionKey(curriculumId: string): string {
	return `__curriculum__:${curriculumId}`;
}

/**
 * Project a filtered list of sessions onto Sky's `SourceOrganization` folders
 * ("Notebooks") and virtual per-curriculum groups. When `allSources` is supplied,
 * folders that only hold items in other rooms (and aren't globally empty) are
 * omitted from this room's list. Curriculum-linked sessions that aren't explicitly
 * placed inside a user Notebook are grouped cleanly under their curriculum instead
 * of landing in Loose lessons/practice.
 */
export function buildNotebookTree(
	chats: readonly ChatListItem[],
	organization: SourceOrganization,
	query: string,
	allSources?: readonly SourceEntry[],
): NotebookTreeModel {
	const q = query.trim();
	const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	const foldersById = new Map<string, SourceFolder>(organization.folders.map((f) => [f.id, f]));
	const childrenByParent = new Map<string | null, SourceFolder[]>();
	for (const folder of organization.folders) {
		const parentKey = folder.parentId !== null && foldersById.has(folder.parentId) ? folder.parentId : null;
		const list = childrenByParent.get(parentKey);
		if (list) list.push(folder);
		else childrenByParent.set(parentKey, [folder]);
	}
	for (const list of childrenByParent.values()) {
		list.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
	}

	const sessionsByFolder = new Map<string, ChatListItem[]>();
	const sessionsByCurriculum = new Map<string, { title: string; sessions: ChatListItem[] }>();
	const looseAll: ChatListItem[] = [];
	for (const chat of chats) {
		const folderId = placementOf(organization, chat.id)?.folderId ?? null;
		if (folderId !== null && foldersById.has(folderId)) {
			const bucket = sessionsByFolder.get(folderId);
			if (bucket) bucket.push(chat);
			else sessionsByFolder.set(folderId, [chat]);
		} else if (chat.curriculumId) {
			const existing = sessionsByCurriculum.get(chat.curriculumId);
			const resolvedTitle = chat.curriculumTitle?.trim() || "Curriculum";
			if (existing) {
				existing.sessions.push(chat);
				if (existing.title === "Curriculum" && resolvedTitle !== "Curriculum") {
					existing.title = resolvedTitle;
				}
			} else {
				sessionsByCurriculum.set(chat.curriculumId, { title: resolvedTitle, sessions: [chat] });
			}
		} else {
			looseAll.push(chat);
		}
	}

	// Smart room visibility: when full workspace source inventory is known, compute
	// per-branch room and global counts so cross-room-only notebooks stay hidden.
	const globalDirectCount = new Map<string, number>();
	if (allSources) {
		for (const source of allSources) {
			const folderId = placementOf(organization, source.id)?.folderId ?? null;
			if (folderId !== null && foldersById.has(folderId)) {
				globalDirectCount.set(folderId, (globalDirectCount.get(folderId) ?? 0) + 1);
			}
		}
	}

	const roomSubtreeCount = new Map<string, number>();
	const globalSubtreeCount = new Map<string, number>();
	const computeCounts = (folderId: string): { room: number; global: number } => {
		let room = sessionsByFolder.get(folderId)?.length ?? 0;
		let global = globalDirectCount.get(folderId) ?? 0;
		for (const child of childrenByParent.get(folderId) ?? []) {
			const childCounts = computeCounts(child.id);
			room += childCounts.room;
			global += childCounts.global;
		}
		roomSubtreeCount.set(folderId, room);
		globalSubtreeCount.set(folderId, global);
		return { room, global };
	};
	for (const rootFolder of childrenByParent.get(null) ?? []) {
		computeCounts(rootFolder.id);
	}

	const isFolderEligible = (folderId: string): boolean => {
		if (!allSources) return true;
		return (roomSubtreeCount.get(folderId) ?? 0) > 0 || (globalSubtreeCount.get(folderId) ?? 0) === 0;
	};

	const filterChats = (items: readonly ChatListItem[], includeAll: boolean): ChatListItem[] => {
		if (!q || includeAll) return [...items];
		return items
			.map((chat) => ({ chat, score: fuzzyScore(q, chat.title) }))
			.filter((entry): entry is { chat: ChatListItem; score: number } => entry.score !== null)
			.sort((a, b) => b.score - a.score)
			.map((entry) => entry.chat);
	};

	const buildGroup = (folder: SourceFolder, depth: number, ancestorMatched: boolean): NotebookGroup | null => {
		if (!isFolderEligible(folder.id)) return null;
		const selfMatched = q !== "" && fuzzyScore(q, folder.name) !== null;
		const branchMatched = ancestorMatched || selfMatched;
		const direct = filterChats(sessionsByFolder.get(folder.id) ?? [], branchMatched);
		const childGroups: NotebookGroup[] = [];
		for (const childFolder of childrenByParent.get(folder.id) ?? []) {
			const built = buildGroup(childFolder, depth + 1, branchMatched);
			if (built) childGroups.push(built);
		}
		if (q && !selfMatched && direct.length === 0 && childGroups.length === 0) {
			return null;
		}
		const totalCount = direct.length + childGroups.reduce((sum, child) => sum + child.totalCount, 0);
		return {
			folder,
			depth,
			sessions: direct,
			totalCount,
			children: childGroups,
			matchedByQuery: selfMatched,
		};
	};

	const rootFolders = childrenByParent.get(null) ?? [];
	const hasEligibleUserNotebooks = rootFolders.some((f) => isFolderEligible(f.id));
	const notebooks: NotebookGroup[] = [];
	for (const rootFolder of rootFolders) {
		const built = buildGroup(rootFolder, 0, false);
		if (built) notebooks.push(built);
	}

	// Build virtual per-curriculum groups (ordered by latest activity, preserving recency order inside each).
	const curriculumGroups: CurriculumSessionGroup[] = [];
	for (const [curriculumId, entry] of sessionsByCurriculum.entries()) {
		const selfMatched = q !== "" && fuzzyScore(q, entry.title) !== null;
		const matchedSessions = filterChats(entry.sessions, selfMatched);
		if (q && !selfMatched && matchedSessions.length === 0) continue;
		curriculumGroups.push({
			curriculumId,
			title: entry.title,
			sessions: matchedSessions,
			matchedByQuery: selfMatched,
		});
	}

	const hasVisibleNotebooks = hasEligibleUserNotebooks || sessionsByCurriculum.size > 0;
	const loose = filterChats(looseAll, false);
	const flatVisible: ChatListItem[] = [];
	const collect = (group: NotebookGroup) => {
		for (const session of group.sessions) flatVisible.push(session);
		for (const child of group.children) collect(child);
	};
	for (const group of notebooks) collect(group);
	for (const group of curriculumGroups) {
		for (const session of group.sessions) flatVisible.push(session);
	}
	for (const session of loose) flatVisible.push(session);

	return {
		notebooks,
		curriculumGroups,
		loose,
		hasAnyNotebooks: organization.folders.length > 0 || sessionsByCurriculum.size > 0,
		hasVisibleNotebooks,
		flatVisible,
	};
}

export interface SkyNodeConnections {
	buildsOn: GraphNode[];
	leadsTo: GraphNode[];
	/** Deduplicated proposition IDs across all chains touching `nodeId`. */
	chainIds: string[];
}

/**
 * Derive direct incoming premises ("Builds on"), direct outgoing conclusions
 * ("Leads to"), and the deduplicated connected-chain idea IDs for one Sky idea.
 */
export function skyNodeConnections(
	nodeId: string,
	propositions: readonly GraphNode[],
	chains: readonly GraphChain[],
): SkyNodeConnections {
	const byId = new Map(propositions.map((node) => [node.id, node]));
	const buildsOnSeen = new Set<string>();
	const leadsToSeen = new Set<string>();
	const chainSeen = new Set<string>();
	const buildsOn: GraphNode[] = [];
	const leadsTo: GraphNode[] = [];
	const chainIds: string[] = [];

	const addChainId = (id: string) => {
		if (chainSeen.has(id) || !byId.has(id)) return;
		chainSeen.add(id);
		chainIds.push(id);
	};

	for (const chain of chains) {
		const isConclusion = chain.conclusion === nodeId;
		const isPremise = chain.premises.includes(nodeId);
		if (!isConclusion && !isPremise) continue;

		if (isConclusion) {
			for (const premiseId of chain.premises) {
				if (premiseId === nodeId || buildsOnSeen.has(premiseId)) continue;
				const node = byId.get(premiseId);
				if (node) {
					buildsOnSeen.add(premiseId);
					buildsOn.push(node);
				}
			}
		}
		if (isPremise) {
			const conclusionId = chain.conclusion;
			if (conclusionId !== nodeId && !leadsToSeen.has(conclusionId)) {
				const node = byId.get(conclusionId);
				if (node) {
					leadsToSeen.add(conclusionId);
					leadsTo.push(node);
				}
			}
		}

		for (const premiseId of chain.premises) addChainId(premiseId);
		addChainId(chain.conclusion);
	}

	if (chainIds.length === 0 && byId.has(nodeId)) {
		chainIds.push(nodeId);
	}

	return { buildsOn, leadsTo, chainIds };
}

export interface SkySelectionConnections {
	/** Valid explicitly selected proposition IDs in selection order. */
	selectedIds: string[];
	/** Unselected directly connected proposition IDs across chains touching any selected idea. */
	relatedIds: string[];
	/** Deduplicated union: `selectedIds` followed by `relatedIds`. */
	expandedIds: string[];
}

/**
 * Derive tentative related ideas for an explicit multi-idea selection in the
 * Sky Index ("All ideas"). Mirrors `skyNodeConnections` across a set of ideas:
 * any proposition sharing a reasoning chain with a selected idea is surfaced as
 * a tentative related pick without mutating the explicit selection.
 */
export function skySelectionConnections(
	selection: Iterable<string>,
	propositions: readonly GraphNode[],
	chains: readonly GraphChain[],
): SkySelectionConnections {
	const byId = new Map(propositions.map((node) => [node.id, node]));
	const selectedSet = new Set<string>();
	const selectedIds: string[] = [];
	for (const id of selection) {
		if (!byId.has(id) || selectedSet.has(id)) continue;
		selectedSet.add(id);
		selectedIds.push(id);
	}
	if (selectedIds.length === 0) {
		return { selectedIds: [], relatedIds: [], expandedIds: [] };
	}

	const relatedSet = new Set<string>();
	const relatedIds: string[] = [];
	const addRelated = (id: string) => {
		if (selectedSet.has(id) || relatedSet.has(id) || !byId.has(id)) return;
		relatedSet.add(id);
		relatedIds.push(id);
	};

	for (const chain of chains) {
		const touches =
			selectedSet.has(chain.conclusion) || chain.premises.some((premiseId) => selectedSet.has(premiseId));
		if (!touches) continue;
		for (const premiseId of chain.premises) addRelated(premiseId);
		addRelated(chain.conclusion);
	}

	return {
		selectedIds,
		relatedIds,
		expandedIds: [...selectedIds, ...relatedIds],
	};
}
