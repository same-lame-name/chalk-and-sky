"use client";

import { Fragment, type ReactNode } from "react";
import {
	AlertTriangleIcon,
	ArrowDownIcon,
	ArrowRightIcon,
	ArrowUpIcon,
	CornerDownLeftIcon,
	FileTextIcon,
	MessageSquareTextIcon,
	RotateCwIcon,
	StickyNoteIcon,
	WifiOffIcon,
} from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { hasInlineFormatting, splitInlineMath } from "@/components/inline-math-text";
import { CurriculaPathIcon, KnowledgeConstellationIcon } from "@/components/room-rail";
import { Hint } from "@/components/ui/hint";
import { Kbd } from "@/components/ui/kbd";
import type { EnquiryHit, EnquiryTarget } from "@/src/core";
import { GlobalSearchEmpty } from "./global-search-empty";
import {
	GLOBAL_SEARCH_LISTBOX_ID,
	SCOPE_OPTIONS,
	TARGET_LABELS,
	TARGET_ORDER,
	globalSearchOptionId,
	sanitizeUnmatchedMathDelimiters,
	splitHighlightSegments,
	useGlobalSearchContext,
} from "./global-search-state";

export { GlobalSearchEmpty };

function EnquiryTargetIcon({ target }: { target: EnquiryTarget }) {
	if (target === "curriculum") return <CurriculaPathIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (target === "material") return <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--ink)] opacity-80" />;
	if (target === "sky") return <KnowledgeConstellationIcon className="size-4 shrink-0 text-[var(--ink)] opacity-85" />;
	if (target === "side_note") return <StickyNoteIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
	return <MessageSquareTextIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />;
}

/**
 * Math-safe highlighted snippet renderer:
 * - Math segments (`$...$`, `\(...\)`) render verbatim via `<ClassroomText variant="inline">` (never corrupting KaTeX).
 * - Plain non-markdown segments wrap matched query tokens in `<mark>`.
 * - Inline markdown segments render cleanly via `<ClassroomText variant="inline">`.
 */
export function HighlightedClassroomText({ text, query }: { text: string; query: string }) {
	if (!text) return null;
	const safeText = sanitizeUnmatchedMathDelimiters(text);
	if (!query.trim()) return <ClassroomText variant="inline">{safeText}</ClassroomText>;
	const segments = splitInlineMath(safeText);
	return (
		<>
			{segments.map((seg, segIdx) => {
				if (seg.type === "math") {
					return (
						<ClassroomText key={`m-${segIdx}`} variant="inline">
							{`\\(${seg.value}\\)`}
						</ClassroomText>
					);
				}
				if (hasInlineFormatting(seg.value)) {
					return (
						<ClassroomText key={`f-${segIdx}`} variant="inline">
							{seg.value}
						</ClassroomText>
					);
				}
				const runs = splitHighlightSegments(seg.value, query);
				return (
					<Fragment key={`t-${segIdx}`}>
						{runs.map((run, runIdx) =>
							run.hit ? (
								<mark
									key={runIdx}
									className="rounded-[2px] bg-[var(--ink-wash)] px-0.5 font-medium text-[var(--chalk)]"
								>
									{run.text}
								</mark>
							) : (
								<Fragment key={runIdx}>{run.text}</Fragment>
							),
						)}
					</Fragment>
				);
			})}
		</>
	);
}

export { HighlightedClassroomText as HighlightedSnippet };

