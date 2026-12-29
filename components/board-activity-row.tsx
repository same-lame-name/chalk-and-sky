"use client";

import {
	createContext,
	use,
	useCallback,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { ChevronRightIcon, CircleAlertIcon, LockIcon, SquareIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { Hint } from "@/components/ui/hint";
import { StableLabel } from "@/components/ui/stable-label";
import { cn } from "@/lib/utils";
import { THINKING_PHRASES } from "@/src/core";

/**
 * UNIFIED TIER 3 CLASSROOM ACTIVITY ATOM (`<BoardActivityRow />`)
 * Initiative 19 — The Chronological Utterance & Transcript Activity Contract.
 *
 * Single shared primitive for every non-prose backstage / activity record on the
 * transcript: thinking runs, Sky/file lookups, `pdf`/`research` arrival briefs,
 * retry/failure/abort notes, collapsed plugin worker results, and the inline
 * turn frontier spinner.
 *
 * Visual & portability invariants:
 *   1. Upright `--font-ui` (`Google Sans`), `--dust` (>= 4.5:1 AA), bounded fluid
 *      `--lh-size-activity`, zero `(...)` parentheses.
 *   2. 3-zone flex row (`w-4 shrink-0` glyph · `min-w-0 flex-1 truncate` label ·
 *      `shrink-0` tabular metadata / action) guaranteeing 0.00px single-line height
 *      parity across `active <-> sealed <-> expandable` at 320px–4K & 100%–200% zoom.
 *   3. Pointer-aware `min-h-[var(--lh-activity-row-min-h)]` (`2rem` fine desktop,
 *      `2.75rem` `@media (pointer: coarse)` — never fixed `h-8` pixel locks).
 *   4. Smooth `<DisclosureMotion unmountWhenClosed>` (never native `<details>`),
 *      `data-transcript-anchor=""` for Initiative 18 pre-paint anchor locking, and
 *      session-scoped disclosure persistence across `c_... -> serverId` syncs.
 */

// ─── Session-Scoped Disclosure State Persistence ─────────────────────────────

const ActivityDisclosureContext = createContext<Map<string, boolean> | null>(null);

/**
 * Provides a session-scoped `Map<string, boolean>` so expanded `<BoardActivityRow />`
 * drawers (thinking traces, PDF/research briefs, plugin worker details) stay open
 * when optimistic `c_...` message IDs reconcile to canonical server IDs.
 */
export function ActivityDisclosureProvider({ children }: { children: ReactNode }) {
	const storeRef = useRef<Map<string, boolean> | null>(null);
	if (storeRef.current === null) {
		storeRef.current = new Map<string, boolean>();
	}
	return (
		<ActivityDisclosureContext value={storeRef.current}>
			{children}
		</ActivityDisclosureContext>
	);
}

/** Read/write persisted disclosure state keyed by durable `disclosureKey` (falls back to local state). */
export function useActivityDisclosure(
	disclosureKey: string | undefined,
	defaultOpen = false,
): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
	const store = use(ActivityDisclosureContext);
	const [open, setOpenState] = useState<boolean>(() => {
		if (disclosureKey && store?.has(disclosureKey)) {
			return store.get(disclosureKey)!;
		}
		return defaultOpen;
	});

	const setOpen = useCallback(
		(next: boolean | ((prev: boolean) => boolean)) => {
			setOpenState((prev) => {
				const resolved = typeof next === "function" ? next(prev) : next;
				if (disclosureKey && store) {
					store.set(disclosureKey, resolved);
				}
				return resolved;
			});
		},
		[disclosureKey, store],
	);

	return [open, setOpen];
}

// ─── Proximity Grouping Wrapper ──────────────────────────────────────────────

/** Tightly stacks consecutive Tier 3 rows at `--lh-gap-activity-group` (`0.25rem`). */
export function BoardActivityGroup({
	children,
	className,
	testId,
}: {
	children: ReactNode;
	className?: string;
	testId?: string;
}) {
	return (
		<div
			data-testid={testId}
			data-board-activity-group=""
			className={cn("flex w-full flex-col gap-[var(--lh-gap-activity-group)]", className)}
		>
			{children}
		</div>
	);
}

/**
 * Shared subordinate drawer container for every backstage / reference curtain drop
 * (Thinking traces, PDF/Research briefs, "Where you stand", "From your Sky",
 * collapsed plugin worker output). Uses `.lh-drawer-prose` so Teacher-font prose
 * and Markdown headings scale proportionally off Reading Size while staying calmly
 * subordinate to active board prose.
 */
export function BoardActivityDrawer({
	children,
	variant = "card",
	className,
	testId,
}: {
	children: ReactNode;
	variant?: "card" | "editorial";
	className?: string;
	testId?: string;
}) {
	return (
		<div
			data-testid={testId}
			data-board-activity-drawer=""
			data-drawer-variant={variant}
			className={cn(
				"lh-drawer-prose",
				variant === "editorial"
					? "border-l-2 border-[var(--line)] pl-3.5 py-1 text-[var(--dust)]"
					: "rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/65 px-4 py-3 text-[var(--chalk-soft)]",
				className,
			)}
		>
			{children}
		</div>
	);
}

/**
 * Quiet locked-notes surface rendered inside an expanded multi-step activity
 * drawer while an active question check is still open. Shares the exact width
 * and hairline border language of `BoardActivityDrawer` without dashed borders
 * so unlocking into full notes feels continuous.
 */
export function BoardActivitySealedDrawer({
	label = THINKING_PHRASES.sealedDrawerNote,
	className,
	testId = "board-activity-sealed-drawer",
}: {
	label?: string;
	className?: string;
	testId?: string;
}) {
	return (
		<div
			data-testid={testId}
			data-board-activity-sealed-drawer=""
			className={cn(
				"flex w-full items-center gap-2 rounded-xl border border-[var(--line)]/75 bg-[var(--board-raised)]/40 px-3.5 py-2.5 font-ui text-[length:var(--lh-size-activity)] leading-[1.4] text-[var(--dust)]",
				className,
			)}
		>
			<LockIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust-faint)]" />
			<span>{label}</span>
		</div>
	);
}

