import React, { act } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import {
	DICTATION_KEYLESS,
	finishDictation,
	formatDictationElapsed,
	humanizeDictationError,
	scopeDictation,
	SILENT_MIC_OUTCOME_MIN_MS,
	useDictation,
	useDictationTarget,
	type Dictation,
} from "../components/dictation.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import { notifySettingsSaved } from "../components/settings-signal.ts";
import { useDictationLanguage } from "../components/dictation-preference.ts";
import { isDictationActive, useDictationActive } from "../components/dictation-state.ts";
import type { UserSettings } from "../src/core/index.ts";

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => { resolve = done; });
	return { promise, resolve };
}

class Socket extends EventTarget {
	static CONNECTING = 0;
	static OPEN = 1;
	static all: Socket[] = [];
	readyState = Socket.CONNECTING;
	sent: unknown[] = [];
	constructor(readonly url: string, readonly protocols: string[]) { super(); Socket.all.push(this); }
	get language() { return new URL(this.url).searchParams.get("language"); }
	send(data: unknown) { this.sent.push(data); }
	close() { this.readyState = 3; }
	open() { this.readyState = Socket.OPEN; this.dispatchEvent(new Event("open")); }
	end(code = 1000) { this.close(); this.dispatchEvent(Object.assign(new Event("close"), { code })); }
	final(text: string) {
		this.dispatchEvent(Object.assign(new Event("message"), {
			data: JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: text }] } }),
		}));
	}
}

class AudioGraph {
	state = "running";
	destination = {};
	audioWorklet = { addModule: async () => {} };
	createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
}
class Worklet {
	static latest: Worklet | null = null;
	port: { onmessage?: (e: { data: unknown }) => void } = {};
	constructor() { Worklet.latest = this; }
	emitLevel(rms: number) { this.port.onmessage?.({ data: { type: "level", rms } }); }
	connect() {}
	disconnect() {}
}

const globals = globalThis as Record<string, unknown>;
let restore: (() => void) | undefined;
let dispose: (() => Promise<void>) | undefined;

async function fixture(language: "pl" | "en" = "pl", delayedRead?: Promise<Response>) {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const state = {
		record: { version: 1, dictation: { language } } as UserSettings,
		nextRead: delayedRead,
		nextWrite: undefined as Promise<Response> | undefined,
		nextMic: undefined as Promise<{ getTracks: () => { stop: () => void }[] }> | undefined,
		readFails: false,
		reads: 0,
		active: false,
		captures: 0,
		stops: 0,
		appends: [] as string[],
		claimed: undefined as ((text: string) => void) | undefined,
	};
	Socket.all = [];
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React, window: dom.window, document: dom.document, CustomEvent: dom.window.CustomEvent,
		navigator: { userAgent: "", platform: "", mediaDevices: { getUserMedia: async () => {
			state.captures++;
			if (state.nextMic) return state.nextMic;
			return { getTracks: () => [{ stop() { state.stops++; } }] };
		} } },
		WebSocket: Socket, AudioContext: AudioGraph, AudioWorkletNode: Worklet,
		IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async (url: string, init?: RequestInit) => {
			if (url === "/api/stt/token" || url.startsWith("/api/stt/token?")) return Response.json({ token: "test-token" });
			if (url === "/api/settings") {
				state.reads++;
				if (state.nextRead) { const response = state.nextRead; state.nextRead = undefined; return response; }
				return state.readFails ? Response.json({}, { status: 500 }) : Response.json({ settings: state.record });
			}
			assert.equal(url, "/api/settings/dictation");
			assert.equal(init?.method, "PUT");
			if (state.nextWrite) { const response = state.nextWrite; state.nextWrite = undefined; return response; }
			state.record = { ...state.record, dictation: JSON.parse(init.body as string) };
			return Response.json({ settings: state.record });
		},
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	restore = () => {
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete globals[key];
		}
	};
	const { createRoot } = await import("react-dom/client");
	let latest!: Dictation;
	let setting!: ReturnType<typeof useDictationLanguage>;
	function Harness() {
		const claimed = state.claimed;
		useDictationTarget(React.useCallback((text: string) => claimed?.(text), [claimed]), !!claimed);
		latest = useDictation({ append: (text) => state.appends.push(text) });
		setting = useDictationLanguage();
		state.active = useDictationActive();
		return null;
	}
	let root = createRoot(document.getElementById("root")!);
	let firstMount = true;
	const mount = async () => {
		await act(async () => { root.render(<Harness />); });
		// Each fixture is a new server record. Explicitly invalidate a prior
		// fixture's window-lifetime cache, but do not refetch on remounts.
		if (firstMount && setting.language !== undefined) {
			await act(async () => { notifySettingsSaved("dictation"); });
		}
		firstMount = false;
	};
	dispose = async () => { await act(async () => { root.unmount(); }); };
	return {
		state,
		get dictation() { return latest; },
		get setting() { return setting; },
		mount,
		unmount: () => dispose!(),
		remount: async () => {
			await dispose!();
			root = createRoot(document.getElementById("root")!);
			await mount();
		},
	};
}

