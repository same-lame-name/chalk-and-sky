"use client";

import { useEffect, useRef, useState, type ReactNode, type TransitionEvent } from "react";
import { prefersReducedMotion } from "@/components/motion";
import { cn } from "@/lib/utils";
import { MOTION_CONTRACT } from "@/src/core";

/**
 * Standard chevron rotation shared across every in-flow disclosure control
 * matching `DisclosureMotion` (`180ms cubic-bezier(0.16, 1, 0.3, 1)`).
 */
export const DISCLOSURE_CHEVRON_CLASS =
	"transition-transform duration-[var(--lh-dur-close)] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none";

export interface DisclosureMotionProps {
	open: boolean;
	/**
	 * When `false` (default — board/transcript disclosures), content stays in
	 * the DOM inside `grid-rows-[0fr]` + `inert` so find-in-page and re-opens
	 * have zero friction.
	 * When `true` (folder trees, heavy/rare drawers, cold-collapsed tests),
	 * unmounts cleanly when cold-closed, glides `0fr -> 1fr` on open, and
	 * unmounts after the close transition finishes.
	 */
	unmountWhenClosed?: boolean;
	dataFoldBody?: boolean;
	testId?: string;
	className?: string;
	innerClassName?: string;
	children: ReactNode;
}

/**
 * Unified CSS Grid `0fr <-> 1fr` disclosure primitive backed by the central
 * Motion Intuition Contract (`--lh-dur-open`, `--lh-dur-close`, `--lh-ease-arrive`,
 * `--lh-ease-exit`, `--lh-dur-reduced`, `[overflow-anchor:none]`, `inert`).
 */
export function DisclosureMotion({
	open,
	unmountWhenClosed = false,
	dataFoldBody = false,
	testId,
	className,
	innerClassName,
	children,
}: DisclosureMotionProps) {
	const [mounted, setMounted] = useState(open);
	const [expanded, setExpanded] = useState(open);
	const mountedRef = useRef(open);
	mountedRef.current = mounted;
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const rafRef = useRef<number | null>(null);

	useEffect(() => {
		if (!unmountWhenClosed) return;
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		if (rafRef.current !== null) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}

		if (open) {
			setMounted(true);
			if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
				setExpanded(true);
			} else {
				rafRef.current = requestAnimationFrame(() => {
					rafRef.current = null;
					setExpanded(true);
				});
			}
			return;
		}

		setExpanded(false);
		if (!mountedRef.current) return;
		if (prefersReducedMotion()) {
			setMounted(false);
			return;
		}
		const delay = MOTION_CONTRACT.durationMs.close + 60;
		timerRef.current = setTimeout(() => {
			timerRef.current = null;
			setMounted(false);
		}, delay);
	}, [open, unmountWhenClosed]);

	useEffect(() => () => {
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
	}, []);

	if (unmountWhenClosed && !mounted) return null;

	const isExpanded = unmountWhenClosed ? expanded : open;

	const onTransitionEnd = (e: TransitionEvent<HTMLDivElement>) => {
		if (!unmountWhenClosed || open || e.target !== e.currentTarget) return;
		if (e.propertyName === "grid-template-rows" || e.propertyName === "opacity") {
			if (timerRef.current !== null) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
			setMounted(false);
		}
	};

	return (
		<div
			data-testid={testId}
			data-lh-disclosure=""
			{...(dataFoldBody ? { "data-fold-body": "" } : {})}
			onTransitionEnd={onTransitionEnd}
			className={cn(
				"grid [overflow-anchor:none] transition-[grid-template-rows,opacity] motion-reduce:transition-none",
				isExpanded
					? "grid-rows-[1fr] opacity-100 duration-[var(--lh-dur-open)] ease-[var(--lh-ease-arrive)]"
					: "grid-rows-[0fr] opacity-0 duration-[var(--lh-dur-close)] ease-[var(--lh-ease-glide)]",
				className,
			)}
		>
			<div className={cn("min-h-0 overflow-hidden", innerClassName)} {...(!isExpanded ? { inert: true } : {})}>
				{children}
			</div>
		</div>
	);
}
