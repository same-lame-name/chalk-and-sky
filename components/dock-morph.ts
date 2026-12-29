import { prefersReducedMotion } from "@/components/motion";
import { BOARD_PHYSICS_DEFAULTS } from "@/src/core";

/** Private height-only WAAPI owner for DockOverlay. Content fades and plugin
 * animations are deliberately outside this controller's ownership.
 *
 * Upgraded per teacher-at-work-and-on-board.md §3.1–§3.2 & P5:
 * - Asymmetric timings: 240ms cubic-bezier(0.16, 1, 0.3, 1) opening,
 *   180ms cubic-bezier(0.2, 0.8, 0.2, 1) closing.
 * - Animation-scoped `overflow: hidden` applied ONLY while our owned morph runs
 *   and restored immediately on settle/cancel so shadows and popovers never clip.
 * - `prefers-reduced-motion: reduce` skips vertical height travel (content
 *   crossfade owns the 120ms opacity transition). */
const OPEN_DURATION = BOARD_PHYSICS_DEFAULTS.motion.dockOpenMs;
const CLOSE_DURATION = BOARD_PHYSICS_DEFAULTS.motion.dockCloseMs;
const OPEN_EASING = BOARD_PHYSICS_DEFAULTS.motion.dockOpenEasing;
const CLOSE_EASING = BOARD_PHYSICS_DEFAULTS.motion.dockCloseEasing;
const EPSILON = 1;

/** An important inline height overrides WAAPI without cancelling it. Measuring
 * the actual shell preserves CSS max-height clamps, borders and all children.
 * Restore even when layout throws; no measurement style survives this call. */
export function naturalDockHeight(shell: HTMLElement) {
	const value = shell.style.getPropertyValue("height");
	const priority = shell.style.getPropertyPriority("height");
	try {
		shell.style.setProperty("height", "auto", "important");
		return shell.getBoundingClientRect().height;
	} finally {
		if (value) shell.style.setProperty("height", value, priority);
		else shell.style.removeProperty("height");
	}
}

interface SavedOverflow {
	value: string;
	priority: string;
	restored: boolean;
}