/**
 * Quiet vertical-rail step list inside an expanded `ActivityRunBlock` drawer,
 * replacing unstyled HTML bullet discs with an authored classroom trace rail.
 */
export function BoardActivityStepList({
	items,
	className,
}: {
	items: readonly string[];
	className?: string;
}) {
	if (items.length === 0) return null;
	return (
		<ol
			data-testid="board-activity-step-list"
			className={cn(
				"space-y-1 border-s border-[var(--line)] ps-3 font-ui text-[length:var(--lh-size-activity)] leading-[1.4] text-[var(--dust)]",
				className,
			)}
		>
			{items.map((item, idx) => (
				<li key={`${idx}-${item}`}>{item}</li>
			))}
		</ol>
	);
}

// ─── Unified Activity Row ────────────────────────────────────────────────────

export type BoardActivityState =
	| "active"
	| "expandable"
	| "sealed"
	| "note"
	| "aborted"
	| "error";

export interface BoardActivityRowProps {
	state: BoardActivityState;
	/** Primary single-line classroom label (plain strings shimmer when `state === "active"`). */
	label: ReactNode;
	/** Screen-reader live label while `state === "active"`. */
	ariaLabel?: string;
	/** Optional trailing tabular metadata (e.g. `"5 pages"`, `"4 sources"`, `"12s"`). */
	meta?: ReactNode;
	/** Optional trailing upright UI status note (e.g. `"unlocks after this problem"`),
	 *  kept strictly distinct from `.lh-data` monospace tabular `meta` counters. */
	statusNote?: ReactNode;
	/** Optional trailing action control rendered as a sibling (never nested inside the toggle button). */
	action?: ReactNode;
	/** Optional classroom tooltip hint (e.g. sealed spoiler unlock message or plugin status). */
	hint?: string;
	/** Optional custom leading glyph override (kept inside the fixed `w-4` Zone 1 slot). */
	icon?: ReactNode;
	/** Durable key preserving open/closed state across `c_... -> serverId` reconciliation. */
	disclosureKey?: string;
	/** Initial open state when uncontrolled. */
	defaultOpen?: boolean;
	/** Optional controlled open state. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Optional drawer content revealed via `<DisclosureMotion>`. */
	children?: ReactNode;
	/** Unmount drawer children when collapsed (default `true` for thinking traces;
	 *  set `false` for worker briefs & plugin renderers that need find-in-page or
	 *  mounted lifecycle inside `grid-rows-[0fr]` + `inert`). */
	unmountWhenClosed?: boolean;
	/** Convenience stop action for cancellable active workers. */
	onStop?: () => void;
	stopBusy?: boolean;
	stopFailed?: boolean;
	stopAriaLabel?: string;
	stopTestId?: string;
	testId?: string;
	buttonTestId?: string;
	className?: string;
	bodyClassName?: string;
}