export function GlobalSearchFilters() {
	const { state, actions } = useGlobalSearchContext();
	if (!state.query.trim()) return null;

	const failedLabel =
		state.failedTargets.length > 0
			? `Couldn't search ${state.failedTargets.map((t) => TARGET_LABELS[t]).join(", ")} — showing other matches`
			: null;

	return (
		<div
			className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)]/70 bg-[var(--board)]/45 px-4 py-2"
			role="tablist"
			aria-label="Filter search results"
			onKeyDown={(e) => {
				const idx = SCOPE_OPTIONS.findIndex((o) => o.id === state.scope);
				if (idx < 0) return;
				let nextIdx: number | null = null;
				if (e.key === "ArrowRight") nextIdx = (idx + 1) % SCOPE_OPTIONS.length;
				else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + SCOPE_OPTIONS.length) % SCOPE_OPTIONS.length;
				else if (e.key === "Home") nextIdx = 0;
				else if (e.key === "End") nextIdx = SCOPE_OPTIONS.length - 1;
				if (nextIdx === null) return;
				e.preventDefault();
				const nextOpt = SCOPE_OPTIONS[nextIdx]!;
				actions.setScope(nextOpt.id);
				e.currentTarget
					.querySelector<HTMLButtonElement>(`[data-testid="global-search-scope-${nextOpt.id}"]`)
					?.focus();
			}}
		>
			<div className="flex flex-wrap items-center gap-1">
				{SCOPE_OPTIONS.map((opt) => {
					const active = state.scope === opt.id;
					const count = opt.id === "all" ? state.allTotalCount : state.countsByTarget[opt.id];
					return (
						<button
							key={opt.id}
							type="button"
							role="tab"
							aria-selected={active}
							tabIndex={active ? 0 : -1}
							data-testid={`global-search-scope-${opt.id}`}
							onClick={(e) => {
								blurAfterPointerClick(e);
								actions.setScope(opt.id);
							}}
							className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 font-ui text-xs font-medium transition-colors ${
								active
									? "bg-[var(--ink-wash)] text-[var(--ink)]"
									: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
							}`}
						>
							<span>{opt.label}</span>
							{count > 0 && <span className="tabular-nums opacity-75">{count}</span>}
						</button>
					);
				})}
			</div>
			<div className="flex flex-wrap items-center gap-1.5">
				{failedLabel && (
					<span
						role="status"
						data-testid="global-search-partial-badge"
						className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)] px-2.5 py-0.5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]"
					>
						<AlertTriangleIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--caution)]" />
						<span>{failedLabel}</span>
					</span>
				)}
				{state.semanticUsed && state.hits.length > 0 ? (
					<span
						className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ink)]/30 bg-[var(--ink-wash)] px-2.5 py-0.5 font-ui text-[length:var(--lh-ui-micro)] font-medium text-[var(--ink)]"
						data-testid="global-search-semantic-badge"
					>
						<KnowledgeConstellationIcon className="size-3" />
						<span>Meaning + keyword</span>
					</span>
				) : state.degraded ? (
					<span
						role="status"
						className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board)] px-2.5 py-0.5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]"
						data-testid="global-search-degraded-badge"
					>
						<Hint
							label="Meaning search didn't respond in time — showing local keyword matches."
							side="bottom"
						>
							<span className="inline-flex items-center gap-1">
								<WifiOffIcon aria-hidden="true" className="size-3 shrink-0" />
								<span>Keyword only</span>
							</span>
						</Hint>
						<span aria-hidden="true" className="opacity-45">·</span>
						<button
							type="button"
							disabled={state.loading}
							onClick={(e) => {
								blurAfterPointerClick(e);
								actions.retrySemantic();
							}}
							data-testid="global-search-retry-semantic"
							className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--ink)] transition-opacity hover:underline disabled:cursor-default disabled:opacity-45"
						>
							{state.loading ? (
								<BrailleSpinner decorative className="size-3 text-[var(--ink)]" />
							) : (
								<RotateCwIcon aria-hidden="true" className="size-3" />
							)}
							<span>Retry</span>
						</button>
					</span>
				) : null}
			</div>
		</div>
	);
}

export function GlobalSearchGroup({
	target,
	totalInGroup,
	shownInGroup,
	children,
}: {
	target: EnquiryTarget;
	totalInGroup: number;
	shownInGroup: number;
	children: ReactNode;
}) {
	const { state, actions } = useGlobalSearchContext();
	const hasMoreInGroup = state.scope === "all" && totalInGroup > shownInGroup;
	const headingId = `global-search-group-heading-${target}`;
	return (
		<section
			role="group"
			aria-labelledby={headingId}
			className="py-2 first:pt-1"
			data-testid={`global-search-group-${target}`}
		>
			<div className="flex items-center justify-between gap-2 px-3 pb-1.5">
				<span id={headingId} className="font-ui text-xs font-medium text-[var(--dust)]">
					{TARGET_LABELS[target]}
				</span>
				{hasMoreInGroup && (
					<button
						type="button"
						onClick={(e) => {
							blurAfterPointerClick(e);
							actions.setScope(target);
						}}
						data-testid={`global-search-show-all-${target}`}
						className="inline-flex cursor-pointer items-center gap-1 font-ui text-xs font-medium text-[var(--ink)] hover:underline"
					>
						<span>Show all {totalInGroup}</span>
						<ArrowRightIcon aria-hidden="true" className="size-3" />
					</button>
				)}
			</div>
			<div className="space-y-0.5">{children}</div>
		</section>
	);
}

export function GlobalSearchItem({ hit, index }: { hit: EnquiryHit; index: number }) {
	const { state, actions } = useGlobalSearchContext();
	const active = state.activeIndex === index;
	return (
		<button
			id={globalSearchOptionId(index)}
			type="button"
			role="option"
			aria-selected={active}
			data-search-idx={index}
			data-testid={`global-search-hit-${hit.target}`}
			onMouseEnter={() => actions.setActiveIndex(index)}
			onClick={() => actions.selectHit(hit)}
			className={`flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
				active
					? "bg-[var(--ink-wash)] text-[var(--chalk)]"
					: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
			}`}
		>
			<span className="mt-0.5">
				<EnquiryTargetIcon target={hit.target} />
			</span>
			<span className="min-w-0 flex-1">
				<span className="flex items-baseline justify-between gap-2">
					<span className="truncate font-ui text-sm font-medium text-[var(--chalk)]">
						<HighlightedClassroomText text={hit.title} query={state.query} />
					</span>
					{hit.matchKind === "semantic" && (
						<span className="shrink-0 rounded-md bg-[color-mix(in_oklab,var(--ink)_12%,transparent)] px-1.5 py-0.5 font-ui text-[length:var(--lh-ui-micro)] font-medium text-[var(--ink)]">
							by meaning
						</span>
					)}
				</span>
				{hit.snippet && (
					<span className="mt-0.5 line-clamp-2 block font-ui text-xs leading-relaxed text-[var(--dust)]">
						<HighlightedClassroomText text={hit.snippet} query={state.query} />
					</span>
				)}
			</span>
			{active && (
				<CornerDownLeftIcon aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-[var(--ink)] opacity-80" />
			)}
		</button>
	);
}

export function GlobalSearchResultsBody() {
	const { state, actions, meta } = useGlobalSearchContext();
	// Stale-while-revalidate: keep previous results visible (softly dimmed) during re-fetch;
	// only fall back to <GlobalSearchEmpty /> when there are zero results to display.
	if (state.error || state.isZeroQuery || state.visibleHits.length === 0) return <GlobalSearchEmpty />;
	const targetsToRender = state.scope === "all" ? TARGET_ORDER : [state.scope];
	let cursor = 0;
	const revalidating = state.isSearching && !state.loadingMore;
	return (
		<div
			ref={meta.listRef}
			id={GLOBAL_SEARCH_LISTBOX_ID}
			data-revalidating={revalidating ? "true" : undefined}
			className={`min-h-0 flex-1 overflow-y-auto px-3 py-2 transition-opacity duration-150 ${revalidating ? "opacity-65" : "opacity-100"}`}
			role="listbox"
			aria-label="Search results"
		>
			{targetsToRender.map((target) => {
				const groupHits = state.visibleHits.filter((h) => h.target === target);
				if (groupHits.length === 0) return null;
				const startIndex = cursor;
				cursor += groupHits.length;
				return (
					<GlobalSearchGroup
						key={target}
						target={target}
						totalInGroup={state.countsByTarget[target]}
						shownInGroup={groupHits.length}
					>
						{groupHits.map((hit, i) => (
							<GlobalSearchItem key={`${hit.target}:${hit.entityId}`} hit={hit} index={startIndex + i} />
						))}
					</GlobalSearchGroup>
				);
			})}
			{state.hasMore && (
				<div className="flex justify-center pt-2 pb-1">
					<button
						type="button"
						disabled={state.loadingMore}
						data-testid="global-search-load-more"
						onClick={(e) => {
							blurAfterPointerClick(e);
							actions.loadMore();
						}}
						className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--board)] px-3.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] disabled:opacity-55"
					>
						{state.loadingMore && <BrailleSpinner decorative className="size-3.5 text-[var(--ink)]" />}
						<span>
							{state.loadingMore
								? "Loading more results…"
								: `Load more results (${state.remainingCount} more)`}
						</span>
					</button>
				</div>
			)}
		</div>
	);
}

export function GlobalSearchFooter() {
	const { state } = useGlobalSearchContext();
	const scopeTotal = state.scope === "all" ? state.allTotalCount : state.countsByTarget[state.scope];
	const countSummary =
		state.visibleHits.length < scopeTotal
			? `Showing ${state.visibleHits.length} of ${scopeTotal} matches`
			: `${state.visibleHits.length} ${state.visibleHits.length === 1 ? "match" : "matches"}`;

	return (
		<div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] bg-[var(--board)]/45 px-4 py-2 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]">
			<span className="flex items-center gap-3">
				<span className="inline-flex items-center gap-1">
					<Kbd className="inline-flex size-4.5 items-center justify-center p-0"><ArrowUpIcon aria-hidden="true" className="size-2.5" /></Kbd>
					<Kbd className="inline-flex size-4.5 items-center justify-center p-0"><ArrowDownIcon aria-hidden="true" className="size-2.5" /></Kbd>
					<span className="ml-0.5">Navigate</span>
				</span>
				<span className="inline-flex items-center gap-1">
					<Kbd className="inline-flex h-4.5 items-center px-1"><CornerDownLeftIcon aria-hidden="true" className="size-2.5" /></Kbd>
					<span>Open</span>
				</span>
				<span className="inline-flex items-center gap-1">
					<Kbd className="h-4.5 px-1 text-[length:var(--lh-ui-micro)]">Esc</Kbd>
					<span>Close</span>
				</span>
			</span>
			{state.query.trim() && !state.isSearching && !state.error && (
				<span data-testid="global-search-count-summary" className="tabular-nums">
					{countSummary}
				</span>
			)}
		</div>
	);
}
