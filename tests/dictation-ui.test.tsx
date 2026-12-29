import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import {
	DICTATION_KEYLESS,
	DictationBar,
	DictationStatusPill,
	SILENT_MIC_WARNING_MS,
	VoiceMeter,
	VoiceMicControl,
	type Dictation,
} from "../components/dictation.tsx";
import { VOICE } from "../components/teacher-voice.ts";

function makeDictation(overrides: Partial<Dictation> = {}): Dictation {
	return {
		phase: "idle",
		destinationId: "main",
		active: false,
		blocked: false,
		error: null,
		levelRef: { current: 0 },
		peakLevelRef: { current: 0 },
		startedAt: null,
		heardAudio: false,
		reconnecting: false,
		outcome: null,
		toggle: () => {},
		stop: () => {},
		finish: async () => {},
		cancel: () => {},
		clearError: () => {},
		clearOutcome: () => {},
		toggleFor: () => {},
		finishFor: async () => {},
		...overrides,
	};
}

function docFor(node: React.ReactNode) {
	return parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;
}

describe("VoiceMicControl — centralized 7-state visual grammar", () => {
	it("idle renders quiet MicIcon button with no capsule chrome or whisper", () => {
		const doc = docFor(<VoiceMicControl dictation={makeDictation()} />);
		const btn = doc.querySelector('[data-testid="dictation-toggle"]')!;
		assert.ok(btn);
		assert.equal(btn.getAttribute("aria-pressed"), "false");
		assert.equal(btn.getAttribute("aria-label"), VOICE.mic.idleTooltip);
		assert.equal(doc.querySelector('[data-testid="dictation-toggle-discard"]'), null);
		assert.equal(doc.querySelector('[data-testid="dictation-toggle-whisper"]'), null);
		assert.equal(doc.querySelector('[role="status"]'), null);
	});

	it("connecting renders Opening… with spinner, aria-busy, and clickable Abort ×", () => {
		const doc = docFor(<VoiceMicControl dictation={makeDictation({ phase: "connecting", active: true })} />);
		const btn = doc.querySelector('[data-testid="dictation-toggle"]')!;
		assert.equal(btn.getAttribute("aria-busy"), "true");
		assert.equal(btn.getAttribute("aria-label"), VOICE.mic.openingAria);
		assert.ok(btn.textContent?.includes(VOICE.mic.opening));
		assert.ok(doc.querySelector('[data-testid="dictation-toggle-discard"]'));
		assert.equal(doc.querySelector('[data-testid="dictation-elapsed"]'), null, "clock does not start while connecting");
	});

	it("recording renders --ink split capsule with VoiceMeter, tabular-nums elapsed clock, Finish, and Discard ×", () => {
		const now = Date.now();
		const doc = docFor(
			<VoiceMicControl
				dictation={makeDictation({
					phase: "recording",
					active: true,
					startedAt: now - 7_200,
					heardAudio: true,
				})}
			/>,
		);
		const group = doc.querySelector('[role="group"][data-mic-phase="recording"]')!;
		assert.ok(group);
		assert.ok(group.className.includes("bg-[var(--ink-wash)]"));
		assert.ok(group.className.includes("text-[var(--ink)]"));
		assert.equal(group.className.includes("destructive"), false);
		assert.equal(group.className.includes("text-error"), false);

		const meter = doc.querySelector('[data-testid="voice-meter"]')!;
		assert.equal(meter.getAttribute("role"), "meter");
		assert.equal(meter.children.length, 3);

		const elapsed = doc.querySelector('[data-testid="dictation-elapsed"]')!;
		assert.ok(elapsed.classList.contains("lh-data"), "elapsed clock uses tabular-nums lh-data");
		assert.equal(elapsed.textContent, "0:07");

		const finishBtn = doc.querySelector('[data-testid="dictation-toggle"]')!;
		assert.equal(finishBtn.getAttribute("aria-pressed"), "true");
		assert.equal(finishBtn.getAttribute("aria-label"), VOICE.mic.finishAria);
		assert.ok(finishBtn.querySelector("svg.lucide-square"), "Finish uses filled SquareIcon");

		const discardBtn = doc.querySelector('[data-testid="dictation-toggle-discard"]')!;
		assert.equal(discardBtn.getAttribute("aria-label"), VOICE.mic.discardAria);
		assert.ok(discardBtn.querySelector("svg.lucide-x"));
	});

	it("recording switches to --caution when silent past SILENT_MIC_WARNING_MS or while reconnecting", () => {
		const silentDoc = docFor(
			<VoiceMicControl
				dictation={makeDictation({
					phase: "recording",
					active: true,
					startedAt: Date.now() - (SILENT_MIC_WARNING_MS + 400),
					heardAudio: false,
				})}
			/>,
		);
		const silentGroup = silentDoc.querySelector('[data-mic-phase="recording"]')!;
		assert.ok(silentGroup.className.includes("text-[var(--caution)]"));

		const reconDoc = docFor(
			<VoiceMicControl
				dictation={makeDictation({
					phase: "recording",
					active: true,
					startedAt: Date.now() - 1000,
					heardAudio: true,
					reconnecting: true,
				})}
			/>,
		);
		assert.ok(reconDoc.querySelector('[data-mic-phase="recording"]')!.className.includes("text-[var(--caution)]"));
		assert.ok(reconDoc.body.textContent?.includes(VOICE.mic.reconnecting));
	});

	it("stopping renders crisp full-opacity Transcribing… (never dimmed) with clickable Cancel ×", () => {
		const doc = docFor(<VoiceMicControl dictation={makeDictation({ phase: "stopping", active: true })} />);
		const btn = doc.querySelector('[data-testid="dictation-toggle"]')!;
		assert.equal(btn.getAttribute("aria-busy"), "true");
		assert.ok(btn.hasAttribute("disabled"), "prevents double-stop clicks");
		assert.equal(btn.className.includes("disabled:opacity-40"), false, "Transcribing… stays crisp full opacity");
		assert.ok(btn.textContent?.includes(VOICE.mic.transcribing));
		const discard = doc.querySelector('[data-testid="dictation-toggle-discard"]')!;
		assert.equal(discard.hasAttribute("disabled"), false, "Cancel × remains clickable during hung flush");
	});

	it("compact size omits text strings and elapsed clock while keeping live VoiceMeter and aria labels", () => {
		const recDoc = docFor(
			<VoiceMicControl
				size="compact"
				dictation={makeDictation({ phase: "recording", active: true, startedAt: Date.now() - 5000, heardAudio: true })}
			/>,
		);
		assert.ok(recDoc.querySelector('[data-testid="voice-meter"]'));
		assert.equal(recDoc.querySelector('[data-testid="dictation-elapsed"]'), null);
		const stopDoc = docFor(
			<VoiceMicControl size="compact" dictation={makeDictation({ phase: "stopping", active: true })} />,
		);
		assert.equal(stopDoc.querySelector('[data-testid="dictation-toggle"]')!.textContent?.includes(VOICE.mic.transcribing), false);
		assert.equal(stopDoc.querySelector('[data-testid="dictation-toggle"]')!.getAttribute("aria-label"), VOICE.mic.transcribing);
	});

	it("renders transient closure whispers for empty, silent-mic, and discarded — and none for inserted", () => {
		const emptyDoc = docFor(
			<VoiceMicControl dictation={makeDictation({ outcome: { kind: "empty", destinationId: "main", at: Date.now() } })} />,
		);
		assert.equal(emptyDoc.querySelector('[data-testid="dictation-toggle-whisper"]')!.textContent, VOICE.mic.nothingHeard);

		const silentDoc = docFor(
			<VoiceMicControl dictation={makeDictation({ outcome: { kind: "silent-mic", destinationId: "main", at: Date.now() } })} />,
		);
		const silentWhisper = silentDoc.querySelector('[data-testid="dictation-toggle-whisper"]')!;
		assert.equal(silentWhisper.textContent, VOICE.mic.micSilent);
		assert.ok(silentWhisper.className.includes("text-[var(--caution)]"));

		const discDoc = docFor(
			<VoiceMicControl dictation={makeDictation({ outcome: { kind: "discarded", destinationId: "main", at: Date.now() } })} />,
		);
		assert.equal(discDoc.querySelector('[data-testid="dictation-toggle-whisper"]')!.textContent, VOICE.mic.discarded);

		const insDoc = docFor(
			<VoiceMicControl dictation={makeDictation({ outcome: { kind: "inserted", destinationId: "main", at: Date.now() } })} />,
		);
		assert.equal(insDoc.querySelector('[data-testid="dictation-toggle-whisper"]'), null);
		assert.ok(insDoc.querySelector('[aria-live="polite"]')!.textContent?.includes(VOICE.mic.insertedSr));
	});

	it("never lies that Esc finishes dictation across any component or state", () => {
		const states: Dictation[] = [
			makeDictation(),
			makeDictation({ phase: "connecting", active: true }),
			makeDictation({ phase: "recording", active: true, startedAt: Date.now() - 4000, heardAudio: true }),
			makeDictation({ phase: "stopping", active: true }),
		];
		for (const d of states) {
			const html =
				renderToStaticMarkup(<VoiceMicControl dictation={d} />) +
				renderToStaticMarkup(<DictationStatusPill dictation={d} />) +
				renderToStaticMarkup(<DictationBar dictation={d} />);
			assert.doesNotMatch(html, /Esc to finish|Stop speaking \(Esc\)|Stop dictation \(Esc\)/i);
		}
	});
});

