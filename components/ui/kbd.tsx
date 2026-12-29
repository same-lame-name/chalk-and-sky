import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A key hint (REVAMP-SPEC §3.4): mono 12px, dust-faint, hairline border.
 * Inside an `ink` button it takes the board colour automatically.
 */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<kbd
			data-slot="kbd"
			className={cn(
				"inline-flex items-center rounded-[5px] border border-[var(--line)] px-[5px] py-px font-mono text-xs font-normal leading-none text-[var(--dust-faint)]",
				"[[data-variant=ink]_&]:border-[color-mix(in_oklab,var(--on-ink)_35%,transparent)] [[data-variant=ink]_&]:text-[var(--on-ink)]",
				className,
			)}
		>
			{children}
		</kbd>
	);
}
