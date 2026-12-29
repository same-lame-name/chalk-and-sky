import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { clearOpeningPrompt, readOpeningPrompt, readOpeningPromptEntry, stashOpeningPrompt } from "../components/opening-prompt.ts";
import { resolveSessionStart, SessionStarter, type SessionPick } from "../components/start-session.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
let data: Map<string, string>;
let storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
function install(value: unknown) {
	Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value });
}
beforeEach(() => {
	data = new Map();
	storage = {
		getItem: key => data.get(key) ?? null,
		setItem: (key, value) => { data.set(key, value); },
		removeItem: key => { data.delete(key); },
	};
	install(storage);
});
afterEach(() => {
	if (original) Object.defineProperty(globalThis, "sessionStorage", original);
	else Reflect.deleteProperty(globalThis, "sessionStorage");
});
const fail = () => { throw new Error("synthetic storage failure"); };

describe("opening message storage", () => {
	it("keeps full text off the URL and records attempted delivery before send", () => {
		const text = "a syllabus with Unicode 世界 & ? # ".repeat(1500);
		assert.equal(stashOpeningPrompt("c1", text), true);
		assert.deepEqual(readOpeningPromptEntry("c1"), { text, attempted: false });
		assert.equal(stashOpeningPrompt("c1", text, true), true);
		assert.deepEqual(readOpeningPromptEntry("c1"), { text, attempted: true });
		assert.equal(clearOpeningPrompt("c1"), true);
		assert.equal(readOpeningPrompt("c1"), undefined);
	});

	it("treats a legacy raw-text stash conservatively as a possibly attempted send", () => {
		data.set("lh.openingPrompt.old", "teach me logic");
		assert.deepEqual(readOpeningPromptEntry("old"), { text: "teach me logic", attempted: true });
	});

	for (const unavailable of [undefined, null]) {
		it(`reports unavailable storage (${unavailable}) instead of claiming a safe handover`, () => {
			install(unavailable);
			assert.equal(stashOpeningPrompt("c1", "keep this"), false);
			assert.equal(readOpeningPrompt("c1"), undefined);
			assert.equal(clearOpeningPrompt("c1"), false);
		});
	}
	it("catches a throwing storage getter", () => {
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: fail });
		assert.equal(stashOpeningPrompt("c1", "keep this"), false);
		assert.equal(readOpeningPrompt("c1"), undefined);
		assert.equal(clearOpeningPrompt("c1"), false);
	});
	for (const method of ["getItem", "setItem", "removeItem"] as const) {
		it(`contains ${method} exceptions without crashing a source or chat page`, () => {
			storage[method] = fail;
			assert.doesNotThrow(() => stashOpeningPrompt("c1", "keep this"));
			assert.doesNotThrow(() => readOpeningPrompt("c1"));
			assert.doesNotThrow(() => clearOpeningPrompt("c1"));
			if (method !== "removeItem") assert.equal(stashOpeningPrompt("c1", "keep this"), false);
		});
	}
	it("does not accept a storage write that failed silently", () => {
		storage.setItem = () => {};
		assert.equal(stashOpeningPrompt("c1", "keep this"), false);
	});
});

describe("new-session create and handover", () => {
	function createFetch() {
		const bodies: unknown[] = [];
		const fetchLike = (async (_url, init) => {
			bodies.push(JSON.parse(String(init?.body)));
			return Response.json({ id: `chat_${bodies.length}` });
		}) as typeof fetch;
		return { bodies, fetchLike };
	}
	it("refuses navigation on quota failure, then reuses the created session for unchanged retry", async () => {
		const starter = new SessionStarter();
		const { bodies, fetchLike } = createFetch();
		const text = "full text ".repeat(4000);
		const setItem = storage.setItem;
		storage.setItem = fail;
		await assert.rejects(starter.start({ title: text }, fetchLike));
		assert.equal(bodies.length, 1);
		storage.setItem = setItem;
		assert.equal(await starter.start({ title: text }, fetchLike), "/chat/chat_1");
		assert.equal(bodies.length, 1);
		assert.equal(readOpeningPrompt("chat_1"), text);
	});
	it("reuses creation even when verifying the first storage write failed", async () => {
		const starter = new SessionStarter();
		const { bodies, fetchLike } = createFetch();
		const getItem = storage.getItem;
		storage.getItem = fail;
		await assert.rejects(starter.start({ title: "hello" }, fetchLike));
		storage.getItem = getItem;
		assert.equal(await starter.start({ title: "hello" }, fetchLike), "/chat/chat_1");
		assert.equal(bodies.length, 1);
	});
	it("changed text, mode, picks or birth settings create a matching new session", async () => {
		const starter = new SessionStarter();
		const { bodies, fetchLike } = createFetch();
		await starter.start({ title: "original" }, fetchLike, "model-a");
		await starter.start({ title: "edited" }, fetchLike, "model-a");
		await starter.start({ title: "edited", kind: "practice" }, fetchLike, "model-a");
		const picked = { title: "edited", kind: "practice" as const, graphContext: { propositions: [{ id: "p1", name: "P", statement: "S" }] } };
		await starter.start(picked, fetchLike, "model-a");
		await starter.start(picked, fetchLike, "model-b");
		assert.equal(bodies.length, 5);
		assert.equal(readOpeningPrompt("chat_1"), undefined);
	});
	it("does not stash or navigate on a refused creation or invalid ID", async () => {
		for (const response of [new Response("unavailable", { status: 503 }), Response.json({}), Response.json({ id: "../bad?prompt=leak" })]) {
			const starter = new SessionStarter();
			await assert.rejects(starter.start({ title: "hello" }, (async () => response) as typeof fetch));
			assert.equal(data.size, 0);
		}
	});
	it("strips openingPrompt from POST /api/chats while stashing it for the chat page", async () => {
		const starter = new SessionStarter();
		const { bodies, fetchLike } = createFetch();
		const picks: SessionPick[] = [
			{ id: "n_1", name: "Path monotonicity", statement: "Non-negative weights never shorten a prefix." },
			{ id: "n_2", name: "Edge relaxation", statement: "Relaxing (u, v) updates dist[v]." },
			{ id: "n_3", name: "Cut invariant", statement: "Minimum frontier vertex is settled." },
		];
		const target = await starter.start(
			{
				title: "Path monotonicity (+2 more)",
				openingPrompt: "Let's practise these 3 ideas from my sky.",
				kind: "practice",
				graphContext: { propositions: picks },
			},
			fetchLike,
		);
		assert.equal(target, "/chat/chat_1");
		assert.deepEqual(bodies[0], {
			title: "Path monotonicity (+2 more)",
			kind: "practice",
			graphContext: { propositions: picks },
		});
		assert.equal("openingPrompt" in (bodies[0] as Record<string, unknown>), false);
		assert.equal(readOpeningPrompt("chat_1"), "Let's practise these 3 ideas from my sky.");
	});
});

