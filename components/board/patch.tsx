import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A CLEANED PATCH OF BOARD (REVAMP-SPEC §3.4, F2): where a question, a
 * problem, a permission request or an exhibit is written. board-raised,
 * radius 14, padding 24/28, and it bleeds 28px outside the reading column
 * on both sides so its text lines up with the prose (6px on phones).
 * Never nest patches.
 */
export function Patch({
	children,
	className,
	bleed = true,
	as: Tag = "div",
	...rest
}: {
	children: ReactNode;
	className?: string;
	/** Bleed outside the column (default). Off inside sheets and cards. */
	bleed?: boolean;
	as?: "div" | "section" | "article" | "form";
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
	return (
		<Tag
			data-patch=""
			className={cn(
				"relative flex flex-col gap-3.5 rounded-[14px] bg-[var(--board-raised)] px-4 py-5 text-[var(--chalk)] sm:px-7 sm:py-6",
				bleed && "-mx-1.5 sm:-mx-7",
				className,
			)}
			{...rest}
		>
			{children}
		</Tag>
	);
}
