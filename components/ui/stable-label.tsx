"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StableLabelAlign = "start" | "center" | "end";
export type StableLabelTransition = "none" | "fade";

export interface StableLabelProps<K extends string> {
	/** Currently active label key. */
	readonly active: K;
	/** Complete map of all label states this control can display. */
	readonly labels: Readonly<Record<K, ReactNode>>;
	/** Horizontal alignment inside the reserved max-width grid cell. Defaults to `"center"`. */
	readonly align?: StableLabelAlign;
	/** Optional opacity crossfade between label states (honors reduced motion). Defaults to `"none"`. */
	readonly transition?: StableLabelTransition;
	readonly className?: string;
}

const ALIGN_CLASS: Record<StableLabelAlign, string> = {
	start: "items-center justify-items-start",
	center: "place-items-center",
	end: "items-center justify-items-end",
};

/**
 * Bolted zero-CLS stateful label primitive (`vision.md` §2.9).
 *
 * Stacks all possible label states onto the same CSS Grid cell (`col-start-1 row-start-1`)
 * so the enclosing button always reserves `max(width of all states)` at every zoom level,
 * font size, and locale — preventing horizontal button and sibling chrome jumps when labels
 * toggle (e.g. `See details` <-> `Hide details`, `Select` <-> `Done`, `Stop` <-> `Stopping…`).
 *
 * Inactive cells are marked `aria-hidden="true"` and non-interactive so screen readers
 * announce only the active label.
 */
export function StableLabel<K extends string>({
	active,
	labels,
	align = "center",
	transition = "none",
	className,
}: StableLabelProps<K>) {
	const entries = Object.entries(labels) as Array<[K, ReactNode]>;
	const useFade = transition === "fade";

	return (
		<span data-stable-label="" className={cn("inline-grid", ALIGN_CLASS[align], className)}>
			{entries.map(([key, content]) => {
				const isActive = key === active;
				return (
					<span
						key={key}
						data-stable-label-state={key}
						data-active={isActive ? "true" : "false"}
						aria-hidden={isActive ? undefined : true}
						className={cn(
							"col-start-1 row-start-1 inline-flex items-center gap-1 whitespace-nowrap",
							useFade && "transition-opacity duration-150 motion-reduce:transition-none",
							!isActive && (useFade ? "pointer-events-none select-none opacity-0" : "invisible pointer-events-none select-none"),
						)}
					>
						{content}
					</span>
				);
			})}
		</span>
	);
}
