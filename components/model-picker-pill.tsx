"use client";

import type { ComponentProps } from "react";
import { ChevronDownIcon } from "lucide-react";

/** The core and controlled plugin pickers share the very same trigger renderer. */
export function ModelPickerPill({ children, ...props }: ComponentProps<"button">) {
	return <button type="button" {...props}
		className="flex min-w-0 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2.5 py-1 font-ui text-xs text-[var(--chalk)] shadow-xs transition-colors hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_6%,var(--board-raised))]">
		<span className="min-w-0 truncate">{children}</span>
		<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
	</button>;
}
