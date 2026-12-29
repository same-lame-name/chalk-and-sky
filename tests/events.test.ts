/**
 * THE EVENT BUS + NOTIFICATION CHANNEL (push-architecture slice 1 + Phase 2):
 * the bus is pure core law (typed, globalThis-shared, error-isolated, bounded
 * replay ring); the SSE seam flushes immediately on connect, stamps monotonic
 * `id:` lines, replays missed frames on `Last-Event-ID`, and signals
 * `resync-required` only on buffer gaps or server restarts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emit, eventBusState, subscribe, type ServerEvent } from "../src/core/events.ts";
import { eventsResponse } from "../src/server/events-stream.ts";

// ─── the bus ────────────────────────────────────────────────────────────────

describe("event bus", () => {
	it("delivers typed events with their payload to every subscriber", () => {
		const got: ServerEvent[] = [];
		const off = subscribe((e) => got.push(e));
		emit("turn-started", { chatId: "chat_a" });
		emit("jobs-changed", { chatId: "chat_a" });
		emit("activity-changed", {});
		off();
		assert.deepEqual(got, [
			{ type: "turn-started", chatId: "chat_a" },
			{ type: "jobs-changed", chatId: "chat_a" },
			{ type: "activity-changed" },
		]);
	});

	it("unsubscribe stops delivery, exactly once", () => {
		let calls = 0;
		const off = subscribe(() => calls++);
		emit("chats-changed", {});
		off();
		emit("chats-changed", {});
		assert.equal(calls, 1);
	});

	it("one listener throwing NEVER breaks the others (error isolation)", () => {
		const got: string[] = [];
		const offBad = subscribe(() => {
			throw new Error("listener bug");
		});
		const off = subscribe((e) => got.push(e.type));
		emit("turn-settled", { chatId: "chat_b" });
		off();
		offBad();
		assert.deepEqual(got, ["turn-settled"]);
	});

	it("emit with zero subscribers is a silent no-op", () => {
		assert.doesNotThrow(() => emit("chats-changed", {}));
	});

	it("the registry is globalThis-backed — the Next multi-entry law (turn-liveness discipline)", () => {
		const g = globalThis as { __lhEventBus?: unknown };
		assert.ok(g.__lhEventBus instanceof Set, "the bus lives on globalThis");
	});

	it("an unsubscribe DURING emit is safe (snapshot iteration)", () => {
		const got: string[] = [];
		let off2: () => void = () => {};
		const off1 = subscribe(() => off2());
		off2 = subscribe((e) => got.push(e.type));
		emit("chats-changed", {});
		off1();
		off2();
		assert.deepEqual(got, ["chats-changed"], "listener 2 still got THIS event (snapshot), no crash");
	});
});

// ─── the SSE seam ───────────────────────────────────────────────────────────

function decode(chunk: Uint8Array): string {
	return new TextDecoder().decode(chunk);
}

describe("eventsResponse (the SSE seam)", () => {
	it("flushes immediate ready frame and streams id-stamped event frames", async () => {
		const res = eventsResponse();
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("Content-Type"), "text/event-stream");
		assert.equal(res.headers.get("Cache-Control"), "no-cache, no-transform");
		assert.equal(res.headers.get("X-Accel-Buffering"), "no");
		const reader = res.body!.getReader();
		// First chunk flushes synchronously on start so EventSource opens immediately.
		const ready = await reader.read();
		assert.equal(ready.done, false);
		assert.match(decode(ready.value!), /: connected\nevent: ready\ndata: \{"epoch":/);

		emit("turn-started", { chatId: "chat_x" });
		const { value, done } = await reader.read();
		assert.equal(done, false);
		assert.match(
			decode(value!),
			/^id: \d+\nevent: turn-started\ndata: \{"chatId":"chat_x"\}\n\n$/,
			"one parseable id-stamped SSE frame",
		);
		await reader.cancel();
	});

	it("replays missed frames on Last-Event-ID and signals resync-required on gap", async () => {
		const before = eventBusState().seq;
		emit("chats-changed", {});
		emit("turn-started", { chatId: "chat_replay" });

		const replayRes = eventsResponse(new Request("http://localhost/api/events", { headers: { "last-event-id": String(before) } }));
		const r = replayRes.body!.getReader();
		await r.read(); // ready
		const first = decode((await r.read()).value!);
		const second = decode((await r.read()).value!);
		assert.match(first, /event: chats-changed/);
		assert.match(second, /event: turn-started.*"chat_replay"/s);
		await r.cancel();

		// Future/stale seq (e.g., from a previous server epoch) triggers resync-required
		const gapRes = eventsResponse(new Request("http://localhost/api/events", { headers: { "last-event-id": "999999" } }));
		const gr = gapRes.body!.getReader();
		await gr.read(); // ready
		const gapFrame = decode((await gr.read()).value!);
		assert.match(gapFrame, /event: resync-required/);
		await gr.cancel();
	});

	it("cancel() unsubscribes — later emits reach OTHER windows only", async () => {
		const first = eventsResponse();
		const second = eventsResponse();
		const r1 = first.body!.getReader();
		const r2 = second.body!.getReader();
		await r2.read(); // ready
		await r1.cancel(); // window one goes away
		emit("turn-settled", { chatId: "chat_y" });
		const { value } = await r2.read();
		assert.match(decode(value!), /event: turn-settled/);
		const after = await r1.read();
		assert.equal(after.done, true, "the cancelled connection carries nothing further");
		await r2.cancel();
	});

	it("the connection ends WITHOUT a [DONE] sentinel — the client owns the lifetime", async () => {
		const res = eventsResponse();
		const reader = res.body!.getReader();
		await reader.read(); // ready
		emit("turn-settled", { chatId: "chat_z" });
		await reader.read();
		emit("chats-changed", {});
		const { value, done } = await reader.read();
		assert.equal(done, false, "the channel survives every event");
		assert.match(decode(value!), /event: chats-changed/);
		await reader.cancel();
	});
});
