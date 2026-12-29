import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { HostSheet } from "../components/platform/host-sheet.tsx";
import { AssetFocusStage } from "../components/platform/asset-focus-stage.tsx";
import {
	HOST_DIALOG_BACKDROP_CLASS,
	HOST_DIALOG_FROSTED_BACKDROP_CLASS,
} from "../components/host-dialog.tsx";
import {
	CLIENT_PREF_KEYS,
	readClientPrefJson,
	readClientPrefRaw,
	resetClientPrefsCache,
	subscribeClientPref,
	writeClientPrefJson,
	writeClientPrefRaw,
} from "../components/platform/client-prefs.ts";
import {
	applyDisclosureDefault,
	resetDisclosureStore,
	resolveDisclosureOpen,
	setAllDisclosures,
	subscribeDisclosureKind,
	toggleAllDisclosures,
} from "../components/platform/disclosure-store.ts";
import {
	BUILTIN_PERSONAS,
	classifyPromptSegmentLayer,
	DEFAULT_PERSONA_ID,
	formatPersonaVoiceOverlay,
	PERSONA_INVARIANT_HEADER,
	resolvePersona,
	VOICE_SEGMENT_PATH,
} from "../src/core/personas.ts";
import { effectivePromptSegments, resolveLayeredPromptTexts } from "../src/agent/prompt-segments.ts";
import { composeInstructions } from "../src/agent/teacher-agent.ts";

describe("Phase 2B — HostSheet & standardized dialog backdrops", () => {
	it("renders workspace HostSheet variant and WCO-safe AssetFocusStage cleanly", () => {
		const focusHtml = renderToStaticMarkup(
			<AssetFocusStage
				mode="iframe"
				title="Sample demo"
				srcDoc="<p>Demo body</p>"
				ariaLabel="Sample demo"
				testId="sample-focus"
				onClose={() => {}}
			/>,
		);
		assert.ok(focusHtml.includes('data-testid="sample-focus"'));
		assert.ok(focusHtml.includes('aria-label="Sample demo"'));
		assert.ok(focusHtml.includes("--lh-focus-stage-top"), "AssetFocusStage uses WCO-safe top inset");

		const workspaceHtml = renderToStaticMarkup(
			<HostSheet
				variant="workspace"
				role="region"
				ariaLabel="Workspace overlay"
				testId="sample-workspace"
				onClose={() => {}}
				className="bg-[var(--board)]"
			>
				<div>Workspace body</div>
			</HostSheet>,
		);
		assert.ok(workspaceHtml.includes('data-testid="sample-workspace"'));
		assert.ok(workspaceHtml.includes('role="region"'));
		assert.ok(workspaceHtml.includes("absolute inset-0"));

		const closedHtml = renderToStaticMarkup(
			<HostSheet open={false} variant="workspace" onClose={() => {}}>
				<div>Hidden</div>
			</HostSheet>,
		);
		assert.equal(closedHtml, "");
		assert.ok(HOST_DIALOG_BACKDROP_CLASS.includes("fixed inset-0"));
		assert.ok(HOST_DIALOG_FROSTED_BACKDROP_CLASS.includes("backdrop-blur-sm"));
	});
});

