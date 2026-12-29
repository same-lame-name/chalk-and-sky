"use client";

import { cn } from "@/lib/utils";

const DANGEROUS_BLOCK_RE = /<(script|foreignobject|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>|<(script|foreignobject|iframe|object|embed)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_URI_ATTR_RE = /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*')/gi;

/**
 * Single audited sanitizer for plugin-supplied inline SVG icons.
 * Valid `<svg ...>...</svg>` icons pass through untouched; non-SVG markup,
 * embedded scripts/foreignObject elements, event handlers, and javascript: URIs
 * are stripped deterministically before rendering.
 */
export function sanitizeInlineSvg(raw: string | undefined | null): string {
	if (typeof raw !== "string") return "";
	const trimmed = raw.trim();
	if (!trimmed || !/^<svg\b/i.test(trimmed)) return "";
	return trimmed
		.replace(DANGEROUS_BLOCK_RE, "")
		.replace(EVENT_HANDLER_ATTR_RE, "")
		.replace(UNSAFE_URI_ATTR_RE, "");
}

/**
 * Shared inline SVG icon wrapper replacing duplicated `dangerouslySetInnerHTML`
 * spans across RoomRail, CompanionSidebar, Home, ChatHeader, PluginChrome, and PluginUiHost.
 */
export function SafeSvgIcon({
	svg,
	className,
	dataSlot,
}: {
	svg: string;
	className?: string;
	dataSlot?: string;
}) {
	const clean = sanitizeInlineSvg(svg);
	if (!clean) return null;
	return (
		<span
			data-slot={dataSlot}
			aria-hidden="true"
			className={cn("inline-flex shrink-0 items-center justify-center", className)}
			dangerouslySetInnerHTML={{ __html: clean }}
		/>
	);
}
