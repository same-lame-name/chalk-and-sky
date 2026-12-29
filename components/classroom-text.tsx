"use client";

import { useRef, type ComponentProps, type ReactNode } from "react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { HostMarkdown } from "@/components/host-markdown";
import { InlineRichText, truncateRichPreview } from "@/components/inline-math-text";
import { useSmoothStream } from "@/components/streaming/use-smooth-stream";
import { cn } from "@/lib/utils";
import { compactReferenceMarkers } from "@/src/core";

/**
 * Canonical content-text rendering primitive for Brain Workbench (host AND plugins).
 *
 * Every surface that displays teacher prose, learner answers, Sky ideas,
 * citations, practice statements, or plugin content routes through this single
 * component so Settings-controlled typography tokens (`--lh-bold-weight`,
 * `--lh-ink-strong`, `--lh-ink-italic`, `--lh-ink-code`, `--font-code`,
 * ligatures), KaTeX math, Markdown formatting, and rich-code-blocks stay
 * 100% uniform everywhere.
 *
 * Variants:
 * - `"block"`: Full multi-block Markdown + KaTeX + GFM + Mermaid + rich-code-blocks
 *   with interactive controls (transcripts, cards, practice statements, notes).
 * - `"static-block"`: Complete display-only Markdown + KaTeX + code + Mermaid
 *   without auxiliary controls or plugin code-block widgets (plugin previews,
 *   read-only snapshots).
 * - `"inline"`: Single-line or inline-flow KaTeX math + `**bold**` + `*italic*`
 *   + `` `code` ``, inheriting the caller's voice class with zero wrapper
 *   overhead for plain strings (chips, Sky node titles, tree cells, quotes).
 * - `"preview"`: Math-safe single-line truncated preview (`truncateRichPreview`)
 *   rendered inline via KaTeX so equations like `$v_B > v_A \iff \frac{dG}{dt} > 0$`
 *   are NEVER sliced mid-TeX-command.
 */
export type ClassroomTextVariant = "block" | "static-block" | "inline" | "preview";

export interface ClassroomTextProps {
	children: string | ReactNode;
	variant?: ClassroomTextVariant;
	className?: string;
	/** Maximum character budget before math-safe truncation (only used for `variant="preview"`, default 160). */
	maxChars?: number;
	/** Optional mode override forwarded to `ToolContentResponse` when `variant="block"`. */
	mode?: ComponentProps<typeof ToolContentResponse>["mode"];
	/** True ONLY for the single actively streaming tail text part — enables
	 *  cadenced ~38ms phrase pour + block-memoized streaming without end-of-turn
	 *  remounts. Cold-loaded settled parts stay static and instant. */
	streaming?: boolean;
}

function SmoothStreamBlock({
	text,
	streaming,
	mode,
	className,
}: {
	text: string;
	streaming: boolean;
	mode?: ComponentProps<typeof ToolContentResponse>["mode"];
	className?: string;
}) {
	const { text: revealed, isRevealing } = useSmoothStream(text, streaming);
	// Pin `mode="streaming"` for the lifetime of any text part that streamed so
	// Streamdown keeps its block array mounted in place across turn settle
	// (zero KaTeX/Shiki/Pele/TikZ remount cliff), while toggling `streaming`
	// and `isAnimating` to false so incomplete-markdown repair turns off cleanly.
	return (
		<ToolContentResponse
			mode={mode ?? "streaming"}
			streaming={isRevealing}
			isAnimating={isRevealing}
			className={className}
		>
			{revealed}
		</ToolContentResponse>
	);
}

export function ClassroomText({
	children,
	variant = "block",
	className,
	maxChars = 160,
	mode,
	streaming = false,
}: ClassroomTextProps) {
	// Once a block text part enters live streaming, keep it mounted inside
	// `SmoothStreamBlock` after `streaming` flips false so React never unmounts
	// the live Streamdown tree and remounts KaTeX/Shiki/Pele/TikZ blocks.
	const everStreamedRef = useRef(false);
	if (streaming && variant === "block" && typeof children === "string") {
		everStreamedRef.current = true;
	}

	if (variant === "inline") {
		const text = compactReferenceMarkers(typeof children === "string" ? children : String(children ?? ""));
		return <InlineRichText text={text} className={className} />;
	}
	if (variant === "preview") {
		const text = compactReferenceMarkers(typeof children === "string" ? children : String(children ?? ""));
		return (
			<InlineRichText
				text={truncateRichPreview(text, maxChars)}
				className={cn("inline whitespace-nowrap", className)}
			/>
		);
	}
	if (variant === "static-block") {
		const text = typeof children === "string" ? children : String(children ?? "");
		return className ? (
			<div className={className}>
				<HostMarkdown text={text} />
			</div>
		) : (
			<HostMarkdown text={text} />
		);
	}
	if ((streaming || everStreamedRef.current) && typeof children === "string") {
		return <SmoothStreamBlock text={children} streaming={streaming} mode={mode} className={className} />;
	}
	return (
		<ToolContentResponse mode={mode ?? "static"} streaming={false} className={className}>
			{children as ComponentProps<typeof ToolContentResponse>["children"]}
		</ToolContentResponse>
	);
}
