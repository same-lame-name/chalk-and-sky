import React from "react";
(globalThis as Record<string, unknown>).React = React;

import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { DraftShell, startDraftSession } from "../components/new-session.tsx";
import { clearOpeningPrompt, readOpeningPrompt, OPENING_PROMPT_FAILURE } from "../components/opening-prompt.ts";
import { VOICE } from "../components/teacher-voice.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
beforeEach(() => {
	const data = new Map<string, string>();
	Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => { data.set(key, value); },
		removeItem: (key: string) => { data.delete(key); },
	} });
});
afterEach(() => {
	if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
	else Reflect.deleteProperty(globalThis, "sessionStorage");
});

/**
 * The sessionless draft view (/chat/new, owner 2026-09-13): "+ New session"
 * opens the draft — NOTHING is created until the first message is sent, and
 * that message becomes the session's title. These pins hold the two seams:
 * startDraftSession (the create-on-send contract) and DraftShell (the
 * visible surface: composer blob + stats bar + the fresh-chat empty state).
 */

/** A fetch double: records calls, answers /api/chats with a canned id. */
function fakeFetch(id: string) {
	const calls: { url: string; method: string; body: unknown }[] = [];
	const f = (async (url: string, init?: RequestInit) => {
		calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
		return new Response(JSON.stringify({ id }), { status: 200 });
	}) as typeof fetch;
	return { f, calls };
}

describe("startDraftSession — the create-on-send contract", () => {
	it("creates the session titled with the first message and returns a short path", async () => {
		const { f, calls } = fakeFetch("c_new");
		const target = await startDraftSession("teach me orbital mechanics", f);
		assert.equal(target, "/chat/c_new");
		assert.equal(calls.length, 1);
		assert.equal(calls[0]!.url, "/api/chats");
		assert.equal(calls[0]!.method, "POST");
		assert.deepEqual(calls[0]!.body, { title: "teach me orbital mechanics" });
	});

	it("no settings PUT on create — the server stamps the newborn (per-session models, owner 2026-09-28)", async () => {
		const { f, calls } = fakeFetch("c_3");
		await startDraftSession("hello", f);
		assert.equal(calls.length, 1, "a single create call — the birth stamp is server-side");
	});

	it("a long opening text stays out of the URL and is stashed for the chat page", async () => {
		const mem = new Map<string, string>();
		const fake = {
			getItem: (k: string) => mem.get(k) ?? null,
			setItem: (k: string, v: string) => {
				mem.set(k, v);
			},
			removeItem: (k: string) => {
				mem.delete(k);
			},
		};
		const holder = globalThis as { sessionStorage?: Storage };
		const prev = holder.sessionStorage;
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: fake });
		try {
			const { f } = fakeFetch("c_long");
			const text = `${"B2 First grammar item. ".repeat(1500)}end`;
			const target = await startDraftSession(text, f);
			assert.equal(target, "/chat/c_long");
			assert.equal(target!.includes("?"), false);
			const stashed = readOpeningPrompt("c_long");
			assert.equal(stashed?.length, text.length);
			assert.equal(stashed, text);
			clearOpeningPrompt("c_long");
			assert.equal(readOpeningPrompt("c_long"), undefined);
		} finally {
			if (prev === undefined) delete holder.sessionStorage;
			else Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: prev });
		}
	});

	it("empty or whitespace text never creates anything", async () => {
		const { f, calls } = fakeFetch("never");
		assert.equal(await startDraftSession("", f), null);
		assert.equal(await startDraftSession("   ", f), null);
		assert.equal(calls.length, 0);
	});
});