afterEach(async () => { await dispose?.(); restore?.(); dispose = undefined; restore = undefined; });

test("side recording has a fixed destination, and main finish never waits for or stops it", async () => {
	const f = await fixture(); await f.mount();
	const side: string[] = []; const other: string[] = [];
	await act(async () => { f.dictation.toggleFor({ id: "side:first", append: (text) => { side.push(text); } }); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("Side words"); });
	assert.equal(f.dictation.destinationId, "side:first");
	await act(async () => { await finishDictation(); await f.dictation.finishFor("side:another"); });
	assert.equal(f.dictation.phase, "recording");
	assert.deepEqual(side, []);
	// A shortcut at another focused input stops the current run, not a second capture.
	await act(async () => { f.dictation.toggleFor({ id: "side:another", append: (text) => { other.push(text); } }); });
	assert.equal(f.dictation.phase, "stopping"); assert.equal(f.state.captures, 1);
	await act(async () => { socket.final("final tail"); socket.end(); });
	assert.deepEqual(side, ["Side words final tail"]); assert.deepEqual(other, []); assert.deepEqual(f.state.appends, []);
});

test("side finish waits for final speech and flushes once into its original saved draft", async () => {
	const f = await fixture(); await f.mount(); const side: string[] = [];
	await act(async () => { f.dictation.toggleFor({ id: "side:thread", append: (text) => { side.push(text); } }); });
	const socket = Socket.all[0]!; await act(async () => { socket.open(); socket.final("Closing"); });
	let finished = false; let done!: Promise<void>;
	await act(async () => { done = f.dictation.finishFor("side:thread").then(() => { finished = true; }); });
	assert.equal(finished, false); assert.deepEqual(side, []);
	await act(async () => { socket.final("words"); socket.end(); await done; });
	assert.equal(finished, true); assert.deepEqual(side, ["Closing words"]);
	await act(async () => { await f.dictation.finishFor("side:thread"); });
	assert.deepEqual(side, ["Closing words"]);
});

test("closing side recording during microphone setup cannot leave a late live capture", async () => {
	const f = await fixture(); const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = mic.promise; await f.mount();
	await act(async () => { f.dictation.toggleFor({ id: "side:connecting", append: (text) => { f.state.appends.push(text); } }); });
	assert.equal(f.dictation.phase, "connecting");
	await act(async () => { await f.dictation.finishFor("side:connecting"); });
	assert.equal(f.dictation.phase, "idle");
	await act(async () => { mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
	assert.equal(f.state.stops, 1); assert.equal(Socket.all.length, 0); assert.deepEqual(f.state.appends, []);
});

test("main recording retains its starting question field when later focus/claims change", async () => {
	const f = await fixture(); const first: string[] = []; const later: string[] = [];
	f.state.claimed = (text) => first.push(text); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("Main reasoning"); });
	f.state.claimed = (text) => later.push(text); await f.mount();
	await act(async () => { socket.end(); });
	assert.deepEqual(first, ["Main reasoning"]); assert.deepEqual(later, []); assert.deepEqual(f.state.appends, []);
});

