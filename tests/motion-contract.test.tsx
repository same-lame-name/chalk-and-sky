import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import {
	BOARD_PHYSICS_DEFAULTS,
	MOTION_CONTRACT,
	SIDEBAR_PHYSICS,
	resolveSettings,
	sanitizeUserSettings,
} from "../src/core/index.ts";
import { parseAppearanceSettingsBody } from "../src/server/settings-body.ts";
import { DisclosureMotion } from "../components/disclosure-motion.tsx";
import { prefersReducedMotion } from "../components/motion.ts";
import { zoomIdentity } from "d3-zoom";
import { stepZoomTransform } from "../components/sky/canvas-camera.ts";

describe("Single Motion Intuition Contract parity", () => {
	it("derives board and sidebar motion defaults directly from MOTION_CONTRACT", () => {
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.dockOpenMs, MOTION_CONTRACT.durationMs.open);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.dockCloseMs, MOTION_CONTRACT.durationMs.close);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.dockOpenEasing, MOTION_CONTRACT.easing.glide);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.dockCloseEasing, MOTION_CONTRACT.easing.glide);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.dockTuckSettleMs, MOTION_CONTRACT.durationMs.panel);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.foldOpenMs, MOTION_CONTRACT.durationMs.open);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.foldCloseMs, MOTION_CONTRACT.durationMs.close);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.foldEasing, MOTION_CONTRACT.easing.arrive);
		assert.equal(BOARD_PHYSICS_DEFAULTS.motion.reducedMs, MOTION_CONTRACT.durationMs.reduced);

		assert.equal(SIDEBAR_PHYSICS.motion.openMs, MOTION_CONTRACT.durationMs.panel);
		assert.equal(SIDEBAR_PHYSICS.motion.closeMs, MOTION_CONTRACT.durationMs.close);
		assert.equal(SIDEBAR_PHYSICS.motion.openEasing, MOTION_CONTRACT.easing.glide);
		assert.equal(SIDEBAR_PHYSICS.motion.closeEasing, MOTION_CONTRACT.easing.glide);
		assert.equal(SIDEBAR_PHYSICS.motion.reducedMs, MOTION_CONTRACT.durationMs.reduced);
		assert.equal(MOTION_CONTRACT.durationMs.noticeArrive, 950);
	});

	it("stepZoomTransform snaps instantaneously to target scale around pivot when reducedMotion is true", () => {
		const current = zoomIdentity.translate(100, 50).scale(1);
		const target = { k: 2, x: 200, y: 150 };
		const eased = stepZoomTransform(current, target, 16, false);
		assert.equal(eased.done, false);
		assert.ok(eased.next.k > 1 && eased.next.k < 2);

		const snapped = stepZoomTransform(current, target, 16, true);
		assert.equal(snapped.done, true);
		assert.equal(snapped.next.k, 2);
		assert.equal(snapped.next.x, 0);
		assert.equal(snapped.next.y, -50);
	});
});

describe("appearance.reducedMotion settings pipeline", () => {
	it("defaults to false, sanitizes booleans cleanly, drops invalid values, and validates API payloads", () => {
		assert.equal(resolveSettings(null).appearance.reducedMotion, false);

		const kept = sanitizeUserSettings({ version: 1, appearance: { reducedMotion: true } });
		assert.ok(kept);
		assert.equal(kept.appearance?.reducedMotion, true);
		assert.equal(resolveSettings(kept).appearance.reducedMotion, true);

		const dropped = sanitizeUserSettings({ version: 1, appearance: { reducedMotion: "yes" } });
		assert.ok(dropped);
		assert.equal(dropped.appearance?.reducedMotion, undefined);

		const validBody = parseAppearanceSettingsBody({ reducedMotion: true });
		assert.deepEqual(validBody, { ok: true, settings: { reducedMotion: true } });

		const badBody = parseAppearanceSettingsBody({ reducedMotion: "always" });
		assert.equal(badBody.ok, false);
	});
});

describe("prefersReducedMotion & DisclosureMotion lifecycle", () => {
	it("respects data-lh-reduced-motion attribute and toggles DisclosureMotion cleanly in keepMounted and unmountWhenClosed modes", async () => {
		assert.equal(
			renderToStaticMarkup(
				<DisclosureMotion open={false} unmountWhenClosed testId="unmounted-cold">
					<span>Hidden on cold SSR</span>
				</DisclosureMotion>,
			),
			"",
		);

		const keptHtml = renderToStaticMarkup(
			<DisclosureMotion open={false} testId="kept-cold">
				<span>Kept for find-in-page</span>
			</DisclosureMotion>,
		);
		assert.ok(keptHtml.includes("grid-rows-[0fr]"));
		assert.ok(keptHtml.includes("[overflow-anchor:none]"));
		assert.ok(keptHtml.includes("duration-[var(--lh-dur-close)]"));
		assert.ok(keptHtml.includes("inert="));

		const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
		const globals = {
			window,
			document,
			HTMLElement: window.HTMLElement,
			Node: window.Node,
			requestAnimationFrame: (cb: FrameRequestCallback) => {
				cb(0);
				return 1;
			},
			cancelAnimationFrame: () => {},
			IS_REACT_ACT_ENVIRONMENT: true,
		};
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		Object.assign(globalThis, globals);
		const root = createRoot(document.querySelector("#root")!);
		try {
			assert.equal(prefersReducedMotion(), false);
			document.documentElement.dataset.lhReducedMotion = "true";
			assert.equal(prefersReducedMotion(), true);

			await act(async () => {
				root.render(
					<DisclosureMotion open={false} unmountWhenClosed testId="disc">
						<span>Reveal me</span>
					</DisclosureMotion>,
				);
			});
			assert.equal(document.querySelector('[data-testid="disc"]'), null);

			await act(async () => {
				root.render(
					<DisclosureMotion open unmountWhenClosed testId="disc">
						<span>Reveal me</span>
					</DisclosureMotion>,
				);
			});
			const shown = document.querySelector('[data-testid="disc"]')!;
			assert.ok(shown);
			assert.ok(shown.className.includes("grid-rows-[1fr]"));
			assert.ok(shown.className.includes("duration-[var(--lh-dur-open)]"));
			assert.equal(shown.firstElementChild?.hasAttribute("inert"), false);

			await act(async () => {
				root.render(
					<DisclosureMotion open={false} unmountWhenClosed testId="disc">
						<span>Reveal me</span>
					</DisclosureMotion>,
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, MOTION_CONTRACT.durationMs.reduced + 80));
			});
			assert.equal(document.querySelector('[data-testid="disc"]'), null);
		} finally {
			await act(async () => root.unmount());
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});
});
