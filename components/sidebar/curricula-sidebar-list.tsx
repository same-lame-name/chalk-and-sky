"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { DeleteCurriculumDialog } from "@/components/delete-curriculum-dialog";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import { InlineRenameInput } from "@/components/platform/inline-rename-input";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import { useServerEvent } from "@/components/server-events";
import { useSettingsSaved } from "@/components/settings-signal";
import { timeAgo } from "@/components/sidebar/sidebar-session-row";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import { formatCurriculumProgressCount, fuzzyScore, type CurriculumSummary } from "@/src/core";

/** Module-level SWR cache so reopening the Curricula sheet shows zero loading flash (`0.000 CLS`). */
let cachedCurricula: CurriculumSummary[] | null = null;
let cachedSpacedRevisits = false;

export interface CurriculaSidebarListProps {
	open: boolean;
	query: string;
	kbdIndex?: number | null;
	onVisibleIdsChange?: (ids: readonly string[]) => void;
	onNavigate?: () => void;
}

function joinMeta(prefix: string, age: string): string {
	return age ? `${prefix} · ${age}` : prefix;
}

function curriculumMeta(item: CurriculumSummary): string {
	if (item.busy) return "Working…";
	const age = timeAgo(item.updatedAt);
	if (item.status === "draft") {
		const prefix = item.totalUnits > 0 ? `${item.totalUnits} steps drafted` : VOICE.curricula.shapingSubtitle;
		return joinMeta(prefix, age);
	}
	if (item.hasPendingPatch) {
		return joinMeta(VOICE.curricula.suggestedUpdate, age);
	}
	if (item.status === "completed") {
		return joinMeta(VOICE.curricula.completeSubtitle, age);
	}
	if (item.totalUnits > 0) {
		return joinMeta(
			formatCurriculumProgressCount(item.completedUnits, item.totalUnits, item.exploredOnlyUnits),
			age,
		);
	}
	return joinMeta(VOICE.curricula.shapingSubtitle, age);
}

function curriculumDueRevisitCount(item: CurriculumSummary, spacedRevisits: boolean): number {
	return (item.flaggedGapCount ?? 0) + (spacedRevisits ? (item.timedRevisitDueCount ?? 0) : 0);
}

function CurriculumMetaLine({
	item,
	spacedRevisits,
}: {
	item: CurriculumSummary;
	spacedRevisits: boolean;
}) {
	const dueCount = curriculumDueRevisitCount(item, spacedRevisits);
	const base = curriculumMeta(item);
	if (dueCount <= 0 || item.status === "draft") {
		return <span className="block truncate font-ui text-xs tabular-nums text-[var(--dust)]">{base}</span>;
	}
	return (
		<span className="block truncate font-ui text-xs tabular-nums text-[var(--dust)]">
			<span className="font-medium text-[var(--caution)]" data-testid={`curriculum-sidebar-revisit-${item.id}`}>
				{dueCount} to revisit
			</span>
			{" · "}
			{base}
		</span>
	);
}

const CurriculumSidebarRow = memo(function CurriculumSidebarRow({
	item,
	spacedRevisits,
	active,
	kbdSelected,
	onOpen,
	onMenuTrigger,
	onContextMenu,
}: {
	item: CurriculumSummary;
	spacedRevisits: boolean;
	active: boolean;
	kbdSelected: boolean;
	onOpen: () => void;
	onMenuTrigger: (e: React.MouseEvent<HTMLButtonElement>) => void;
	onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
}) {
	const prevTitleRef = useRef(item.title);
	const [settleSeq, setSettleSeq] = useState(0);
	const [blooming, setBlooming] = useState(false);

	useEffect(() => {
		if (item.title === prevTitleRef.current) return;
		prevTitleRef.current = item.title;
		setSettleSeq((s) => s + 1);
		setBlooming(true);
		const timer = window.setTimeout(() => setBlooming(false), 750);
		return () => window.clearTimeout(timer);
	}, [item.title]);

	return (
		<div
			className={cn(
				"group relative mb-0.5 flex w-full items-center rounded-lg transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]",
				active && "bg-[color-mix(in_oklab,var(--chalk)_9%,transparent)]",
				kbdSelected && !active && "bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] ring-1 ring-[var(--line)]",
				blooming && "lh-title-bloom",
			)}
		>
			<Link
				href={`/curricula/${encodeURIComponent(item.id)}`}
				draggable={false}
				aria-current={active ? "page" : undefined}
				data-curriculum-id={item.id}
				data-testid={kbdSelected ? "sidebar-curriculum-kbd" : `sidebar-curriculum-${item.id}`}
				onClick={(e) => {
					if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
					notifyNavigationPending(`/curricula/${encodeURIComponent(item.id)}`);
					onOpen();
				}}
				onContextMenu={onContextMenu}
				className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg py-2 pl-3 pr-8 text-left outline-none"
			>
				{item.busy ? <BrailleSpinner /> : null}
				<span className="min-w-0 flex-1">
					<span
						key={settleSeq}
						className={cn(
							"block truncate font-ui text-[length:var(--lh-ui-group)] leading-snug text-[var(--chalk)]",
							settleSeq > 0 && "lh-title-settle",
						)}
					>
						<ClassroomText variant="inline">{item.title}</ClassroomText>
					</span>
					<CurriculumMetaLine item={item} spacedRevisits={spacedRevisits} />
				</span>
			</Link>
			<button
				type="button"
				data-testid={`curriculum-row-menu-${item.id}`}
				aria-label={`Actions for ${item.title}`}
				onClick={(e) => {
					e.stopPropagation();
					onMenuTrigger(e);
				}}
				className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] opacity-0 transition-[opacity,background-color,color] hover:bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] hover:text-[var(--chalk)] group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
			>
				<MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
			</button>
		</div>
	);
});