test("waits for the saved language; reconnect preserves it and finals still flush exactly once", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.dictation.phase, "connecting");
	assert.equal(f.state.active, true, "the settings row locks while connecting");
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0, "must not open a default-English socket before settings arrive");
	await act(async () => { read.resolve(Response.json({ settings: f.state.record })); });
	const first = Socket.all[0]!;
	assert.equal(first.language, "pl");
	await act(async () => { first.open(); first.final("Cześć"); });
	assert.deepEqual(f.state.appends, []);
	// A preference refresh during capture affects the next run only.
	f.state.record.dictation = { language: "multi" };
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { first.end(1006); });
	const second = Socket.all[1]!;
	assert.equal(second.language, "pl");
	assert.deepEqual(second.protocols, ["bearer", "test-token"]);
	await act(async () => { second.open(); second.final("świecie"); });
	await act(async () => { f.dictation.stop(); });
	assert.equal(f.dictation.phase, "stopping");
	assert.equal(f.state.active, true, "the settings row remains locked while stopping");
	assert.equal(second.sent.at(-1), JSON.stringify({ type: "CloseStream" }));
	await act(async () => { second.end(); });
	assert.deepEqual(f.state.appends, ["Cześć świecie"]);
	assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.active, false);
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[2]!.language, "multi");
});

test("a failed save keeps the previous language, including a shortcut pressed while saving", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let saved!: Promise<boolean>;
	await act(async () => { saved = f.setting.save("multi"); });
	assert.equal(f.setting.saving, true);
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	await act(async () => { write.resolve(Response.json({}, { status: 500 })); await saved; });
	assert.equal(await saved, false);
	assert.equal(f.setting.language, "pl");
	assert.match(f.setting.error!, /Could not save/);
	assert.equal(Socket.all[0]!.language, "pl");
});

test("confirmed choices stay cached across navigation; failed explicit refreshes block capture", async () => {
	const f = await fixture();
	await f.mount();
	await act(async () => { assert.equal(await f.setting.save("multi"), true); });
	const reads = f.state.reads;
	f.state.readFails = true;
	await f.remount();
	assert.equal(f.setting.language, "multi");
	assert.equal(f.state.reads, reads, "navigation must not reread a confirmed preference");
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { f.dictation.toggle(); });
	assert.match(f.dictation.error!, /Could not load/);
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	f.state.readFails = false;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a shortcut waits for a language save made by the separate settings control", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let saved!: Promise<boolean>;
	await act(async () => { saved = f.setting.save("multi"); });
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	f.state.record.dictation = { language: "multi" };
	await act(async () => { write.resolve(Response.json({ settings: f.state.record })); await saved; });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a saved-language refresh gates capture even when an older choice is cached", async () => {
	const f = await fixture();
	await f.mount();
	const read = deferred<Response>();
	f.state.nextRead = read.promise;
	f.state.record.dictation = { language: "multi" };
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	await act(async () => { read.resolve(Response.json({ settings: f.state.record })); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a stale settings refresh cannot overwrite a newer confirmed choice", async () => {
	const f = await fixture();
	await f.mount();
	const read = deferred<Response>();
	f.state.nextRead = read.promise;
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { await f.setting.save("multi"); });
	await act(async () => { read.resolve(Response.json({ settings: { version: 1, dictation: { language: "pl" } } })); });
	assert.equal(f.setting.language, "multi");
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("cancel while settings load does not open a microphone or socket later", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { f.dictation.cancel(); });
	await act(async () => { read.resolve(Response.json({ settings: f.state.record })); });
	assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
});