describe("DraftShell — the sessionless surface", () => {
	it("storage failure leaves the full draft editable beside the approved error", () => {
		const html = renderToStaticMarkup(<DraftShell busy={false} text="keep all my text" onChange={() => {}} onSend={() => {}} startError />);
		assert.ok(html.includes('role="alert"'));
		assert.ok(html.includes(OPENING_PROMPT_FAILURE));
		assert.match(html, /<div[^>]*role="textbox"[^>]*contentEditable="true"[^>]*>keep all my text<\/div>/);
	});
	it("renders the composer blob, room header, and the fresh-chat empty state", () => {
		const html = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
			/>,
		);
		// The chat composer, ready for the first message.
		assert.ok(html.includes('data-testid="composer"'));
		// Unified room header with TitleUnderline.
		assert.ok(html.includes('data-board-title=""'));
		assert.ok(html.includes(">Lesson</h1>"));
		assert.ok(html.includes("New lesson"));
		// No CTA by default: a configured surface stays quiet.
		assert.ok(!html.includes('data-testid="setup-cta"'));
		// Warm classroom empty state.
		assert.ok(html.includes("What would you like to explore?"));
		// The pointer-events pattern (953b22b): the wrapper stays inert…
		assert.ok(html.includes("pointer-events-none"));
		// …and the blob re-enables it.
		assert.ok(/rounded-2xl[^>]*pointer-events-auto|pointer-events-auto[^>]*rounded-2xl/.test(html));
	});

	it("renders the setup CTA above the composer blob when passed (fix wave chunk B: /chat/new mirrors home)", () => {
		const html = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
				setupCta={
					<button type="button" data-testid="setup-cta">
						Set up your models
					</button>
				}
			/>,
		);
		// The same affordance home carries, above the draft shell's blob.
		assert.ok(html.includes('data-testid="setup-cta"'));
		assert.match(html, />Set up your models<\/button>/);
		assert.doesNotMatch(html, /chats start after/);
		// Above the composer: the CTA's markup precedes the blob's.
		const cta = html.indexOf('data-testid="setup-cta"');
		const blob = html.search(/rounded-2xl[^>]*pointer-events-auto|pointer-events-auto[^>]*rounded-2xl/);
		assert.ok(cta !== -1 && blob !== -1 && cta < blob, "CTA above the blob");
	});

	it("no chat id anywhere — nothing in the markup references a session", () => {
		const html = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
			/>,
		);
		assert.ok(!/\/chat\/c[a-z0-9_]+/.test(html));
	});
});
describe("the practice draft (?mode=practice, 2026-10-04)", () => {
	it("the shell swaps copy: practice room header, empty state, placeholder", () => {
		const html = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
				mode="practice"
			/>,
		);
		assert.ok(html.includes(">Practice</h1>"));
		assert.ok(html.includes("New sitting"));
		assert.ok(html.includes("What should we sharpen?"));
		assert.ok(html.includes("Pick ideas from your sky, describe what you want to practice, or bring your own problem."));
		assert.match(html, /Name what you want to practice, or paste a problem…/);
	});

	it("THE PICK BAR (owner round 10): the practice draft carries the same pill above its composer", () => {
		const html = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
				mode="practice"
			/>,
		);
		assert.match(html, />Pick ideas from your sky<\/button>/);
		// picked: count + Clear, the home register verbatim
		const picked = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
				mode="practice"
				picks={[{ id: "n_1", name: "Parity", statement: "Odd + odd = even." }]}
			/>,
		);
		assert.match(picked, /1 idea from your sky/);
		assert.match(picked, /Clear/);
		// teach mode also offers Sky picks; modes with supportsSkyPicks=false (e.g. arena) omit the pick bar
		const teach = renderToStaticMarkup(
			<DraftShell busy={false} text="" onChange={() => {}} onSend={() => {}} mode="teach" />,
		);
		assert.ok(teach.includes('data-testid="practice-props-chip"'));
		const arena = renderToStaticMarkup(
			<DraftShell busy={false} text="" onChange={() => {}} onSend={() => {}} mode="arena" />,
		);
		assert.ok(!arena.includes('data-testid="practice-props-chip"'));
	});

	it("startDraftSession carries the picks as graphContext (the home practice contract)", async () => {
		let body: Record<string, unknown> | null = null;
		const f = (async (_url: string, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({ id: "c10" }), { status: 201 });
		}) as unknown as typeof fetch;
		await startDraftSession("drill me", f, "practice", [{ id: "n_1", name: "Parity", statement: "Odd + odd = even." }]);
		assert.deepEqual(body, {
			title: "drill me",
			kind: "practice",
			graphContext: { propositions: [{ id: "n_1", name: "Parity", statement: "Odd + odd = even." }] },
		});
	});

	it("practice with NO picks stays lean — no graphContext key on the wire", async () => {
		let body: Record<string, unknown> | null = null;
		const f = (async (_url: string, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({ id: "c11" }), { status: 201 });
		}) as unknown as typeof fetch;
		await startDraftSession("free practice", f, "practice", []);
		assert.deepEqual(body, { title: "free practice", kind: "practice" });
	});

	it("startDraftSession carries kind:\"practice\" to the create route", async () => {
		let body: Record<string, unknown> | null = null;
		const f = (async (_url: string, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({ id: "c9" }), { status: 201 });
		}) as unknown as typeof fetch;
		const target = await startDraftSession("the parity chain", f, "practice");
		assert.equal(target, "/chat/c9");
		assert.deepEqual(body, { title: "the parity chain", kind: "practice" });
	});

	it("the teaching default is unchanged — no kind key on the wire", async () => {
		let body: Record<string, unknown> | null = null;
		const f = (async (_url: string, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({ id: "c8" }), { status: 201 });
		}) as unknown as typeof fetch;
		await startDraftSession("orbital mechanics", f);
		assert.deepEqual(body, { title: "orbital mechanics" });
	});

	it("shows upfront removable Sky pills, enables Send with empty text, and swaps placeholder when nodes are picked", () => {
		const picks = [
			{ id: "n_1", name: "Path monotonicity", statement: "Non-negative weights never shorten a prefix." },
			{ id: "n_2", name: "Edge relaxation", statement: "Relaxing (u, v) updates dist[v]." },
		];
		const withPicks = renderToStaticMarkup(
			<DraftShell
				busy={false}
				text=""
				onChange={() => {}}
				onSend={() => {}}
				mode="practice"
				picks={picks}
				onRemovePick={() => {}}
			/>,
		);
		assert.ok(withPicks.includes('data-testid="selected-sky-picks"'));
		assert.ok(withPicks.includes("Path monotonicity"));
		assert.ok(withPicks.includes('data-testid="remove-sky-pick-n_1"'));
		assert.ok(withPicks.includes('data-testid="remove-sky-pick-n_2"'));
		assert.ok(withPicks.includes(VOICE.practice.pickedPlaceholder));
		assert.ok(withPicks.includes("lh-title"), "empty state heading uses classroom Title voice");
		assert.ok(withPicks.includes("lh-prose"), "empty state subtitle uses classroom Teacher prose");
		assert.doesNotMatch(withPicks, /<button[^>]*type="submit"[^>]*disabled/, "Send button is enabled with picks alone");

		const empty = renderToStaticMarkup(
			<DraftShell busy={false} text="" onChange={() => {}} onSend={() => {}} mode="practice" picks={[]} />,
		);
		assert.ok(!empty.includes('data-testid="selected-sky-picks"'));
		assert.ok(empty.includes(VOICE.practice.defaultPlaceholder));
		assert.match(empty, /<button[^>]*type="submit"[^>]*disabled/, "Send stays disabled when both text and picks are empty");
	});

	it("Path 2 (picks only): startDraftSession creates a practice session directly from picked nodes", async () => {
		let body: Record<string, unknown> | null = null;
		const f = (async (_url: string, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response(JSON.stringify({ id: "c_picks_only" }), { status: 201 });
		}) as unknown as typeof fetch;
		const picks = [
			{ id: "n_1", name: "Path monotonicity", statement: "Non-negative weights never shorten a prefix." },
			{ id: "n_2", name: "Edge relaxation", statement: "Relaxing (u, v) updates dist[v]." },
		];
		const target = await startDraftSession("", f, "practice", picks);
		assert.equal(target, "/chat/c_picks_only");
		assert.deepEqual(body, {
			title: "Path monotonicity & Edge relaxation",
			kind: "practice",
			graphContext: { propositions: picks },
		});
		assert.equal(readOpeningPrompt("c_picks_only"), "Let's practise Path monotonicity and Edge relaxation.");
	});

	it("Arena guard: startDraftSession with empty text returns null even if picks are passed", async () => {
		let called = false;
		const f = (async () => {
			called = true;
			return new Response(JSON.stringify({ id: "never" }), { status: 201 });
		}) as unknown as typeof fetch;
		const target = await startDraftSession("", f, "arena", [
			{ id: "n_1", name: "Parity", statement: "Odd + odd = even." },
		]);
		assert.equal(target, null);
		assert.equal(called, false);
	});
});
