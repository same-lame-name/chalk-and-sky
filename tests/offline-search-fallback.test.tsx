import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";

// Isolate LH_DATA_DIR & LH_AUTH_FILE BEFORE importing config.ts / stores.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-offline-search-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
const restoreModalDom = installModalDom(dom);
if (typeof dom.window.HTMLElement.prototype.scrollIntoView !== "function") {
	dom.window.HTMLElement.prototype.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { PATHS } = await import("../config.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { createEmbeddingService } = await import("../src/server/embeddings.ts");
const { createEnquiryService } = await import("../src/server/enquiry.ts");
const { GlobalSearchDialog } = await import("../components/platform/global-search-dialog.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

const mockRouter = {
	bfcacheId: "offline-search-test",
	back() {},
	forward() {},
	refresh() {},
	hmrRefresh() {},
	push() {},
	replace() {},
	async prefetch() {},
};

after(() => {
	restoreModalDom();
	closeWorkbenchDb(process.env.LH_DATA_DIR);
	fs.rmSync(suiteTempRoot, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withDataDirAsync<T>(dir: string, fn: () => Promise<T>): Promise<T> {
	const prev = PATHS.data;
	(PATHS as { data: string }).data = dir;
	try {
		return await fn();
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prev;
	}
}

describe("Offline & slow-internet unified search fallback", () => {
	it("fast-fails interactive embedQuery with 0 retries on both offline errors and slow stalls, trips cooldown, and recovers on explicit retry", async () => {
		const dir = makeTempDir("lh-offline-enq-");
		try {
			await withDataDirAsync(dir, async () => {
				graphStore.appendNode({
					id: "n_dp_1",
					name: "Feasibility of the $O(N)$ dynamic program",
					statement: "Since $N$ is bounded by $10^5$, the $O(N)$ transition runs well within time.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: "c_1", messageId: "m_1" }],
				});
				// Seed one indexed sky_node vector so interactive enquiry actually exercises semantic lookup.
				vectorStore.upsertEntityVectors("sky_node", "n_dp_1", "c_1", "openai:text-embedding-3-small", [
					{ chunkIndex: 0, contentSha256: "sha-dp-1", vector: [1, 0, 0, 0] },
				]);

				// Case 1: Slow / stalled network (never resolves) -> hits hard timeout with 0 retries, trips cooldown
				let fetchCalls = 0;
				let mode: "stall" | "offline" | "ok" = "stall";
				const embSvc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					queryTimeoutMs: 70,
					queryCooldownMs: 10_000,
					fetch: async (_url, init) => {
						fetchCalls++;
						if (mode === "offline") {
							throw new Error("fetch failed: ENOTFOUND api.openai.com");
						}
						if (mode === "stall") {
							await new Promise<void>((_resolve, reject) => {
								init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")), {
									once: true,
								});
							});
						}
						return Response.json({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] });
					},
				});

				const enq = createEnquiryService({
					embedQuery: (q, opts) => embSvc.embedQuery(q, opts),
					semanticTimeoutMs: 70,
				});

				const t0 = performance.now();
				const slowRes = await enq.enquire({ query: "dynamic program", targets: ["sky"] });
				const slowElapsed = performance.now() - t0;
				assert.equal(fetchCalls, 1, "interactive search must NOT retry 3x");
				assert.ok(slowElapsed < 600, `stalled embedding must degrade promptly, took ${Math.round(slowElapsed)}ms`);
				assert.equal(slowRes.semanticUsed, false);
				assert.equal(slowRes.degraded, true);
				assert.equal(slowRes.hits.length, 1, "local SQLite FTS5 results still returned");
				assert.equal(slowRes.hits[0]!.entityId, "n_dp_1");

				// Case 2: Subsequent keystroke during cooldown returns in ~0ms WITHOUT touching network
				const t1 = performance.now();
				const cooldownRes = await enq.enquire({ query: "Feasibility", targets: ["sky"] });
				const cooldownElapsed = performance.now() - t1;
				assert.equal(fetchCalls, 1, "cooldown prevents hitting dead network on every keystroke");
				assert.ok(cooldownElapsed < 100);
				assert.equal(cooldownRes.semanticUsed, false);
				assert.equal(cooldownRes.degraded, true);
				assert.equal(cooldownRes.hits.length, 1);

				// Case 3: Offline error on explicit retry still returns local hits & stays degraded
				mode = "offline";
				const offlineRetry = await enq.enquire({
					query: "dynamic program",
					targets: ["sky"],
					bypassSemanticCooldown: true,
				});
				assert.equal(fetchCalls, 2);
				assert.equal(offlineRetry.semanticUsed, false);
				assert.equal(offlineRetry.degraded, true);
				assert.equal(offlineRetry.hits.length, 1);

				// Case 4: Connectivity returns -> explicit retry clears cooldown and restores semanticUsed
				mode = "ok";
				const recovered = await enq.enquire({
					query: "dynamic program",
					targets: ["sky"],
					bypassSemanticCooldown: true,
				});
				assert.equal(fetchCalls, 3);
				assert.equal(recovered.semanticUsed, true);
				assert.equal(recovered.degraded, undefined);
				assert.equal(recovered.hits.length, 1);

				// Case 5: Embeddings disabled -> NO degraded flag (never falsely claims offline/degraded)
				const disabledEmb = createEmbeddingService({
					readSettings: () => ({ version: 1, embeddings: { enabled: false } }),
				});
				const disabledEnq = createEnquiryService({
					embedQuery: (q, opts) => disabledEmb.embedQuery(q, opts),
				});
				const disabledRes = await disabledEnq.enquire({ query: "dynamic program", targets: ["sky"] });
				assert.equal(disabledRes.semanticUsed, false);
				assert.equal(disabledRes.degraded, undefined);
				assert.equal(disabledRes.hits.length, 1);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("GlobalSearchDialog shows local hits + quiet Keyword only pill with Retry, renders $O(N)$ via KaTeX, and upgrades on Retry / online", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const origFetch = globalThis.fetch;
		const enquiryUrls: string[] = [];
		let respondDegraded = true;
		let returnHits = true;

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/chats")) {
				return Response.json({ chats: [] });
			}
			if (url.includes("/api/enquiry")) {
				enquiryUrls.push(url);
				const isRetry = url.includes("retrySemantic=1");
				if (isRetry) respondDegraded = false;
				return Response.json({
					query: "dynamic",
					hits: returnHits
						? [
								{
									target: "sky",
									entityId: "n_dp_1",
									title: "Feasibility of the $O(N)$ dynamic program",
									snippet: "Since $N$ is bounded by $10^5$, it runs fast.",
									href: "/knowledge?focus=n_dp_1",
									score: 0.9,
									matchKind: respondDegraded ? "lexical" : "hybrid",
								},
							]
						: [],
					semanticUsed: !respondDegraded,
					...(respondDegraded ? { degraded: true } : {}),
				});
			}
			return Response.json({});
		}) as typeof fetch;

		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<AppRouterContext.Provider value={mockRouter}>
							<GlobalSearchDialog open onClose={() => {}} />
						</AppRouterContext.Provider>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});

			const dialog = document.body.querySelector('[data-testid="global-search-dialog"]')!;
			assert.ok(dialog);
			const input = dialog.querySelector<HTMLInputElement>('[data-testid="global-search-input"]')!;
			assert.ok(input);

			const inputValueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
			const typeInto = async (text: string) => {
				await act(async () => {
					input.focus();
					inputValueSetter.call(input, text);
					input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
				});
				await act(async () => {
					await new Promise((r) => setTimeout(r, 240));
				});
			};

			// Type a query -> degraded response returns local hit + quiet degraded pill (not red error)
			await typeInto("dynamic");

			assert.ok(dialog.querySelector('[data-testid="global-search-degraded-badge"]'), "shows quiet Keyword only pill");
			assert.equal(dialog.querySelector('[data-testid="global-search-semantic-badge"]'), null);
			const hitBtn = dialog.querySelector<HTMLElement>('[data-testid="global-search-hit-sky"]')!;
			assert.ok(hitBtn, "local FTS5 result rendered");
			assert.ok(hitBtn.querySelector(".katex"), "math in GlobalSearchDialog hit renders through ClassroomText/KaTeX");
			assert.doesNotMatch(hitBtn.textContent ?? "", /\$O\(N\)\$/, "raw dollar-delimited LaTeX must not leak");

			// Click Retry -> sends retrySemantic=1 and upgrades to Meaning + keyword!
			const retryBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="global-search-retry-semantic"]')!;
			await act(async () => {
				retryBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 50));
			});
			assert.ok(enquiryUrls.some((u) => u.includes("retrySemantic=1")), "Retry sends retrySemantic=1");
			assert.ok(dialog.querySelector('[data-testid="global-search-semantic-badge"]'), "upgraded to Meaning + keyword");
			assert.equal(dialog.querySelector('[data-testid="global-search-degraded-badge"]'), null);

			// Empty results while degraded -> renders honest keyword-only empty-state helper
			respondDegraded = true;
			returnHits = false;
			await typeInto("zzzz_no_keyword_match");
			assert.ok(
				dialog.querySelector('[data-testid="global-search-degraded-empty-hint"]'),
				"empty state explains keyword-only fallback cleanly",
			);

			// Browser firing 'online' while degraded triggers automatic retry once!
			const prevLen = enquiryUrls.length;
			await act(async () => {
				window.dispatchEvent(new dom.window.Event("online"));
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 50));
			});
			assert.ok(enquiryUrls.length > prevLen, "online event triggers auto-retry");
			assert.ok(enquiryUrls.at(-1)!.includes("retrySemantic=1"));
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