test("reopening settings during a save shares its busy state and rejects a competing selection", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let first!: Promise<boolean>;
	await act(async () => { first = f.setting.save("multi"); });
	await f.remount();
	assert.equal(f.setting.saving, true);
	assert.equal(await f.setting.save("en"), false, "a different selection cannot inherit another write's success");
	f.state.record.dictation = { language: "multi" };
	await act(async () => { write.resolve(Response.json({ settings: f.state.record })); await first; });
	assert.equal(f.setting.saving, false);
	assert.equal(f.setting.language, "multi");
});

test("a confirmed save applies to capture even when subsequent settings GET requests would fail", async () => {
	const f = await fixture();
	await f.mount();
	f.state.readFails = true;
	await act(async () => { assert.equal(await f.setting.save("multi"), true); });
	assert.equal(f.state.record.dictation?.language, "multi");
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("unmount during a pending language read prevents orphaned capture", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await f.unmount();
	await act(async () => { read.resolve(Response.json({ settings: f.state.record })); });
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	assert.equal(isDictationActive(), false);
});

test("unmount during recording stops resources and discards the departing page's buffered text", async () => {
	const f = await fixture();
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("do not append into another page"); });
	await f.unmount();
	assert.equal(f.state.stops, 1);
	assert.equal(socket.readyState, 3);
	assert.equal(isDictationActive(), false);
	assert.deepEqual(f.state.appends, []);
	await act(async () => { socket.final("late event"); socket.end(1006); });
	assert.equal(Socket.all.length, 1);
	assert.deepEqual(f.state.appends, []);
});