describe("DictationStatusPill — escalation-only (zero double-signaling)", () => {
	it("renders nothing during normal idle, connecting, recording, or stopping", () => {
		assert.equal(renderToStaticMarkup(<DictationStatusPill dictation={makeDictation()} />), "");
		assert.equal(renderToStaticMarkup(<DictationStatusPill dictation={makeDictation({ phase: "connecting", active: true })} />), "");
		assert.equal(
			renderToStaticMarkup(
				<DictationStatusPill dictation={makeDictation({ phase: "recording", active: true, startedAt: Date.now() - 1000, heardAudio: true })} />,
			),
			"",
		);
		assert.equal(renderToStaticMarkup(<DictationStatusPill dictation={makeDictation({ phase: "stopping", active: true })} />), "");
	});

	it("renders escalation pill for keyless, errors, reconnecting, and silent-mic warnings", () => {
		const keylessDoc = docFor(<DictationStatusPill dictation={makeDictation({ error: DICTATION_KEYLESS })} />);
		const keylessEl = keylessDoc.querySelector('[data-testid="dictation-escalation"]')!;
		assert.equal(keylessEl.textContent, "Voice dictation uses Deepgram — Set up");
		assert.ok(keylessEl.querySelector("svg.lucide-arrow-right"), "uses drawn Lucide ArrowRightIcon instead of Unicode glyph");

		const errDoc = docFor(<DictationStatusPill dictation={makeDictation({ error: VOICE.mic.permissionDenied })} />);
		assert.equal(errDoc.querySelector('[data-testid="dictation-escalation"]')!.textContent, VOICE.mic.permissionDenied);

		const reconDoc = docFor(
			<DictationStatusPill dictation={makeDictation({ phase: "recording", active: true, reconnecting: true })} />,
		);
		assert.equal(reconDoc.querySelector('[data-testid="dictation-escalation"]')!.textContent, VOICE.mic.reconnecting);

		const silentDoc = docFor(
			<DictationStatusPill
				dictation={makeDictation({
					phase: "recording",
					active: true,
					startedAt: Date.now() - (SILENT_MIC_WARNING_MS + 500),
					heardAudio: false,
				})}
			/>,
		);
		assert.equal(silentDoc.querySelector('[data-testid="dictation-escalation"]')!.textContent, VOICE.mic.listeningNoAudioTooltip);
	});
});

