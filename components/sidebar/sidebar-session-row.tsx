"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MoreHorizontalIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { InlineRenameInput } from "@/components/platform/inline-rename-input";
import { ClassroomText } from "@/components/classroom-text";
import type { SessionModeSpec } from "@/components/plugin-chrome";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import type { ChatKind, ChatListItem } from "@/src/core";

export const SESSION_DRAG_MIME = "application/x-lh-session";

/**
 * The row's status indicator: the braille spinner ONLY while a turn or compaction
 * is in flight. Every other state renders nothing; the meta line carries resting state.
 */
function SessionStatus({ busy }: { busy: boolean }) {
	if (!busy) return null;
	return <BrailleSpinner />;
}

/**
 * Compact "how long ago": "just now", "5m ago", "3h ago", "2d ago",
 * then an ISO date (YYYY-MM-DD, zero-padded). Pure — exported for tests.
 */
export function timeAgo(iso: string, now = new Date()): string {
	const ts = Date.parse(iso);
	if (!Number.isFinite(ts)) return "";
	const ms = now.getTime() - ts;
	if (ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	const date = new Date(ts);
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${mm}-${dd}`;
}

/** Today / This week / Earlier, from the last update. */
export function recencyGroup(iso: string, now = new Date()): "Today" | "This week" | "Earlier" {
	const d = new Date(iso);
	const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	if (d.getTime() >= start) return "Today";
	if (d.getTime() >= start - 6 * 86_400_000) return "This week";
	return "Earlier";
}

function withAge(prefix: string, age: string): string {
	return age ? `${prefix} · ${age}` : prefix;
}

/** The row's second line: active/waiting state when one exists, otherwise sitting tally or relative age. */
export function sessionMeta(chat: ChatListItem, now = new Date()): string {
	const age = timeAgo(chat.updatedAt, now);
	if (chat.compacting) return withAge(VOICE.lessons.tidyingMemory, age);
	if (chat.pendingQuestion) return withAge(VOICE.lessons.yourTurn, age);
	if ((chat.kind ?? "teach") === "practice" && chat.pendingProblem) {
		return withAge(VOICE.lessons.problemOpen, age);
	}
	if (chat.busy) return "Working…";
	if (chat.planComplete) {
		const planLabel =
			chat.planPosition?.total && chat.planPosition.total > 0
				? `${VOICE.curricula.planComplete} · ${chat.planPosition.total}/${chat.planPosition.total}`
				: VOICE.curricula.planComplete;
		return withAge(planLabel, age);
	}
	if (chat.planPosition?.title) return withAge(`At ${chat.planPosition.title}`, age);
	if ((chat.kind ?? "teach") === "practice" && (chat.practiceConcludedCount ?? 0) > 0) {
		const clean = chat.practiceCleanCount ?? 0;
		const concluded = chat.practiceConcludedCount ?? 0;
		const tally = chat.practiceEnded
			? VOICE.curricula.sittingPracticeFinished(clean, concluded)
			: `${clean}/${concluded} solved · active`;
		return withAge(tally, age);
	}
	return age;
}

/**
 * One session row: the status spinner (only while working), title +
 * state-aware meta, optional drag handle for Notebooks, and hover `⋯` trigger.
 * Exported for render tests — pure function of the list item.
 */
export const SessionRow = memo(function SessionRow({
	chat,
	active,
	onOpen,
	kbdSelected = false,
	onContextMenu,
	onMenuTrigger,
	draggable = false,
	naming = false,
	now,
}: {
	chat: ChatListItem;
	active: boolean;
	onOpen: () => void;
	/** Keyboard-cycle highlight (search ↑/↓ walk) — visually distinct from the active session. */
	kbdSelected?: boolean;
	/** Right-click opens the context menu (Rename / Move to notebook / Export / Delete). */
	onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void;
	/** Pointer `⋯` menu trigger on hover/focus. */
	onMenuTrigger?: (e: React.MouseEvent<HTMLButtonElement>) => void;
	/** Enables HTML5 dragging into a Notebook drop target. */
	draggable?: boolean;
	/** True while the titler role is refining this session's provisional Turn-1 title. */
	naming?: boolean;
	/** Optional clock override for deterministic showcase rendering. */
	now?: Date;
}) {
	const menuOpener = onMenuTrigger ?? onContextMenu;
	const prevTitleRef = useRef(chat.title);
	const [settleSeq, setSettleSeq] = useState(0);
	const [blooming, setBlooming] = useState(false);

	useEffect(() => {
		if (chat.title === prevTitleRef.current) return;
		prevTitleRef.current = chat.title;
		setSettleSeq((seq) => seq + 1);
		setBlooming(true);
		const timer = setTimeout(() => setBlooming(false), 750);
		return () => clearTimeout(timer);
	}, [chat.title]);

	return (
		<div
			draggable={draggable}
			onDragStart={(e) => {
				if (!draggable) return;
				e.dataTransfer.setData(SESSION_DRAG_MIME, chat.id);
				e.dataTransfer.effectAllowed = "move";
			}}
			className={cn(
				"group relative mb-0.5 flex w-full items-center rounded-lg transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]",
				active && "bg-[color-mix(in_oklab,var(--chalk)_9%,transparent)]",
				kbdSelected && !active && "bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] ring-1 ring-[var(--line)]",
				blooming && "lh-title-bloom",
			)}
		>
			<Link
				href={`/chat/${encodeURIComponent(chat.id)}`}
				draggable={false}
				aria-current={active ? "page" : undefined}
				onClick={(e) => {
					if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
					onOpen();
				}}
				onContextMenu={onContextMenu}
				data-session-item=""
				data-session-id={chat.id}
				data-naming={naming ? "true" : undefined}
				data-testid={kbdSelected ? "session-row-kbd" : "session-row"}
				className={cn(
					"flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg py-2 pl-3 text-left outline-none",
					menuOpener ? "pr-8" : "pr-3",
				)}
			>
				<SessionStatus busy={chat.busy || chat.compacting} />
				<span className="min-w-0 flex-1">
					<span
						key={settleSeq}
						className={cn(
							"block truncate font-ui text-[length:var(--lh-ui-group)] leading-snug text-[var(--chalk)]",
							naming && "lh-title-naming",
							settleSeq > 0 && "lh-title-settle",
						)}
					>
						{chat.curriculumStepCode ? (
							<span
								data-testid="sidebar-step-code"
								className="mr-1.5 font-ui text-xs font-medium tabular-nums text-[var(--dust)]"
							>
								[{chat.curriculumStepCode}]
							</span>
						) : null}
						<ClassroomText variant="inline">{chat.title}</ClassroomText>
					</span>
					<span className="block truncate font-ui text-xs tabular-nums text-[var(--dust)]">
						<ClassroomText variant="inline">{sessionMeta(chat, now)}</ClassroomText>
					</span>
				</span>
			</Link>
			{menuOpener && (
				<button
					type="button"
					data-testid="session-row-menu-button"
					aria-label={`Actions for ${chat.title}`}
					onClick={(e) => {
						e.stopPropagation();
						menuOpener(e);
					}}
					className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] opacity-0 transition-[opacity,background-color,color] hover:bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] hover:text-[var(--chalk)] group-hover:opacity-100 focus-visible:opacity-100"
				>
					<MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
				</button>
			)}
		</div>
	);
});

/**
 * The inline-rename row: same geometry as SessionRow, with the title line
 * replaced by a borderless text input (select-all on entry, Enter/blur commits,
 * Esc discards). The meta line stays so the row never changes height mid-edit.
 */
export function RenameRow({
	chat,
	onCommit,
	onCancel,
}: {
	chat: ChatListItem;
	onCommit: (next: string) => void;
	onCancel: () => void;
}) {
	return (
		<div
			data-testid="session-rename-row"
			className="relative mb-0.5 flex w-full items-center rounded-lg bg-[color-mix(in_oklab,var(--chalk)_9%,transparent)] px-3 py-2"
		>
			<span className="flex min-w-0 w-full flex-col">
				<InlineRenameInput
					initialValue={chat.title}
					ariaLabel={(chat.kind ?? "teach") === "practice" ? "Rename sitting" : "Rename lesson"}
					testId="session-rename-input"
					onCommit={onCommit}
					onCancel={onCancel}
				/>
				<span className="block truncate text-xs text-[var(--dust)]">
					<ClassroomText variant="inline">{sessionMeta(chat)}</ClassroomText>
				</span>
			</span>
		</div>
	);
}

/** Session kind filter: Teaching, Practice, any plugin-declared session mode id, or All. */
export type SessionKindFilter = "all" | ChatKind;

/** Shared kind filter bar for both the live Lessons sheet and showcase. */
export function LessonsKindFilter({
	value,
	onChange,
	extraModes = [],
}: {
	value: SessionKindFilter;
	onChange: (next: SessionKindFilter) => void;
	extraModes?: readonly Pick<SessionModeSpec, "id" | "label">[];
}) {
	const items: Array<{ id: SessionKindFilter; label: string }> = [
		{ id: "teach", label: "Teaching" },
		{ id: "practice", label: "Practice" },
		...extraModes.map((m) => ({ id: m.id as SessionKindFilter, label: m.label })),
		{ id: "all", label: "All" },
	];
	return (
		<div
			className="mx-3 flex items-center gap-0.5 rounded-md border border-[color-mix(in_oklab,var(--line)_60%,transparent)] bg-[var(--board)] p-0.5"
			data-testid="session-kind-filter"
		>
			{items.map((item) => (
				<button
					key={item.id}
					type="button"
					data-testid={`kind-filter-${item.id}`}
					onClick={() => onChange(item.id)}
					className={cn(
						"flex-1 cursor-pointer rounded-md px-2 py-1 text-xs transition-colors",
						value === item.id
							? "bg-[color-mix(in_oklab,var(--chalk)_9%,transparent)] text-[var(--chalk)]"
							: "text-[var(--dust)] hover:text-[var(--chalk)]",
					)}
				>
					{item.label}
				</button>
			))}
		</div>
	);
}
