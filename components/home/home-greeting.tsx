"use client";

/**
 * THE TEACHER'S WELCOME (revamp 2026-11-20, EXPERIENCE-PLAN Part 2 · Home).
 *
 * Unified recency hero across Curricula, Lessons, and Practice — zero bolted-on
 * dividers or secondary strips. Subscribes live to `"curriculum-changed"` and
 * `"chats-changed"` SSE so returning Home never shows stale state.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, BookOpenIcon, RotateCcwIcon, SparklesIcon } from "lucide-react";
import { formatCurriculumProgressCount, type ChatListItem, type CurriculumSummary } from "@/src/core";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { VOICE } from "@/components/teacher-voice";
import { ClassroomText } from "@/components/classroom-text";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useNotifyHub } from "@/components/server-events";
import { useSettingsSaved } from "@/components/settings-signal";

export type HomeGreetingRow = ChatListItem;

function partOfDay(now: Date): string {
	const h = now.getHours();
	return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function ago(iso: string, now: number): string {
	const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
	if (s < 90) return "a moment ago";
	const m = Math.round(s / 60);
	if (m < 60) return `${m} minutes ago`;
	const h = Math.round(m / 60);
	if (h < 24) return h === 1 ? "an hour ago" : `${h} hours ago`;
	const d = Math.round(h / 24);
	return d === 1 ? "yesterday" : d < 14 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The one line about the last lesson or sitting, from what the summary truly knows. */
function whereWeWereChat(row: HomeGreetingRow, now: number): React.ReactNode {
	const cleanTitle = row.title.trim().replace(/\.+$/, "");
	const title = (
		<b className="font-semibold text-[var(--chalk)]">
			<ClassroomText variant="inline">{cleanTitle}</ClassroomText>
		</b>
	);
	if (row.planComplete) {
		return (
			<>
				We completed the lesson plan in {title}, {ago(row.updatedAt, now)}. {VOICE.curricula.planComplete}.
			</>
		);
	}
	if (row.planPosition) {
		return (
			<>
				Last time we stopped at{" "}
				<b className="font-semibold text-[var(--chalk)]">
					<ClassroomText variant="inline">{row.planPosition.title.trim().replace(/\.+$/, "")}</ClassroomText>
				</b>{" "}
				in <ClassroomText variant="inline">{cleanTitle}</ClassroomText>. Step {row.planPosition.index} of{" "}
				{row.planPosition.total}.
			</>
		);
	}
	if (row.pendingQuestion || row.pendingProblem) return <>A question is waiting for you in {title}.</>;
	if (row.kind === "practice") return <>We were last practicing {title}, {ago(row.updatedAt, now)}.</>;
	if (row.phase === "probe") return <>We were getting to know what you know about {title}, {ago(row.updatedAt, now)}.</>;
	return <>We were last in {title}, {ago(row.updatedAt, now)}.</>;
}

/** The one line about the most recent curriculum (draft, active, or complete). */
function whereWeWereCurriculum(item: CurriculumSummary, now: number): React.ReactNode {
	const cleanTitle = item.title.trim().replace(/\.+$/, "");
	const title = (
		<b className="font-semibold text-[var(--chalk)]">
			<ClassroomText variant="inline">{cleanTitle}</ClassroomText>
		</b>
	);
	if (item.status === "draft") {
		return <>We were shaping {title}, {ago(item.updatedAt, now)}.</>;
	}
	if (item.status === "completed") {
		return <>You completed {title}, {ago(item.updatedAt, now)}.</>;
	}
	const progress =
		item.totalUnits > 0
			? ` (${formatCurriculumProgressCount(item.completedUnits, item.totalUnits, item.exploredOnlyUnits)})`
			: "";
	return <>We were last on {title}{progress}, {ago(item.updatedAt, now)}.</>;
}

type LatestItem =
	| { kind: "chat"; updatedAt: string; href: string; row: HomeGreetingRow }
	| { kind: "curriculum"; updatedAt: string; href: string; item: CurriculumSummary };

const FIRST_TOPIC_STARTERS: ReadonlyArray<{ label: string; kind: "curriculum-architect" | "teach" | "practice"; prompt: string }> = [
	{ label: "Why Bayes’ theorem works", kind: "teach", prompt: "Why does Bayes' theorem work, from first principles?" },
	{ label: "How Dijkstra’s algorithm works", kind: "teach", prompt: "Walk me through how Dijkstra's shortest-path algorithm works." },
	{ label: "Intuition behind eigenvalues", kind: "teach", prompt: "Give me the geometric intuition behind eigenvalues and eigenvectors." },
];

