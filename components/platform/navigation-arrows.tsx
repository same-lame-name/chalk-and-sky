"use client";

import { ArrowLeftIcon, ArrowRightIcon, XIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { Hint } from "@/components/ui/hint";
import { useOptionalNavigationHistory } from "./navigation-history";

/**
 * Quiet universal Back / Forward controls mounted immediately beside
 * `<SidebarToggle />` across every room. Renders as 28x28px on fine pointers
 * and widens to 44x44px on coarse/touch pointers (`@media (pointer: coarse)`).
 */
export function NavigationArrows({ className = "" }: { className?: string }) {
	const nav = useOptionalNavigationHistory();
	if (!nav) return null;
	const { canGoBack, canGoForward, previousEntryTitle, nextEntryTitle, goBack, goForward } = nav;
	const backLabel = previousEntryTitle ? `Back to ${previousEntryTitle}` : "Back";
	const forwardLabel = nextEntryTitle ? `Forward to ${nextEntryTitle}` : "Forward";
	const btnBase =
		"lh-no-drag inline-flex h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors duration-150 hover:bg-[var(--board-raised)] hover:text-[var(--chalk)] disabled:pointer-events-none disabled:cursor-default disabled:opacity-100 disabled:text-[var(--line-strong)]";

	return (
		<div className={`lh-no-drag inline-flex shrink-0 items-center gap-0.5 ${className}`} role="group" aria-label="History navigation">
			<Hint label={backLabel} side="bottom">
				<button
					type="button"
					data-testid="nav-back"
					aria-label={backLabel}
					disabled={!canGoBack}
					onClick={goBack}
					className={btnBase}
				>
					<ArrowLeftIcon className="size-3.5" aria-hidden="true" />
				</button>
			</Hint>
			<Hint label={forwardLabel} side="bottom">
				<button
					type="button"
					data-testid="nav-forward"
					aria-label={forwardLabel}
					disabled={!canGoForward}
					onClick={goForward}
					className={btnBase}
				>
					<ArrowRightIcon className="size-3.5" aria-hidden="true" />
				</button>
			</Hint>
		</div>
	);
}

/**
 * Calm dismissible arrival chip (`Return to <Title>`) shown at the top center
 * of the content stage after cross-route teleports (Cmd+K, `[sky:]` peek jump,
 * citation jump).
 */
export function TeleportReturnChip({ className = "" }: { className?: string }) {
	const nav = useOptionalNavigationHistory();
	if (!nav?.teleportedFrom) return null;
	const { teleportedFrom, returnToTeleportOrigin, dismissTeleportOrigin } = nav;

	return (
		<span
			data-testid="teleport-return-chip"
			className={`lh-no-drag inline-flex max-w-[260px] shrink-0 items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] py-0.5 pl-2.5 pr-1 font-ui text-xs text-[var(--chalk)] shadow-sm ${className}`}
		>
			<button
				type="button"
				onClick={returnToTeleportOrigin}
				className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate transition-colors hover:text-[var(--ink)]"
			>
				<ArrowLeftIcon className="size-3 shrink-0" aria-hidden="true" />
				<span className="truncate">
					Return to <ClassroomText variant="inline">{teleportedFrom.title}</ClassroomText>
				</span>
			</button>
			<button
				type="button"
				aria-label="Dismiss return chip"
				onClick={dismissTeleportOrigin}
				className="inline-flex h-5 w-5 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--dust)] transition-colors hover:bg-[var(--board)] hover:text-[var(--chalk)]"
			>
				<XIcon className="size-3" aria-hidden="true" />
			</button>
		</span>
	);
}

/**
 * Single app-wide shell overlay owning universal Back / Forward arrows at
 * immutable coordinates inside the content stage (`AppShell` -> `FilePathDropZone`).
 * Rooms NEVER mount their own arrows; they simply leave `.lh-nav-clearance` at the
 * top-left so switching rooms moves `← →` by `0.00px`.
 */
export function AppNavigationBar() {
	const nav = useOptionalNavigationHistory();
	if (!nav) return null;
	return (
		<div
			data-testid="app-nav-arrows-slot"
			className="lh-nav-bar-slot lh-no-drag pointer-events-auto absolute left-14 top-2.5 z-[45] flex items-center min-[760px]:left-4 min-[760px]:top-4"
		>
			<NavigationArrows />
		</div>
	);
}