function CurriculumRenameRow({
	item,
	onCommit,
	onCancel,
}: {
	item: CurriculumSummary;
	onCommit: (next: string) => void;
	onCancel: () => void;
}) {
	return (
		<div
			data-testid="curriculum-rename-row"
			className="relative mb-0.5 flex w-full items-center rounded-lg bg-[color-mix(in_oklab,var(--chalk)_9%,transparent)] px-3 py-2"
		>
			<span className="flex w-full min-w-0 flex-col">
				<InlineRenameInput
					initialValue={item.title}
					ariaLabel="Rename curriculum"
					testId="curriculum-rename-input"
					onCommit={onCommit}
					onCancel={onCancel}
				/>
				<span className="block truncate font-ui text-xs text-[var(--dust)]">
					{curriculumMeta(item)}
				</span>
			</span>
		</div>
	);
}

/**
 * Curricula list rendered inside `SessionsSidebar` (`SidebarPanel side="left"`)
 * matching `LessonsList` / `SessionRow` pixel-for-pixel (neutral active surface,
 * `ClassroomText`, relative age, `BrailleSpinner`, hover `⋯` + right-click `MenuShell`,
 * inline rename, cascading delete dialog, and SWR cache).
 */
export function CurriculaSidebarList({
	open,
	query,
	kbdIndex = null,
	onVisibleIdsChange,
	onNavigate,
}: CurriculaSidebarListProps) {
	const pathname = usePathname();
	const router = useRouter();
	const nav = useOptionalNavigationHistory();
	const interactions = useOptionalInteractionLayers();
	const [curricula, setCurricula] = useState<CurriculumSummary[] | null>(() => cachedCurricula);
	const [spacedRevisits, setSpacedRevisits] = useState<boolean>(() => cachedSpacedRevisits);
	const [menuTarget, setMenuTarget] = useState<CurriculumSummary | null>(null);
	const menuAnchorRef = useRef<HTMLElement | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<CurriculumSummary | null>(null);
	const listRef = useRef<HTMLUListElement | null>(null);

	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/curricula", { cache: "no-store" });
			if (!res.ok) return;
			const data = (await res.json()) as { curricula?: CurriculumSummary[]; spacedRevisits?: boolean };
			if (Array.isArray(data.curricula)) {
				cachedCurricula = data.curricula;
				setCurricula(data.curricula);
			}
			if (typeof data.spacedRevisits === "boolean") {
				cachedSpacedRevisits = data.spacedRevisits;
				setSpacedRevisits(data.spacedRevisits);
			}
		} catch {
			// Ignore transient sidebar refresh errors.
		}
	}, []);

	useEffect(() => {
		if (open) void refresh();
	}, [open, refresh]);

	useSettingsSaved((section) => {
		if (section === "curricula") void refresh();
	});

	useServerEvent("curriculum-changed", () => {
		if (open || curricula !== null) void refresh();
	});
	useServerEvent("chats-changed", () => {
		if (open) void refresh();
	});

	const filtered = useMemo(() => {
		if (!curricula) return null;
		const q = query.trim();
		if (!q) return curricula;
		return curricula
			.map((item) => ({ item, score: fuzzyScore(q, `${item.title} ${item.goal}`) }))
			.filter((row): row is { item: CurriculumSummary; score: number } => row.score !== null)
			.sort((a, b) => b.score - a.score)
			.map((row) => row.item);
	}, [curricula, query]);

	useEffect(() => {
		onVisibleIdsChange?.((filtered ?? []).map((c) => c.id));
	}, [filtered, onVisibleIdsChange]);

	useEffect(() => {
		if (kbdIndex === null || !filtered) return;
		const target = filtered[kbdIndex];
		if (!target) return;
		const escaped =
			typeof CSS !== "undefined" && typeof CSS.escape === "function"
				? CSS.escape(target.id)
				: target.id.replace(/"/g, '\\"');
		listRef.current
			?.querySelector<HTMLElement>(`[data-curriculum-id="${escaped}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [kbdIndex, filtered]);

	useEffect(() => {
		if (!menuTarget) return;
		const onPointerDown = (e: PointerEvent) => {
			if (
				interactions &&
				!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="curriculum-context-menu"]'))
			) {
				return;
			}
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (menuAnchorRef.current?.contains(target)) return;
			setMenuTarget(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [menuTarget, interactions]);

	const activeCurriculumId = pathname?.startsWith("/curricula/")
		? pathname.slice("/curricula/".length).split("/")[0] || null
		: null;

	const commitRename = useCallback(async (item: CurriculumSummary, rawNext: string) => {
		setRenamingId(null);
		const trimmed = rawNext.trim();
		if (!trimmed || trimmed === item.title) return;
		setCurricula((prev) => {
			const next = prev?.map((c) => (c.id === item.id ? { ...c, title: trimmed } : c)) ?? null;
			cachedCurricula = next;
			return next;
		});
		try {
			await fetch(`/api/curricula/${encodeURIComponent(item.id)}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ title: trimmed }),
			});
		} catch {
			void refresh();
		}
	}, [refresh]);

	const handleDeleted = useCallback(
		(deletedId: string) => {
			setDeleteTarget(null);
			setCurricula((prev) => {
				const next = prev?.filter((c) => c.id !== deletedId) ?? null;
				cachedCurricula = next;
				return next;
			});
			nav?.tombstone(`/curricula/${deletedId}`);
			if (activeCurriculumId === deletedId) {
				notifyNavigationPending("/curricula/new");
				router.replace("/curricula/new");
			}
		},
		[activeCurriculumId, nav, router],
	);

	if (filtered === null) {
		return (
			<div role="status" className="flex items-center justify-center gap-2 px-3 py-6 font-ui text-xs text-[var(--dust)]">
				<BrailleSpinner decorative className="text-[var(--ink)]" />
				<span>{VOICE.lessons.loading}</span>
			</div>
		);
	}

	if (filtered.length === 0) {
		return (
			<div
				data-testid="curricula-sidebar-empty"
				className="px-4 py-8 text-center font-ui text-xs leading-relaxed text-[var(--dust)]"
			>
				{query.trim()
					? "No curricula match that search."
					: "No curricula yet. Start one above to shape a path around any subject or book."}
			</div>
		);
	}

	return (
		<>
			<ul ref={listRef} data-testid="curricula-sidebar-list" className="px-2 py-1.5 font-ui">
				{filtered.map((item, idx) => (
					<li key={item.id}>
						{renamingId === item.id ? (
							<CurriculumRenameRow
								item={item}
								onCommit={(next) => void commitRename(item, next)}
								onCancel={() => setRenamingId(null)}
							/>
						) : (
							<CurriculumSidebarRow
								item={item}
								spacedRevisits={spacedRevisits}
								active={activeCurriculumId === item.id}
								kbdSelected={kbdIndex === idx}
								onOpen={() => onNavigate?.()}
								onMenuTrigger={(e) => {
									menuAnchorRef.current = e.currentTarget;
									setMenuTarget(item);
								}}
								onContextMenu={(e) => {
									e.preventDefault();
									menuAnchorRef.current = e.currentTarget;
									setMenuTarget(item);
								}}
							/>
						)}
					</li>
				))}
			</ul>

			{menuTarget && (
				<MenuShell
					anchorRef={menuAnchorRef}
					align="right"
					preferredSide="down"
					role="menu"
					testid="curriculum-context-menu"
					onClose={() => {
						setMenuTarget(null);
						return "closed";
					}}
					menuClass="w-44 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
				>
					<ContextMenuItem
						icon={<PencilIcon className="size-3.5" />}
						label="Rename"
						testId="curriculum-menu-rename"
						onClick={() => {
							const id = menuTarget.id;
							setMenuTarget(null);
							setRenamingId(id);
						}}
					/>
					<ContextMenuSeparator />
					<ContextMenuItem
						icon={<Trash2Icon className="size-3.5" />}
						label="Delete…"
						tone="destructive"
						testId="curriculum-menu-delete"
						onClick={() => {
							const target = menuTarget;
							setMenuTarget(null);
							setDeleteTarget(target);
						}}
					/>
				</MenuShell>
			)}

			<DeleteCurriculumDialog
				curriculum={deleteTarget}
				onClose={() => setDeleteTarget(null)}
				onDeleted={handleDeleted}
			/>
		</>
	);
}