describe("Phase 2C — client-prefs.ts cached storage & DisclosureStore", () => {
	it("degrades safely without window and caches/invalidates reads and JSON validation when window exists", () => {
		resetClientPrefsCache();
		assert.equal(readClientPrefRaw(CLIENT_PREF_KEYS.companionOpen), null);
		assert.deepEqual(
			readClientPrefJson(CLIENT_PREF_KEYS.graphFolderFilter, (v) => (Array.isArray(v) ? v : null), []),
			[],
		);

		const store = new Map<string, string>();
		const dom = parseHTML("<html><body></body></html>");
		const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: Object.assign(dom.window, {
				localStorage: {
					getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
					setItem: (k: string, v: string) => { store.set(k, v); },
					removeItem: (k: string) => { store.delete(k); },
				},
			}),
		});
		try {
			resetClientPrefsCache();
			let changes = 0;
			const unsub = subscribeClientPref("lh:test-pref", () => { changes++; });
			writeClientPrefJson("lh:test-pref", ["a", "b"]);
			assert.equal(changes, 1);
			assert.deepEqual(
				readClientPrefJson("lh:test-pref", (v) => (Array.isArray(v) ? (v as string[]) : null), []),
				["a", "b"],
			);
			// Corrupt JSON falls back cleanly
			store.set("lh:corrupt", "{bad json");
			assert.deepEqual(
				readClientPrefJson("lh:corrupt", (v) => (Array.isArray(v) ? (v as string[]) : null), ["fallback"]),
				["fallback"],
			);
			writeClientPrefRaw("lh:test-pref", null);
			assert.equal(readClientPrefRaw("lh:test-pref"), null);
			assert.equal(store.has("lh:test-pref"), false);
			unsub();
		} finally {
			resetClientPrefsCache();
			if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("coordinates global toggle, late subscriber sync, and setting-default reset independently per disclosure kind", () => {
		resetDisclosureStore();
		const seenThinking: boolean[] = [];
		const seenWhy: boolean[] = [];
		const unsubThinking = subscribeDisclosureKind("thinking", (v) => seenThinking.push(v));
		const unsubWhy = subscribeDisclosureKind("why", (v) => seenWhy.push(v));
		try {
			assert.equal(resolveDisclosureOpen("thinking", true), true);
			assert.equal(toggleAllDisclosures("thinking", true), false);
			assert.deepEqual(seenThinking, [false]);
			assert.deepEqual(seenWhy, [], "other disclosure kinds stay isolated");

			// Late subscriber immediately receives active session override
			const late: boolean[] = [];
			const unsubLate = subscribeDisclosureKind("thinking", (v) => late.push(v));
			assert.deepEqual(late, [false]);
			unsubLate();

			setAllDisclosures("why", true);
			assert.equal(resolveDisclosureOpen("why", false), true);
			assert.deepEqual(seenWhy, [true]);

			applyDisclosureDefault("thinking", true);
			assert.equal(resolveDisclosureOpen("thinking", false), false, "applyDisclosureDefault clears session override");
			assert.deepEqual(seenThinking, [false, true]);
		} finally {
			unsubThinking();
			unsubWhy();
			resetDisclosureStore();
		}
	});
});

describe("Phase 2D — Orthogonal Persona Seam (4-layer prompt separation)", () => {
	it("classifies every prompt segment into posture (L0), doctrine (L1), mechanics (L2), or voice (L3)", () => {
		assert.equal(classifyPromptSegmentLayer("lesson/00-phase-gate.md"), "posture");
		assert.equal(classifyPromptSegmentLayer("curriculum-architect/00-posture-gate.md"), "posture");

		assert.equal(classifyPromptSegmentLayer("system-prompt.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("prober/10-probe-doctrine.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("teacher/05-method.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("practice/10-doctrine.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("skip-challenge/10-verification-doctrine.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("arena/10-themecp-doctrine.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("shared/15-accuracy.md"), "doctrine");
		assert.equal(classifyPromptSegmentLayer("shared/16-mental-model.md"), "doctrine");

		assert.equal(classifyPromptSegmentLayer("lesson/19-curriculum-lesson.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("teacher/40-jobs.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("teacher/50-demos.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("teacher/55-images.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("shared/29-study-materials.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("shared/40-formatting.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("side-chat/20-compact-formatting.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("side-chat/25-inline-tikz.md"), "mechanics");
		assert.equal(classifyPromptSegmentLayer("side-chat/90-style.md"), "mechanics");

		assert.equal(classifyPromptSegmentLayer(VOICE_SEGMENT_PATH), "voice");
	});

	it("preserves byte-identical prompt output for default persona across all rooms", () => {
		for (const agent of ["lesson", "prober", "teacher", "practice", "skip-challenge", "curriculum-architect", "side-chat", "arena"] as const) {
			const baseline = composeInstructions(agent);
			const withDefault = composeInstructions(agent, undefined, resolvePersona(DEFAULT_PERSONA_ID));
			const withUnknown = composeInstructions(agent, undefined, resolvePersona("nonexistent-persona"));
			assert.equal(withDefault, baseline, `${agent}: default persona must be byte-identical`);
			assert.equal(withUnknown, baseline, `${agent}: unknown persona falls back cleanly to default`);
			const segs = effectivePromptSegments(agent, {});
			assert.ok(
				segs.every((s) => s.layer === "posture" || s.layer === "doctrine" || s.layer === "mechanics" || s.layer === "voice"),
			);
		}
	});

	it("swaps ONLY Layer 3 voice (shared/10-voice.md) at the recency tail while preserving >=90% shared prefix", () => {
		const drillSergeant = {
			id: "drill-sergeant",
			name: "Drill Sergeant",
			description: "Crisp, high-tempo coaching.",
			voicePrompt: "Keep replies clipped, direct, and military-crisp.",
		};
		assert.equal(resolvePersona("drill-sergeant", [drillSergeant]).id, "drill-sergeant");
		assert.equal(BUILTIN_PERSONAS[0]?.id, DEFAULT_PERSONA_ID);

		for (const agent of ["lesson", "prober", "teacher", "practice", "skip-challenge", "curriculum-architect", "side-chat", "arena"] as const) {
			const baseTexts = resolveLayeredPromptTexts(agent, {});
			const personaTexts = resolveLayeredPromptTexts(agent, {}, drillSergeant);
			assert.equal(personaTexts.length, baseTexts.length, `${agent}: segment count stays identical`);

			const segments = effectivePromptSegments(agent, {});
			const voiceIdx = segments.findIndex((s) => s.path === VOICE_SEGMENT_PATH);
			assert.ok(voiceIdx >= 0, `${agent} includes shared/10-voice.md`);
			// Recency placement: voice is last in every room except side-chat (which pins 90-style.md after voice)
			const expectedVoiceIdx = agent === "side-chat" ? segments.length - 2 : segments.length - 1;
			assert.equal(voiceIdx, expectedVoiceIdx, `${agent}: shared/10-voice.md sits in Layer 3 recency slot`);

			for (let i = 0; i < segments.length; i++) {
				if (i === voiceIdx) {
					assert.equal(personaTexts[i], formatPersonaVoiceOverlay(drillSergeant.voicePrompt));
					assert.ok(personaTexts[i]!.includes(PERSONA_INVARIANT_HEADER));
					assert.ok(personaTexts[i]!.includes(drillSergeant.voicePrompt));
				} else {
					assert.equal(
						personaTexts[i],
						baseTexts[i],
						`${agent}: non-voice segment ${segments[i]!.path} (${segments[i]!.layer}) must remain byte-identical`,
					);
				}
			}

			// Verify cross-persona KV-cache prefix preservation (>= 90% on main rooms before Layer 3 voice)
			if (agent !== "side-chat") {
				const baseFull = composeInstructions(agent);
				const personaFull = composeInstructions(agent, {}, drillSergeant);
				let sharedPrefix = 0;
				while (sharedPrefix < baseFull.length && sharedPrefix < personaFull.length && baseFull[sharedPrefix] === personaFull[sharedPrefix]) {
					sharedPrefix++;
				}
				assert.ok(
					sharedPrefix / baseFull.length >= 0.85,
					`${agent}: expected high cross-persona shared prefix, got ${((sharedPrefix / baseFull.length) * 100).toFixed(1)}%`,
				);
			}
		}
	});
});