describe("resolveSessionStart — 3-path launch contract", () => {
	const p1: SessionPick = { id: "n_1", name: "Path monotonicity", statement: "Non-negative weights never shorten a prefix." };
	const p2: SessionPick = { id: "n_2", name: "Edge relaxation", statement: "Relaxing (u, v) updates dist[v]." };
	const p3: SessionPick = { id: "n_3", name: "Cut invariant", statement: "Minimum frontier vertex is settled." };

	it("returns null when both text and eligible picks are empty, or for Arena with empty text", () => {
		assert.equal(resolveSessionStart({ text: "", mode: "practice", picks: [] }), null);
		assert.equal(resolveSessionStart({ text: "   ", mode: "teach" }), null);
		assert.equal(resolveSessionStart({ text: "", mode: "arena", picks: [p1, p2] }), null);
	});

	it("Path 1 (picks + custom text): preserves custom text as title & openingPrompt and attaches graphContext", () => {
		const out = resolveSessionStart({ text: "  focus on counterexamples  ", mode: "practice", picks: [p1, p2] });
		assert.deepEqual(out, {
			title: "focus on counterexamples",
			openingPrompt: "focus on counterexamples",
			graphContext: { propositions: [p1, p2] },
		});
	});

	it("Path 3 (ad-hoc text only): omits graphContext completely", () => {
		const out = resolveSessionStart({ text: "drill me on binary search", mode: "practice", picks: [] });
		assert.deepEqual(out, {
			title: "drill me on binary search",
			openingPrompt: "drill me on binary search",
		});
		assert.equal("graphContext" in out!, false);
	});

	it("Path 2 (picks only, practice): synthesizes title and natural practice openingPrompt for 1, 2, and 3+ picks", () => {
		assert.deepEqual(resolveSessionStart({ text: "", mode: "practice", picks: [p1] }), {
			title: "Path monotonicity",
			openingPrompt: "Let's practise Path monotonicity.",
			graphContext: { propositions: [p1] },
		});
		assert.deepEqual(resolveSessionStart({ text: "   ", mode: "practice", picks: [p1, p2] }), {
			title: "Path monotonicity & Edge relaxation",
			openingPrompt: "Let's practise Path monotonicity and Edge relaxation.",
			graphContext: { propositions: [p1, p2] },
		});
		assert.deepEqual(resolveSessionStart({ text: "", mode: "practice", picks: [p1, p2, p3] }), {
			title: "Path monotonicity (+2 more)",
			openingPrompt: "Let's practise these 3 ideas from my sky.",
			graphContext: { propositions: [p1, p2, p3] },
		});
	});

	it("Path 2 (picks only, teach): synthesizes title and explore openingPrompt", () => {
		assert.deepEqual(resolveSessionStart({ text: "", mode: "teach", picks: [p1] }), {
			title: "Path monotonicity",
			openingPrompt: "Let's explore Path monotonicity.",
			graphContext: { propositions: [p1] },
		});
		assert.deepEqual(resolveSessionStart({ text: "", mode: "teach", picks: [p1, p2, p3] }), {
			title: "Path monotonicity (+2 more)",
			openingPrompt: "Let's explore these 3 ideas from my sky.",
			graphContext: { propositions: [p1, p2, p3] },
		});
	});
});
