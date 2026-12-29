/**
 * Curriculum Studio Live Lifecycle & Error Boundary Recovery Regression Suite.
 *
 * Verifies:
 *  1. Mounting `<CurriculumStudio>` in `"draft"` posture (with React.StrictMode)
 *     and clicking "Begin this path" (`POST /api/curricula/[id]/activate`) transitions
 *     live to `"active"` posture (`[data-testid="curriculum-active-studio"]`) with zero
 *     React hook-order errors (regression guard for Minified React error #310).
 *  2. `<GlobalRouteError>` (`app/error.tsx`) never traps the user on an error screen:
 *     clicking "Return Home" navigates to `/`, any subsequent pathname change (sidebar,
 *     history, or Return Home) automatically calls `reset()`, and clicking "Return Home"
 *     while already on `/` calls both `reset()` and `router.refresh()`.
 *  3. Route-scoped `error.tsx` boundaries exist for `/curricula/[id]`, `/chat/[id]`,
 *     `/knowledge`, and `/plugins/[pluginId]/[viewId]`.
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";

import GlobalRouteError from "../app/error.tsx";
import { CurriculumStudio } from "../components/curricula/curriculum-studio.tsx";
import { serializeSessionSeed } from "../components/session-seed.ts";
import type { CurriculumSnapshot } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

function buildSnapshot(status: "draft" | "active"): CurriculumSnapshot {
	const now = "2026-06-01T00:00:00.000Z";
	return {
		curriculum: {
			id: "c_live",
			title: "Linear Algebra From First Principles",
			goal: "Build geometric fluency with eigenvalues and SVD.",
			status,
			architectChatId: "chat_arch_live",
			milestones: [{ id: "m1", title: "Foundations", orderIndex: 0 }],
			pendingPatch: null,
			currentRevision: status === "active" ? 2 : 1,
			createdAt: now,
			updatedAt: now,
		},
		units: [
			{
				id: "u_1",
				curriculumId: "c_live",
				slug: "vector-spaces",
				title: "Vector Spaces & Linear Combinations",
				summary: "Understand span, basis, and dimension geometrically.",
				milestoneId: "m1",
				orderIndex: 0,
				prereqIds: [],
				objectives: [
					{ id: "o1", text: "Determine whether vectors are linearly independent", status: "unassessed" },
				],
				status: "not_started",
				skyNodeIds: [],
				revisitDueAt: null,
				revisitStage: 0,
				revisitFlaggedReason: null,
				learnerNotes: "",
				createdAt: now,
				updatedAt: now,
			},
		],
		sessions: [],
		sources: [
			{
				curriculumId: "c_live",
				corpusSourceId: "src_1",
				contextMode: "summary",
				addedAt: now,
				source: {
					id: "src_1",
					title: "Linear Algebra Done Right",
					format: "pdf",
					storageKind: "blob",
					fileSizeBytes: 120_000,
					outline: [],
					pageCount: 12,
					createdAt: now,
					updatedAt: now,
				},
			},
		],
		upNextUnitIds: ["u_1"],
		skyNodeNames: {},
	};
}

describe("CurriculumStudio — Draft -> Active live transition (React #310 regression)", () => {
	it("transitions cleanly from draft shaping room to active studio on clicking Begin this path", async () => {
		const draftSnapshot = buildSnapshot("draft");
		const activeSnapshot = buildSnapshot("active");
		const architectSeedJson = serializeSessionSeed({
			chatId: "chat_arch_live",
			title: draftSnapshot.curriculum.title,
			kind: "curriculum-architect",
			initialPluginDisabled: false,
			initialMessages: [],
			initialHasMore: false,
			initialOldestSeq: 0,
			initialTotalMessages: 0,
			initialPrefixPhase: "probe",
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialError: undefined,
			initialConfigured: true,
			initialModels: undefined,
			initialChatSettings: {},
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: false,
			initialCompanionWidthPx: 320,
		});

		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		let activateCalls = 0;
		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<SearchParamsContext.Provider value={new URLSearchParams()}>
					<CurriculumStudio
						initialSnapshot={draftSnapshot}
						architectSeedJson={architectSeedJson}
					/>
				</SearchParamsContext.Provider>,
				{
					strictMode: true,
					pathname: "/curricula/c_live",
					prepareDom(dom) {
						const prototype = dom.window.HTMLElement.prototype;
						const saved = [
							[dom.window, "location"],
							[dom.window, "localStorage"],
							[dom.window, "scrollTo"],
							[prototype, "getAnimations"],
							[prototype, "offsetWidth"],
						].map(([object, key]) => ({
							object: object as object,
							key: key as string,
							descriptor: Object.getOwnPropertyDescriptor(object, key as string),
						}));
						const values = new Map<string, string>();
						Object.defineProperty(dom.window, "location", {
							configurable: true,
							value: new URL("http://fixture/curricula/c_live"),
						});
						Object.defineProperty(dom.window, "localStorage", {
							configurable: true,
							value: {
								getItem: (key: string) => values.get(key) ?? null,
								setItem: (key: string, value: string) => values.set(key, value),
								removeItem: (key: string) => values.delete(key),
							},
						});
						Object.defineProperty(dom.window, "scrollTo", { configurable: true, value: () => {} });
						Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
						Object.defineProperty(prototype, "offsetWidth", {
							configurable: true,
							get() {
								return this.clientWidth;
							},
						});
						return () => {
							for (const { object, key, descriptor } of saved) {
								if (descriptor) Object.defineProperty(object, key, descriptor);
								else Reflect.deleteProperty(object, key);
							}
						};
					},
					fetch: async (input, init) => {
						const url = String(input);
						if (url === "/api/curricula/c_live/activate" && init?.method === "POST") {
							activateCalls++;
							return Response.json(activeSnapshot);
						}
						if (url === "/api/curricula/c_live") return Response.json(activeSnapshot);
						if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
						if (url === "/api/settings") return Response.json({});
						if (url === "/api/chats/chat_arch_live") return Response.json({ id: "chat_arch_live", messages: [] });
						if (url === "/api/chats/chat_arch_live/side-chats") return Response.json({ threads: [] });
						if (url === "/api/jobs?chatId=chat_arch_live") return Response.json({ jobs: [], turnInFlight: false });
						return Response.json({});
					},
				},
			);

			assert.ok(
				fixture.document.querySelector('[data-testid="curriculum-shaping-room"]'),
				"Must start in Draft shaping room",
			);
			const beginBtn = fixture.document.querySelector<HTMLButtonElement>('[data-testid="curriculum-begin-path"]');
			assert.ok(beginBtn, "Draft shaping room must expose Begin this path CTA");

			await fixture.click(beginBtn);
			// Flush async fetch + state transition inside act().
			await act(async () => {
				await new Promise((r) => setTimeout(r, 25));
			});

			assert.equal(activateCalls, 1, "Clicking Begin this path must call POST /activate once");
			assert.ok(
				fixture.document.querySelector('[data-testid="curriculum-active-studio"]'),
				"Must render active studio immediately without throwing React Error #310",
			);
			assert.equal(
				fixture.document.querySelector('[data-testid="curriculum-shaping-room"]'),
				null,
				"Draft shaping room must unmount after activation",
			);
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});

describe("GlobalRouteError — Navigation & Error Boundary Recovery", () => {
	it("auto-resets on pathname change and recovers cleanly when clicking Return Home", async () => {
		const dom = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
		const globals = {
			window: dom.window,
			self: dom.window,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			IS_REACT_ACT_ENVIRONMENT: true,
		};
		const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		const savedConsoleError = console.error;
		console.error = () => {};
		Object.assign(globalThis, globals);

		const pushed: string[] = [];
		let refreshes = 0;
		let resets = 0;
		const router = {
			bfcacheId: "fixture",
			back() {},
			forward() {},
			refresh() {
				refreshes++;
			},
			hmrRefresh() {},
			push(href: string) {
				pushed.push(href);
			},
			replace() {},
			async prefetch() {},
		};
		const root = createRoot(dom.document.querySelector("#root")!);
		const err = new Error("Simulated route crash");

		const renderAt = async (pathname: string) => {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value={pathname}>
							<GlobalRouteError error={err} reset={() => { resets++; }} />
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
			});
		};

		try {
			// 1. Caught on a curriculum route: Return Home navigates to `/`, and pathname change resets boundary.
			await renderAt("/curricula/c_live");
			const buttons = [...dom.document.querySelectorAll("button")];
			const homeBtn = buttons.find((b) => b.textContent?.includes("Return Home"));
			assert.ok(homeBtn, "Must render Return Home button");

			await act(async () => {
				homeBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
			});
			assert.deepEqual(pushed, ["/"], "Clicking Return Home off-root must navigate to /");
			assert.equal(resets, 0, "Must wait for route pathname change before resetting off-root");

			// Simulate App Router completing navigation to `/` (or sidebar click to any other route).
			await renderAt("/");
			assert.equal(resets, 1, "Changing pathname must auto-call reset() so user is never trapped");

			// 2. If already on `/`, clicking Return Home resets and refreshes immediately.
			const homeBtnOnRoot = [...dom.document.querySelectorAll("button")].find((b) =>
				b.textContent?.includes("Return Home"),
			)!;
			await act(async () => {
				homeBtnOnRoot.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
			});
			assert.equal(resets, 2, "Clicking Return Home on / must call reset()");
			assert.equal(refreshes, 1, "Clicking Return Home on / must call router.refresh()");
		} finally {
			await act(async () => {
				root.unmount();
			});
			console.error = savedConsoleError;
			for (const [k, desc] of saved) {
				if (desc) Object.defineProperty(globalThis, k, desc);
				else Reflect.deleteProperty(globalThis, k);
			}
		}
	});

	it("registers route-scoped error boundaries for rooms so room crashes never trap Home", () => {
		for (const rel of [
			"app/curricula/[id]/error.tsx",
			"app/chat/[id]/error.tsx",
			"app/knowledge/error.tsx",
			"app/plugins/[pluginId]/[viewId]/error.tsx",
		]) {
			const full = path.resolve(rel);
			assert.equal(fs.existsSync(full), true, `${rel} must exist`);
			const content = fs.readFileSync(full, "utf8");
			assert.ok(content.includes('"use client"'), `${rel} must be a Client Component`);
		}
	});
});