export function createDockMorph() {
	let previous: { shell: HTMLElement; key: string; height: number } | null = null;
	let owned: {
		shell: HTMLElement;
		key: string;
		animation: Animation;
		opening: boolean;
		target: number;
		duration: number;
		savedOverflow: SavedOverflow;
		rafId: number;
	} | null = null;

	const live = (animation: Animation) => animation.playState !== "finished" && animation.playState !== "idle";

	const restoreOverflow = (entry: NonNullable<typeof owned>) => {
		if (entry.rafId) {
			cancelAnimationFrame(entry.rafId);
			entry.rafId = 0;
		}
		if (entry.savedOverflow.restored) return;
		entry.savedOverflow.restored = true;
		const { shell, savedOverflow } = entry;
		if (savedOverflow.value) {
			shell.style.setProperty("overflow", savedOverflow.value, savedOverflow.priority);
		} else {
			shell.style.removeProperty("overflow");
		}
	};

	const cancel = () => {
		if (!owned) return;
		const entry = owned;
		owned = null;
		if (entry.rafId) {
			cancelAnimationFrame(entry.rafId);
			entry.rafId = 0;
		}
		entry.animation.cancel();
		restoreOverflow(entry);
	};

	return {
		/** Offer natural block geometry before starting a transition. Initial
		 * appearance is instant; same-key typing never animates.
		 *
		 * When a WAAPI morph runs, `onNaturalLayout` receives `{ morphing: true, deltaHeight }`
		 * so the caller can reserve settled spacer headroom while keeping live collision
		 * geometry tied to the animated frame via `onMorphFrame`. */
		layout(
			shell: HTMLElement,
			key: string,
			opening: boolean,
			onNaturalLayout: (info?: { morphing: boolean; targetShellHeight: number; startShellHeight?: number }) => void,
			onSettle?: () => void,
			onMorphFrame?: (targetShellHeight: number) => void,
		) {
			if (previous?.shell === shell && previous.key === key) {
				if (owned && live(owned.animation)) return;
				if (owned) {
					restoreOverflow(owned);
					owned = null;
				}
				previous.height = shell.getBoundingClientRect().height;
				onNaturalLayout({ morphing: false, targetShellHeight: previous.height });
				return;
			}
			cancel();
			const height = shell.getBoundingClientRect().height;
			const willMorph =
				previous?.shell === shell &&
				Math.abs(previous.height - height) > EPSILON &&
				!prefersReducedMotion();
			if (willMorph && previous) {
				const startHeight = previous.height;
				const duration = opening ? OPEN_DURATION : CLOSE_DURATION;
				const easing = opening ? OPEN_EASING : CLOSE_EASING;
				const savedOverflow: SavedOverflow = {
					value: shell.style.getPropertyValue("overflow"),
					priority: shell.style.getPropertyPriority("overflow"),
					restored: false,
				};
				shell.style.setProperty("overflow", "hidden");
				const animation = shell.animate(
					[{ height: `${startHeight}px` }, { height: `${height}px` }],
					{ duration, easing },
				);
				const entry = { shell, key, animation, opening, target: height, duration, savedOverflow, rafId: 0 };
				owned = entry;
				// Report settled reserve + frame-0 visual start height so live collision
				// never mistakes an un-composited layout box for an already-open dock.
				onNaturalLayout({ morphing: true, targetShellHeight: height, startShellHeight: startHeight });
				const tick = () => {
					if (owned !== entry || !live(entry.animation)) {
						entry.rafId = 0;
						return;
					}
					onMorphFrame?.(entry.target);
					entry.rafId = requestAnimationFrame(tick);
				};
				if (onMorphFrame && typeof requestAnimationFrame === "function") {
					entry.rafId = requestAnimationFrame(tick);
				}
				const settle = () => {
					restoreOverflow(entry);
					if (owned === entry) {
						owned = null;
						onSettle?.();
					}
				};
				animation.onfinish = settle;
				animation.oncancel = settle;
			} else {
				onNaturalLayout({ morphing: false, targetShellHeight: height });
			}
			previous = { shell, key, height };
		},
		/** Whether a height morph animation is actively running on this shell. */
		isMorphing(): boolean {
			return Boolean(owned && live(owned.animation));
		},
		/** Target settled shell height of an active morph, or null at rest. */
		activeTargetHeight(): number | null {
			return owned && live(owned.animation) ? owned.target : null;
		},
		/** Keep the resting shell height fresh across same-key child resizes
		 *  (e.g., multiline composer growth or staged attachments) so the next
		 *  state-key transition morphs from the real height without running a
		 *  dependency-less layout effect on every parent render. */
		syncHeight(shell: HTMLElement, key: string) {
			if (owned && live(owned.animation)) return;
			if (previous?.shell === shell && previous.key === key) {
				previous.height = shell.getBoundingClientRect().height;
			}
		},
		/** Called after height constraints, including child-only ResizeObserver
		 * deliveries. Only an already-running opening may change its target. */
		retarget(key: string) {
			const active = owned;
			if (!active || active.key !== key || !active.opening || !live(active.animation)) return;
			const effect = active.animation.effect as KeyframeEffect | null;
			if (!effect) return;
			// Read the visible starting point BEFORE temporarily bypassing WAAPI.
			const visible = active.shell.getBoundingClientRect().height;
			// Keep the original DOCUMENT-TIMELINE completion, not wall time.
			// Pending starts can have null currentTime; no animation time has
			// elapsed yet. A suspended document timeline likewise consumes none.
			const currentTime = active.animation.currentTime;
			const remaining = active.duration - (typeof currentTime === "number" ? currentTime : 0);
			if (remaining <= 0) return;
			const target = naturalDockHeight(active.shell);
			if (Math.abs(target - active.target) <= EPSILON || !live(active.animation)) return;
			// Reset BEFORE shortening duration: otherwise a late retarget could
			// transiently finish the effect at its old currentTime. All writes are
			// synchronous, with the captured visible height as the new first frame.
			active.animation.currentTime = 0;
			effect.setKeyframes([{ height: `${visible}px` }, { height: `${target}px` }]);
			effect.updateTiming({ duration: remaining });
			active.duration = remaining;
			active.target = target;
			if (previous?.key === key) previous.height = target;
		},
		/** Layout-effect cleanup also runs for Activity hide. Reconnection starts
		 * from the preserved DOM without replaying a stale transition. */
		dispose() {
			cancel();
			previous = null;
		},
	};
}
