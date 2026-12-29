"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Shared clipboard write with hidden-textarea `execCommand("copy")` fallback
 * for Electron / restricted-permission contexts where `navigator.clipboard`
 * may reject or be absent.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		/* fall through to legacy execCommand path */
	}
	try {
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.setAttribute("readonly", "");
		ta.style.position = "fixed";
		ta.style.opacity = "0";
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand("copy");
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}

/**
 * Manages transient "copied" feedback with automatic timer cleanup on unmount.
 */
export function useCopyFeedback(resetMs = 1500) {
	const [copied, setCopied] = useState(false);
	const timerRef = useRef<number | undefined>(undefined);

	useEffect(() => () => {
		if (typeof window !== "undefined") window.clearTimeout(timerRef.current);
	}, []);

	const copy = useCallback(
		async (text: string): Promise<boolean> => {
			const ok = await copyToClipboard(text);
			if (!ok) return false;
			setCopied(true);
			if (typeof window !== "undefined") {
				window.clearTimeout(timerRef.current);
				timerRef.current = window.setTimeout(() => setCopied(false), resetMs);
			}
			return true;
		},
		[resetMs],
	);

	const reset = useCallback(() => {
		if (typeof window !== "undefined") window.clearTimeout(timerRef.current);
		setCopied(false);
	}, []);

	return { copied, copy, reset };
}
