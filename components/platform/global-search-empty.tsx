"use client";

import { BookOpenIcon, ClockIcon, FlagIcon, SearchIcon, SettingsIcon, TargetIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { BrandMark } from "@/components/lh-mark";
import { CurriculaPathIcon, KnowledgeConstellationIcon } from "@/components/room-rail";
import {
	GLOBAL_SEARCH_LISTBOX_ID,
	TARGET_LABELS,
	globalSearchOptionId,
	useGlobalSearchContext,
} from "./global-search-state";

function roomLabelForPath(pathname: string, kind?: string): string {
	if (kind === "practice") return "Practice";
	if (kind === "curriculum") return "Curriculum";
	if (pathname === "/") return "Home";
	if (pathname.startsWith("/knowledge")) return "Your Sky";
	if (pathname === "/chat/new") return "New session";
	if (pathname.startsWith("/chat/")) return "Lesson";
	if (pathname.startsWith("/curricula")) return "Curriculum";
	if (pathname.startsWith("/settings")) return "Settings";
	if (pathname.startsWith("/plugins/")) return "Room";
	return "Page";
}

function RoomPathIcon({ pathname, kind }: { pathname: string; kind?: string }) {
	if (kind === "practice") return <TargetIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
	if (kind === "curriculum") return <CurriculaPathIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (pathname === "/") return <BrandMark className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (pathname.startsWith("/curricula")) return <CurriculaPathIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (pathname.startsWith("/knowledge")) return <KnowledgeConstellationIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (pathname.startsWith("/settings")) return <SettingsIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
	if (pathname.startsWith("/plugins/")) return <FlagIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
	return <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
}

export function GlobalSearchEmpty() {
	const { state, actions, meta } = useGlobalSearchContext();
	if (state.error) {
		return (
			<div className="flex flex-1 items-center justify-center px-6 py-10">
				<p role="alert" className="text-center font-ui text-sm text-[var(--miss)]">
					{state.error}
				</p>
			</div>
		);
	}
	if (state.isSearching) {
		return (
			<div
				role="status"
				data-testid="global-search-loading"
				className="flex flex-1 items-center justify-center gap-2 px-6 py-10 font-ui text-sm text-[var(--dust)]"
			>
				<BrailleSpinner decorative className="text-[var(--ink)]" />
				<span>Searching across your workspace…</span>
			</div>
		);
	}
	if (state.isZeroQuery) {
		const visitedOffset = state.recentVisited.length;
		const hasAnyRecent = state.recentVisited.length > 0 || state.dedupedRecentRooms.length > 0;
		const roomKindByPath = new Map(state.recentRooms.map((r) => [r.href, r.kind] as const));
		return (
			<div
				ref={meta.listRef}
				id={GLOBAL_SEARCH_LISTBOX_ID}
				role="listbox"
				aria-label="Recent pages and rooms"
				className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5"
			>
				{state.recentVisited.length > 0 && (
					<section
						role="group"
						aria-label="Recently visited"
						data-testid="global-search-recent-visited"
					>
						<div id="global-search-visited-heading" className="px-3 pb-1 font-ui text-xs font-medium text-[var(--dust)]">
							Recently visited
						</div>
						<div className="space-y-0.5">
							{state.recentVisited.map((entry, i) => {
								const active = state.activeIndex === i;
								const knownKind = roomKindByPath.get(entry.pathname) ?? roomKindByPath.get(entry.href);
								return (
									<button
										key={entry.key}
										id={globalSearchOptionId(i)}
										type="button"
										role="option"
										aria-selected={active}
										data-search-idx={i}
										data-testid={`global-search-visited-${i}`}
										onMouseEnter={() => actions.setActiveIndex(i)}
										onClick={() => actions.openHref(entry.href)}
										className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
											active
												? "bg-[var(--ink-wash)] text-[var(--chalk)]"
												: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
										}`}
									>
										<RoomPathIcon pathname={entry.pathname} kind={knownKind} />
										<span className="min-w-0 flex-1 truncate font-ui text-sm font-medium">
											<ClassroomText variant="inline">{entry.title}</ClassroomText>
										</span>
										<span className="shrink-0 font-ui text-xs text-[var(--dust)]">
											{roomLabelForPath(entry.pathname, knownKind)}
										</span>
									</button>
								);
							})}
						</div>
					</section>
				)}
				{state.dedupedRecentRooms.length > 0 ? (
					<section
						role="group"
						aria-label="Recent rooms"
						data-testid="global-search-recent"
					>
						<div
							id="global-search-recent-heading"
							className="flex items-center gap-1.5 px-3 pb-1 pt-1 font-ui text-xs font-medium text-[var(--dust)]"
						>
							<ClockIcon aria-hidden="true" className="size-3.5" />
							<span>Recent rooms</span>
						</div>
						<div className="space-y-0.5">
							{state.dedupedRecentRooms.map((room, idx) => {
								const i = visitedOffset + idx;
								const active = state.activeIndex === i;
								return (
									<button
										key={room.id}
										id={globalSearchOptionId(i)}
										type="button"
										role="option"
										aria-selected={active}
										data-search-idx={i}
										data-testid={`global-search-recent-${room.id}`}
										onMouseEnter={() => actions.setActiveIndex(i)}
										onClick={() => actions.openHref(room.href)}
										className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
											active
												? "bg-[var(--ink-wash)] text-[var(--chalk)]"
												: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
										}`}
									>
										{room.kind === "curriculum" ? (
											<CurriculaPathIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />
										) : room.kind === "practice" ? (
											<TargetIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />
										) : (
											<BookOpenIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />
										)}
										<span className="min-w-0 flex-1 truncate font-ui text-sm font-medium">
											<ClassroomText variant="inline">{room.title}</ClassroomText>
										</span>
										<span className="shrink-0 font-ui text-xs text-[var(--dust)]">
											{room.kind === "curriculum"
												? "Curriculum"
												: room.kind === "practice"
													? "Practice"
													: "Lesson"}
										</span>
									</button>
								);
							})}
						</div>
					</section>
				) : !hasAnyRecent ? (
					<div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
						<SearchIcon aria-hidden="true" className="size-5 text-[var(--dust)] opacity-60" />
						<p className="max-w-md font-ui text-sm text-[var(--chalk-soft)]">
							Search every star in Your Sky, past lesson passages, and side-question notes in one place.
						</p>
						<p className="font-ui text-xs text-[var(--dust)]">
							Try a concept name, a formula, or a rough phrase you remember from a session.
						</p>
					</div>
				) : null}
			</div>
		);
	}
	return (
		<div
			className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-10 text-center"
			data-testid="global-search-empty"
		>
			<p className="font-ui text-sm text-[var(--chalk-soft)]">
				No matches for “{state.query.trim()}”{state.scope !== "all" ? ` in ${TARGET_LABELS[state.scope]}` : ""}.
			</p>
			{!state.degraded && !(state.scope !== "all" && state.allTotalCount > 0) && (
				<p className="max-w-md font-ui text-xs text-[var(--dust)]">
					Try fewer words, switch tabs, or press Esc to ask your teacher directly.
				</p>
			)}
			{state.degraded && (
				<p data-testid="global-search-degraded-empty-hint" className="max-w-md font-ui text-xs text-[var(--dust)]">
					Meaning search is unavailable right now — searching local keywords only. Try a word from the title or passage.
				</p>
			)}
			{state.scope !== "all" && state.allTotalCount > 0 && (
				<button
					type="button"
					data-testid="global-search-show-all-sections"
					onClick={(e) => {
						blurAfterPointerClick(e);
						actions.setScope("all");
					}}
					className="mt-1 cursor-pointer font-ui text-xs font-medium text-[var(--ink)] hover:underline"
				>
					Show {state.allTotalCount} {state.allTotalCount === 1 ? "match" : "matches"} across all sections
				</button>
			)}
		</div>
	);
}