const ROW_BASE_CLASS =
	"flex w-full min-w-0 flex-1 flex-nowrap items-center gap-2 min-h-[var(--lh-activity-row-min-h)] py-1 font-ui text-[length:var(--lh-size-activity)] leading-[1.4] not-italic text-[var(--dust)]";

export function BoardActivityRow({
	state,
	label,
	ariaLabel = "Working",
	meta,
	statusNote,
	action,
	hint,
	icon,
	disclosureKey,
	defaultOpen = false,
	open: controlledOpen,
	onOpenChange,
	children,
	unmountWhenClosed = true,
	onStop,
	stopBusy = false,
	stopFailed = false,
	stopAriaLabel,
	stopTestId = "board-activity-stop",
	testId = "board-activity-row",
	buttonTestId,
	className,
	bodyClassName,
}: BoardActivityRowProps) {
	const [uncontrolledOpen, setUncontrolledOpen] = useActivityDisclosure(disclosureKey, defaultOpen);
	const isOpen = controlledOpen ?? uncontrolledOpen;
	const toggleOpen = () => {
		const next = !isOpen;
		if (controlledOpen === undefined) setUncontrolledOpen(next);
		onOpenChange?.(next);
	};

	const isExpandable = (state === "expandable" || state === "error") && children !== undefined;

	const leadingGlyph = icon ?? (
		state === "active" ? (
			<BrailleSpinner decorative label={ariaLabel} className="text-[var(--dust)]" />
		) : isExpandable ? (
			<ChevronRightIcon
				aria-hidden="true"
				className={cn(
					"size-3.5",
					state === "error" ? "text-[var(--miss)]" : "text-[var(--dust)]",
					DISCLOSURE_CHEVRON_CLASS,
					isOpen && "rotate-90",
				)}
			/>
		) : state === "error" ? (
			<CircleAlertIcon aria-hidden="true" className="size-3.5 text-[var(--miss)]" />
		) : state === "sealed" ? (
			<LockIcon aria-hidden="true" className="size-3 text-[var(--dust-faint)]" />
		) : (
			<span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--dust)]/55" />
		)
	);

	const isActive = state === "active";
	const summaryContent =
		isActive ? (
			<span role="status" aria-live="polite" aria-atomic="true" className="min-w-0 flex-1 truncate">
				{typeof label === "string" ? (
					<Shimmer
						as="span"
						duration={1.4}
						className="block max-w-full truncate font-ui text-[length:var(--lh-size-activity)] leading-[1.4] not-italic"
					>
						{label}
					</Shimmer>
				) : (
					label
				)}
			</span>
		) : (
			<span className="min-w-0 truncate">{label}</span>
		);

	const metaNode =
		meta !== undefined && meta !== null && meta !== "" ? (
			<span
				data-testid="board-activity-meta"
				className="lh-data inline-flex shrink-0 items-center text-xs leading-none tabular-nums text-[var(--dust-faint)]"
			>
				{meta}
			</span>
		) : null;

	const statusNoteNode =
		statusNote !== undefined && statusNote !== null && statusNote !== "" ? (
			<span
				data-testid="board-activity-status-note"
				className="inline-flex shrink-0 items-center font-ui text-xs leading-none text-[var(--dust-faint)]"
			>
				{statusNote}
			</span>
		) : null;

	const rightCluster =
		statusNoteNode || metaNode ? (
			<span
				className={cn(
					"inline-flex shrink-0 items-center gap-2 tabular-nums",
					isActive ? "ml-auto" : "ms-1.5",
				)}
			>
				{statusNoteNode}
				{metaNode}
			</span>
		) : null;

	const stopControl = onStop ? (
		<button
			type="button"
			data-testid={stopTestId}
			disabled={stopBusy}
			onClick={(e) => {
				blurAfterPointerClick(e);
				onStop();
			}}
			aria-label={stopAriaLabel ?? (typeof label === "string" ? `Stop: ${label}` : "Stop")}
			className="inline-flex min-h-7 shrink-0 touch-manipulation cursor-pointer items-center gap-1 rounded-md px-2 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--miss)_12%,transparent)] hover:text-[var(--miss)] disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
		>
			<SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
			<StableLabel
				active={stopBusy ? "stopping" : stopFailed ? "failed" : "idle"}
				labels={{ idle: "Stop", stopping: "Stopping…", failed: "Retry stop" }}
			/>
		</button>
	) : null;

	const trailingZone =
		stopControl || action ? (
			<div className="inline-flex shrink-0 items-center gap-2">
				{stopControl}
				{action}
			</div>
		) : null;

	let headerRow: ReactNode;

	if (isExpandable) {
		const toggleButton = (
			<button
				type="button"
				data-testid={buttonTestId}
				aria-expanded={isOpen}
				onClick={(e) => {
					blurAfterPointerClick(e);
					toggleOpen();
				}}
				className={cn(
					ROW_BASE_CLASS,
					"group touch-manipulation cursor-pointer rounded-md ps-0.5 pe-2 text-start transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk-soft)]",
				)}
			>
				<span className="flex w-4 shrink-0 items-center justify-center">{leadingGlyph}</span>
				{summaryContent}
				{rightCluster}
			</button>
		);
		const wrappedToggle = hint ? <Hint label={hint}>{toggleButton}</Hint> : toggleButton;
		headerRow = trailingZone ? (
			<div className="flex w-full min-w-0 items-center gap-2">
				{wrappedToggle}
				{trailingZone}
			</div>
		) : (
			<div className="flex w-full min-w-0 items-center">{wrappedToggle}</div>
		);
	} else if (state === "sealed") {
		const sealedButton = (
			<button
				type="button"
				data-testid={buttonTestId}
				aria-disabled="true"
				onClick={(e) => {
					e.preventDefault();
					blurAfterPointerClick(e);
				}}
				className={cn(
					ROW_BASE_CLASS,
					"cursor-default rounded-md ps-0.5 pe-2 text-start",
				)}
			>
				<span className="flex w-4 shrink-0 items-center justify-center">{leadingGlyph}</span>
				{summaryContent}
				{rightCluster}
			</button>
		);
		headerRow = (
			<div className="flex w-full min-w-0 items-center gap-2">
				<Hint label={hint ?? THINKING_PHRASES.sealedTooltip}>{sealedButton}</Hint>
				{trailingZone}
			</div>
		);
	} else {
		const staticInner = (
			<div className={ROW_BASE_CLASS}>
				<span className="flex w-4 shrink-0 items-center justify-center">{leadingGlyph}</span>
				{summaryContent}
				{rightCluster}
			</div>
		);
		headerRow = (
			<div className="flex w-full min-w-0 items-center gap-2">
				{hint ? <Hint label={hint}>{staticInner}</Hint> : staticInner}
				{trailingZone}
			</div>
		);
	}

	return (
		<div
			data-testid={testId}
			data-board-activity-row=""
			data-activity-state={state}
			data-transcript-anchor=""
			className={cn("my-0 w-full [overflow-anchor:none]", className)}
		>
			{headerRow}
			{isExpandable && (
				<DisclosureMotion open={isOpen} unmountWhenClosed={unmountWhenClosed}>
					<div className={cn("mt-1.5 ps-6", bodyClassName)}>{children}</div>
				</DisclosureMotion>
			)}
		</div>
	);
}