export function HomeGreeting({
	initialRows,
	initialCurricula,
	initialSpacedRevisits = false,
	refreshOnMount = false,
	nowMs,
	greetingOverride,
	needsSetup = false,
	showEnterCue = true,
	onOpenSetup,
	onPickStarter,
}: {
	onStartNew?: () => void;
	/** Deterministic rows for showcase / tests; skips `/api/chats` fetch unless `refreshOnMount` is set. */
	initialRows?: HomeGreetingRow[];
	/** Curricula merged by pure recency into the unified welcome hero. */
	initialCurricula?: CurriculumSummary[];
	/** Whether timed Cepeda spaced revisits are enabled in Curricula settings. */
	initialSpacedRevisits?: boolean;
	/** Background-refresh after SSR seeding without blanking the greeting. */
	refreshOnMount?: boolean;
	/** Pinned reference clock for relative times in showcase / tests. */
	nowMs?: number;
	/** Fixed greeting heading (e.g. "Good evening.") to avoid hour drift in showcase. */
	greetingOverride?: string;
	/** True when no provider key or model slots are configured yet on a fresh install. */
	needsSetup?: boolean;
	/** False when the composer holds focus or a dialog/pick set is active, dimming the Enter badge with zero width shift. */
	showEnterCue?: boolean;
	onOpenSetup?: () => void;
	/** Real-composer starter handler for a zero-session Home. */
	onPickStarter?: (kind: "curriculum-architect" | "teach" | "practice", prompt: string) => void;
}) {
	const [rows, setRows] = useState<HomeGreetingRow[] | null>(() =>
		initialRows ? [...initialRows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : null,
	);
	const [curricula, setCurricula] = useState<CurriculumSummary[]>(() =>
		initialCurricula ? [...initialCurricula].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [],
	);
	const [spacedRevisits, setSpacedRevisits] = useState<boolean>(initialSpacedRevisits);
	const [now, setNow] = useState(() => nowMs ?? Date.now());

	const refreshChats = useCallback(async () => {
		try {
			const r = await fetch("/api/chats?limit=5", { cache: "no-store" });
			if (!r.ok) return;
			const d = (await r.json()) as { chats?: HomeGreetingRow[] };
			if (Array.isArray(d.chats)) {
				setRows([...d.chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
				if (nowMs === undefined) setNow(Date.now());
			}
		} catch {
			if (initialRows === undefined) setRows((prev) => prev ?? []);
		}
	}, [initialRows, nowMs]);

	const refreshCurricula = useCallback(async () => {
		try {
			const r = await fetch("/api/curricula", { cache: "no-store" });
			if (!r.ok) return;
			const d = (await r.json()) as { curricula?: CurriculumSummary[]; spacedRevisits?: boolean };
			if (Array.isArray(d.curricula)) {
				setCurricula([...d.curricula].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
				if (nowMs === undefined) setNow(Date.now());
			}
			if (typeof d.spacedRevisits === "boolean") {
				setSpacedRevisits(d.spacedRevisits);
			}
		} catch {
			// Ignore transient SSE refresh errors.
		}
	}, [nowMs]);

	useSettingsSaved((section) => {
		if (section === "curricula" && nowMs === undefined) void refreshCurricula();
	});

	useEffect(() => {
		if (initialRows === undefined || refreshOnMount) void refreshChats();
		if (initialCurricula === undefined || refreshOnMount) void refreshCurricula();
	}, [initialRows, initialCurricula, refreshOnMount, refreshChats, refreshCurricula]);

	const notifyHub = useNotifyHub();
	useEffect(() => {
		if (!notifyHub) return;
		const offChats = notifyHub.subscribe("chats-changed", () => {
			if (nowMs === undefined) void refreshChats();
		});
		const offCurricula = notifyHub.subscribe("curriculum-changed", () => {
			if (nowMs === undefined) void refreshCurricula();
		});
		return () => {
			offChats();
			offCurricula();
		};
	}, [notifyHub, nowMs, refreshChats, refreshCurricula]);

	if (rows === null) return null;

	const candidates: LatestItem[] = [
		...rows.map((row): LatestItem => ({
			kind: "chat",
			updatedAt: row.updatedAt,
			href: `/chat/${encodeURIComponent(row.id)}`,
			row,
		})),
		...curricula.map((item): LatestItem => ({
			kind: "curriculum",
			updatedAt: item.updatedAt,
			href: `/curricula/${encodeURIComponent(item.id)}`,
			item,
		})),
	].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

	const last = candidates[0] ?? null;
	const hello = partOfDay(new Date(now));
	const heading = greetingOverride ?? (last ? `${hello}.` : VOICE.home.firstGreeting);
	const centered = !last;

	// Quiet revisit cue: structural gaps always surface; timed Cepeda revisits surface only when Spaced revisits is ON.
	const revisitCandidate = (() => {
		for (const item of curricula) {
			if (item.status === "draft") continue;
			if (item.nextRevisitUnit?.isStructuralGap) {
				return { curriculum: item, unit: item.nextRevisitUnit };
			}
		}
		if (spacedRevisits) {
			for (const item of curricula) {
				if (item.status === "draft") continue;
				if ((item.timedRevisitDueCount ?? 0) > 0 && item.nextRevisitUnit) {
					return { curriculum: item, unit: item.nextRevisitUnit };
				}
			}
		}
		return null;
	})();

	return (
		<section
			aria-label="Welcome"
			className={
				centered
					? "pointer-events-auto mx-auto flex max-w-[540px] flex-col items-center text-center"
					: "pointer-events-auto max-w-[540px]"
			}
			data-testid="home-greeting"
		>
			<h1 className="lh-hero text-[var(--chalk)]">{heading}</h1>
			<p className="mt-3.5 lh-prose text-[calc(var(--lh-prose-size)*1.1)] leading-[1.55] tracking-normal text-[var(--chalk-soft)]">
				{last
					? last.kind === "curriculum"
						? whereWeWereCurriculum(last.item, now)
						: whereWeWereChat(last.row, now)
					: needsSetup
						? "One board for curricula, lessons, practice, and your Sky."
						: VOICE.home.firstPrompt}
			</p>
			{last ? (
				<div className="mt-5 flex flex-col items-start gap-3">
					<Button asChild variant="ink" size="board">
						<Link
							href={last.href}
							data-pick-back-up=""
							onClick={notifyNavigationPending}
						>
							{VOICE.home.pickBackUp} <Kbd className={cn("max-sm:hidden transition-opacity", !showEnterCue && "opacity-0")}>Enter</Kbd>
						</Link>
					</Button>
					{revisitCandidate ? (
						<Link
							href={`/curricula/${encodeURIComponent(revisitCandidate.curriculum.id)}?unit=${encodeURIComponent(revisitCandidate.unit.id)}`}
							onClick={notifyNavigationPending}
							data-testid="home-revisit-cue"
							className="inline-flex max-w-full items-center gap-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
						>
							<RotateCcwIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
							<span className="truncate">
								Worth a quick revisit:{" "}
								<b className="font-medium text-[var(--chalk-soft)]">
									<ClassroomText variant="inline">{revisitCandidate.unit.title}</ClassroomText>
								</b>{" "}
								in <ClassroomText variant="inline">{revisitCandidate.curriculum.title}</ClassroomText>
							</span>
						</Link>
					) : null}
				</div>
			) : needsSetup && onOpenSetup ? (
				<div className="mt-6 flex flex-col items-center gap-5" data-testid="home-welcome-setup">
					<Button type="button" variant="ink" size="board" onClick={onOpenSetup} data-testid="home-setup-cta">
						Set up your teacher
					</Button>
					{onPickStarter && (
						<div className="flex flex-wrap items-center justify-center gap-2" data-testid="home-welcome-starters">
							{FIRST_TOPIC_STARTERS.map((starter) => (
								<button
									key={starter.label}
									type="button"
									onClick={() => onPickStarter(starter.kind, starter.prompt)}
									className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/80 px-3.5 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--chalk)]"
								>
									<BookOpenIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
									<span>{starter.label}</span>
								</button>
							))}
						</div>
					)}
				</div>
			) : (
				<div className="mt-6 flex flex-col items-center gap-3" data-testid="home-welcome-starters">
					<div className="flex flex-wrap items-center justify-center gap-2">
						{FIRST_TOPIC_STARTERS.map((starter) => (
							<button
								key={starter.label}
								type="button"
								onClick={() => onPickStarter?.(starter.kind, starter.prompt)}
								className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/80 px-3.5 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--chalk)]"
							>
								<BookOpenIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
								<span>{starter.label}</span>
							</button>
						))}
					</div>
					<Link
						href="/knowledge"
						onClick={notifyNavigationPending}
						className="inline-flex items-center gap-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
					>
						<SparklesIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
						<span>Or seed Your Sky from notes</span>
						<ArrowRightIcon aria-hidden="true" className="size-3" />
					</Link>
				</div>
			)}
		</section>
	);
}
