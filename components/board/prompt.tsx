import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * THE PROMPT + FRAMING LINE (REVAMP-SPEC §3.4, F2): the question in chalk
 * serif (600, 22px/1.5), and directly beneath it one line in dust saying
 * what kind of question this is ("A bet, not a test. Nothing here is
 * graded."). Framing copy comes from teacher-voice.ts. The prompt may be
 * rich content (markdown/LaTeX): pass the rendered node.
 */
export function Prompt({ children, framing, className, id }: { children: ReactNode; framing?: ReactNode; className?: string; id?: string }) {
	return (
		<div className={cn("flex flex-col gap-1", className)}>
			<div id={id} data-prompt="" className="lh-prompt text-[var(--chalk)]">
				{children}
			</div>
			{framing && (
				<p data-framing="" className="lh-aside m-0">
					{framing}
				</p>
			)}
		</div>
	);
}

/** A small italic label in ink: "your note", "your answer", "how sure?". */
export function InkLabel({ children, className, htmlFor }: { children: ReactNode; className?: string; htmlFor?: string }) {
	return (
		<label htmlFor={htmlFor} className={cn("lh-aside text-[var(--ink)]", className)}>
			{children}
		</label>
	);
}
