"use client";

import type { MouseEvent, ReactElement, ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export interface ContextMenuItemProps {
	icon?: ReactNode;
	label: ReactNode;
	description?: ReactNode;
	trailing?: ReactNode;
	tone?: "default" | "destructive";
	href?: string;
	disabled?: boolean;
	testId?: string;
	ariaExpanded?: boolean;
	onClick?: (e: MouseEvent<HTMLElement>) => void;
}

/**
 * Shared Chalk & Sky context/overflow menu row primitive (`UI-WS1`).
 *
 * Guarantees uniform `role="menuitem"`, aligned 16px leading icon slot,
 * Operate-mode chrome meta typography (`0.8125rem`), quiet-at-rest destructive
 * styling that illuminates `--miss` on hover/focus-visible, and `<Link>` support.
 */
export function ContextMenuItem({
	icon,
	label,
	description,
	trailing,
	tone = "default",
	href,
	disabled = false,
	testId,
	ariaExpanded,
	onClick,
}: ContextMenuItemProps): ReactElement {
	const baseClass = cn(
		"group/mi flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-ui text-[length:var(--lh-ui-meta)] leading-snug transition-colors outline-none",
		description && "items-start py-2",
		tone === "destructive"
			? "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--miss)_10%,transparent)] hover:text-[var(--miss)] focus-visible:bg-[color-mix(in_oklab,var(--miss)_10%,transparent)] focus-visible:text-[var(--miss)]"
			: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] focus-visible:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]",
		disabled && "pointer-events-none cursor-default opacity-45",
	);

	const content = (
		<>
			{icon !== undefined && (
				<span
					aria-hidden="true"
					className={cn(
						"flex size-4 shrink-0 items-center justify-center transition-colors",
						description && "mt-0.5",
						tone === "destructive"
							? "text-current"
							: "text-[var(--dust)] group-hover/mi:text-current group-focus-visible/mi:text-current",
					)}
				>
					{icon}
				</span>
			)}
			<span className="min-w-0 flex-1">
				<span className="block truncate">{label}</span>
				{description !== undefined && (
					<span className="mt-0.5 block text-xs leading-snug text-[var(--dust)]">
						{description}
					</span>
				)}
			</span>
			{trailing !== undefined && <span className="shrink-0">{trailing}</span>}
		</>
	);

	if (href && !disabled) {
		return (
			<Link
				href={href}
				role="menuitem"
				data-testid={testId}
				aria-expanded={ariaExpanded}
				onClick={onClick}
				className={baseClass}
			>
				{content}
			</Link>
		);
	}

	return (
		<button
			type="button"
			role="menuitem"
			data-testid={testId}
			disabled={disabled}
			aria-expanded={ariaExpanded}
			onClick={onClick}
			className={baseClass}
		>
			{content}
		</button>
	);
}

/** Quiet hairline separator between action groups (and before destructive items). */
export function ContextMenuSeparator(): ReactElement {
	return (
		<div
			role="separator"
			aria-hidden="true"
			className="my-1 border-t border-[color-mix(in_oklab,var(--line)_65%,transparent)]"
		/>
	);
}
