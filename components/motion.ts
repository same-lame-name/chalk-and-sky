"use client";

import { useEffect, useState } from "react";
import { useAppearance } from "@/components/settings/appearance";

/**
 * Single runtime check for reduced motion: honors either the in-app Setting
 * (`html[data-lh-reduced-motion="true"]`) or OS `(prefers-reduced-motion: reduce)`.
 */
export function prefersReducedMotion(): boolean {
	if (typeof document !== "undefined" && document.documentElement.dataset.lhReducedMotion === "true") {
		return true;
	}
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

/**
 * Reactive reduced-motion hook shared across interactive renderers (`<SketchMap />`,
 * dock settles, etc.). Uses `useAppearance().appearance.reducedMotion` immediately on
 * initial SSR/client render to avoid hydration mismatches, then subscribes to the
 * OS media query on mount.
 */
export function usePrefersReducedMotion(): boolean {
	const { appearance } = useAppearance();
	const [domReduced, setDomReduced] = useState(false);

	useEffect(() => {
		const sync = () => setDomReduced(prefersReducedMotion());
		sync();
		return subscribeReducedMotion(setDomReduced);
	}, []);

	return appearance.reducedMotion || domReduced;
}

/**
 * Imperative reduced-motion subscription for non-React renderers (e.g. Sky canvas).
 * Subscribes to both OS `(prefers-reduced-motion: reduce)` changes and in-app
 * `html[data-lh-reduced-motion]` attribute toggles.
 */
export function subscribeReducedMotion(cb: (reduced: boolean) => void): () => void {
	if (typeof window === "undefined" || typeof document === "undefined") {
		return () => {};
	}
	let last = prefersReducedMotion();
	const notify = () => {
		const next = prefersReducedMotion();
		if (next === last) return;
		last = next;
		cb(next);
	};
	const mq =
		typeof window.matchMedia === "function"
			? window.matchMedia("(prefers-reduced-motion: reduce)")
			: null;
	mq?.addEventListener?.("change", notify);
	const mo =
		typeof MutationObserver !== "undefined"
			? new MutationObserver(notify)
			: null;
	mo?.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-lh-reduced-motion"],
	});
	return () => {
		mq?.removeEventListener?.("change", notify);
		mo?.disconnect();
	};
}
