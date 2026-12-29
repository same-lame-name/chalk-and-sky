"use client";

const activeCleanups = new WeakMap<HTMLElement, () => void>();

/**
 * Shared warm inked arrival spotlight (`Obs #13`):
 * Applies `.lh-source-highlight` (or `.lh-step-arrival`) consistently across
 * `[chat:#msg]`, `[sky:]`, `[source:]`, Side-Chat anchor jumps, Global Search
 * hits, Plan jumps, and Curricula `?unit=` returns.
 */
export function highlightArrivalElement(
	target: HTMLElement | null | undefined,
	options?: { kind?: "source" | "step-arrival"; durationMs?: number },
): () => void {
	if (!target || typeof window === "undefined") return () => {};
	const kind = options?.kind ?? "source";
	const cls = kind === "step-arrival" ? "lh-step-arrival" : "lh-source-highlight";
	const durationMs = options?.durationMs ?? 2200;

	activeCleanups.get(target)?.();
	target.classList.remove(cls);
	// Force reflow so repeated arrivals replay cleanly.
	void target.offsetWidth;
	target.classList.add(cls);

	let cleared = false;
	const cleanup = () => {
		if (cleared) return;
		cleared = true;
		window.clearTimeout(timer);
		target.classList.remove(cls);
		if (activeCleanups.get(target) === cleanup) {
			activeCleanups.delete(target);
		}
	};
	const timer = window.setTimeout(cleanup, durationMs);
	activeCleanups.set(target, cleanup);
	return cleanup;
}

/**
 * Wait for a target element to mount (e.g., cold Discuss or paginated message
 * load) before invoking `onFound`, up to `timeoutMs` (default 2000ms).
 */
export function waitForArrivalElement(
	findElement: () => HTMLElement | null,
	onFound: (el: HTMLElement) => void,
	timeoutMs = 2000,
): () => void {
	if (typeof document === "undefined") return () => {};
	const immediate = findElement();
	if (immediate) {
		onFound(immediate);
		return () => {};
	}
	let done = false;
	const stop = () => {
		if (done) return;
		done = true;
		observer.disconnect();
		window.clearTimeout(timer);
	};
	const observer = new MutationObserver(() => {
		const el = findElement();
		if (!el) return;
		stop();
		onFound(el);
	});
	observer.observe(document.body, { childList: true, subtree: true });
	const timer = window.setTimeout(stop, timeoutMs);
	return stop;
}