describe("DictationBar — unified classroom plugin bar", () => {
	it("uses --ink classroom tokens, elapsed clock, crisp Transcribing…, and Discard × with zero red destructive styling", () => {
		const recDoc = docFor(
			<DictationBar dictation={makeDictation({ phase: "recording", active: true, startedAt: Date.now() - 12_000, heardAudio: true })} />,
		);
		const bar = recDoc.querySelector('[data-testid="dictation-bar"]')!;
		assert.ok(bar.className.includes("bg-[var(--ink-wash)]"));
		assert.equal(bar.className.includes("destructive"), false);
		assert.equal(recDoc.querySelector('[data-testid="dictation-elapsed"]')!.textContent, "0:12");
		assert.ok(recDoc.querySelector('[data-testid="dictation-meter"]'));
		assert.ok(recDoc.querySelector('[data-testid="dictation-discard"]'));

		const stopDoc = docFor(<DictationBar dictation={makeDictation({ phase: "stopping", active: true })} />);
		assert.ok(stopDoc.querySelector('[data-testid="dictation-toggle"]')!.textContent?.includes(VOICE.mic.transcribing));
	});
});

let disposeDom: (() => Promise<void>) | undefined;
afterEach(async () => {
	await disposeDom?.();
	disposeDom = undefined;
});

test("VoiceMeter updates aria-valuenow and CSS bar height variable from live 60ms RMS frames", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React,
		window: dom.window,
		document: dom.document,
		navigator: { userAgent: "", platform: "" },
		IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	const levelRef = { current: 0 };
	disposeDom = async () => {
		await act(async () => root.unmount());
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	await act(async () => root.render(<VoiceMeter levelRef={levelRef} active testId="test-meter" />));
	const meter = () => document.querySelector('[data-testid="test-meter"]')!;
	assert.equal(meter().getAttribute("aria-valuenow"), "0");
	const quietStyle = meter().children[1]!.getAttribute("style");

	levelRef.current = 0.5;
	await act(async () => t.mock.timers.tick(60));
	assert.equal(meter().getAttribute("aria-valuenow"), "100");
	const loudStyle = meter().children[1]!.getAttribute("style");
	assert.notEqual(loudStyle, quietStyle);

	levelRef.current = 0;
	await act(async () => t.mock.timers.tick(60));
	assert.equal(meter().getAttribute("aria-valuenow"), "0");
});