test("microphone permission resolving after unmount immediately stops the late stream", async () => {
	const f = await fixture();
	await f.mount();
	const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = mic.promise;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 1);
	await f.unmount();
	await act(async () => { mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
	assert.equal(f.state.stops, 1);
	assert.equal(Socket.all.length, 0);
	assert.equal(isDictationActive(), false);
});

test("records inserted, empty, silent-mic, and discarded outcomes with clean connecting aborts", async () => {
	const f = await fixture();
	await f.mount();

	// 1. Inserted outcome when transcript arrives and flushes
	await act(async () => { f.dictation.toggle(); });
	const s1 = Socket.all[0]!;
	await act(async () => { s1.open(); });
	assert.equal(typeof f.dictation.startedAt, "number");
	assert.equal(f.dictation.heardAudio, false);
	await act(async () => { s1.final("Hello board"); });
	assert.equal(f.dictation.heardAudio, true);
	await act(async () => { f.dictation.stop(); s1.end(); });
	assert.equal(f.dictation.outcome?.kind, "inserted");
	assert.equal(f.dictation.outcome?.destinationId, "main");
	assert.equal(f.dictation.startedAt, null);

	// 2. Empty outcome when opened, briefly unused (<1500ms), and stopped
	await act(async () => { f.dictation.toggle(); });
	const s2 = Socket.all[1]!;
	await act(async () => { s2.open(); });
	await act(async () => { Worklet.latest!.emitLevel(0.05); });
	assert.equal(f.dictation.heardAudio, true);
	await act(async () => { f.dictation.stop(); s2.end(); });
	assert.equal(f.dictation.outcome?.kind, "empty");

	// clearOutcome clears immediately (e.g. on next keystroke)
	await act(async () => { f.dictation.clearOutcome?.(); });
	assert.equal(f.dictation.outcome, null);

	// 3. Discarded outcome when cancelled during recording
	await act(async () => { f.dictation.toggle(); });
	const s3 = Socket.all[2]!;
	await act(async () => { s3.open(); s3.final("discard me"); });
	await act(async () => { f.dictation.cancel(); });
	const afterCancel = f.dictation.outcome as { kind: string; destinationId: string } | null;
	assert.equal(afterCancel?.kind, "discarded");

	// 4. Cancelling during connecting exits silently without a false whisper
	const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = mic.promise;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.dictation.phase, "connecting");
	await act(async () => { f.dictation.cancel(); });
	assert.equal(f.dictation.outcome, null);
	await act(async () => { mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
});

test("reports silent-mic outcome when live >= SILENT_MIC_OUTCOME_MIN_MS with zero audio", async () => {
	const f = await fixture();
	await f.mount();
	const realNow = Date.now;
	let clock = 1_700_000_000_000;
	Date.now = () => clock;
	try {
		await act(async () => { f.dictation.toggle(); });
		const socket = Socket.all[0]!;
		await act(async () => { socket.open(); });
		assert.equal(f.dictation.startedAt, clock);
		clock += SILENT_MIC_OUTCOME_MIN_MS + 250;
		await act(async () => { f.dictation.stop(); socket.end(); });
		assert.equal(f.dictation.outcome?.kind, "silent-mic");
	} finally {
		Date.now = realNow;
	}
});

test("surfaces reconnecting flag on abnormal drop and humanized partial-kept copy on fatal drop", async () => {
	const f = await fixture();
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const first = Socket.all[0]!;
	await act(async () => { first.open(); first.final("First half"); });
	const startedAt = f.dictation.startedAt;
	// 1st abnormal close triggers 1-shot reconnect and preserves startedAt
	await act(async () => { first.end(1006); });
	assert.equal(f.dictation.reconnecting, true);
	const second = Socket.all[1]!;
	await act(async () => { second.open(); });
	assert.equal(f.dictation.reconnecting, false);
	assert.equal(f.dictation.startedAt, startedAt, "reconnect preserves elapsed clock origin");
	// 2nd abnormal close is fatal: flushes earlier partial text and uses calm humanized copy
	await act(async () => { second.end(1006); });
	assert.deepEqual(f.state.appends, ["First half"]);
	assert.equal(f.dictation.error, VOICE.mic.connectionDroppedKept);
	assert.equal(f.dictation.reconnecting, false);
	assert.equal(f.dictation.outcome, null);
});

test("formatDictationElapsed, humanizeDictationError, and scopeDictation pure helpers", async () => {
	assert.equal(formatDictationElapsed(0), "0:00");
	assert.equal(formatDictationElapsed(-500), "0:00");
	assert.equal(formatDictationElapsed(7_400), "0:07");
	assert.equal(formatDictationElapsed(83_900), "1:23");

	assert.equal(humanizeDictationError(new Error(DICTATION_KEYLESS)), DICTATION_KEYLESS);
	assert.equal(humanizeDictationError(new DOMException("denied", "NotAllowedError")), VOICE.mic.permissionDenied);
	assert.equal(humanizeDictationError("Deepgram connection lost (1006)", { stage: "socket", hadPartial: false }), VOICE.mic.connectionDropped);
	assert.equal(humanizeDictationError("Deepgram connection lost (1006)", { stage: "socket", hadPartial: true }), VOICE.mic.connectionDroppedKept);

	const f = await fixture();
	await f.mount();
	const sideA: string[] = [];
	const sideB: string[] = [];
	const destA = { id: "side:a", append: (t: string) => { sideA.push(t); } };
	const destB = { id: "side:b", append: (t: string) => { sideB.push(t); } };

	await act(async () => { scopeDictation(f.dictation, destA).toggle(); });
	const s = Socket.all[0]!;
	await act(async () => { s.open(); });
	const scopedA = scopeDictation(f.dictation, destA);
	const scopedB = scopeDictation(f.dictation, destB);
	assert.equal(scopedA.active, true);
	assert.equal(scopedA.blocked, false);
	assert.equal(scopedB.active, false);
	assert.equal(scopedB.blocked, true);
	assert.equal(scopedB.phase, "idle");
	// Cancelling through non-owning scopeB must be a no-op
	await act(async () => { scopedB.cancel(); });
	assert.equal(f.dictation.phase, "recording");
	// Finishing through owning scopeA delivers outcome only to scopeA
	await act(async () => { s.final("Scoped text"); scopedA.stop(); s.end(); });
	assert.deepEqual(sideA, ["Scoped text"]);
	assert.equal(scopeDictation(f.dictation, destA).outcome?.kind, "inserted");
	assert.equal(scopeDictation(f.dictation, destB).outcome, null);
});
