import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PATHS } from "../config.ts";
import { newUserMessage } from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { vectorStore } from "../src/store/vectors.ts";
import { createEnquiryService } from "../src/server/enquiry.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
} from "../src/server/curricula.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("Curriculum enquiry, semantic RRF fusion, Architect chat exclusion & live sky_node_ids", () => {
	it("returns curriculum lexical + semantic hits, enforces curriculumId scope, and excludes architect chats from chat target", async () => {
		useIsolatedDataDir("lh-cur-enq-");

		const c1 = createDraftCurriculum({ title: "Fourier Analysis", goal: "Frequency decomposition" });
		proposeDraftStructure(c1.curriculum.id, {
			title: "Fourier Analysis",
			goal: "Frequency decomposition",
			units: [
				{
					slug: "convolution",
					title: "Convolution Theorem",
					summary: "Multiplication in frequency equals convolution in time.",
					objectives: ["Prove the convolution theorem for L1 signals"],
				},
			],
		});
		const act1 = activateDraftCurriculum(c1.curriculum.id);
		const uConv = act1.units[0]!;

		const c2 = createDraftCurriculum({ title: "Real Analysis", goal: "Measure theory" });
		proposeDraftStructure(c2.curriculum.id, {
			title: "Real Analysis",
			goal: "Measure theory",
			units: [
				{
					slug: "lebesgue",
					title: "Lebesgue Integration",
					summary: "Dominated convergence and measurable functions.",
					objectives: ["Apply dominated convergence"],
				},
			],
		});
		activateDraftCurriculum(c2.curriculum.id);

		// Put distinctive text inside architect chat to ensure `"chat"` target excludes curriculum-architect chats
		chatStore.saveMessages(c1.curriculum.architectChatId, [
			newUserMessage("Let's cover Convolution Theorem in depth."),
		]);

		// Seed a semantic vector on uConv for hybrid RRF verification
		const queryVec = new Float32Array([1, 0, 0, 0]);
		vectorStore.setActiveModelMeta("test-embed", 4);
		vectorStore.upsertEntityVectorsBatch("curriculum_unit", "test-embed", [
			{
				entityId: uConv.id,
				scopeId: c1.curriculum.id,
				chunks: [{ chunkIndex: 0, contentSha256: "sha-conv", vector: queryVec }],
			},
		]);

		const enquiry = createEnquiryService({
			embedQuery: async () => ({ modelId: "test-embed", dims: 4, vector: queryVec }),
		});

		// Lexical + semantic search across all targets
		const res = await enquiry.enquire({
			query: "Convolution",
			targets: ["curriculum", "chat"],
		});
		assert.ok(
			res.hits.some((h) => h.target === "curriculum" && h.entityId === uConv.id),
			"Curriculum step must match hybrid search",
		);
		assert.equal(
			res.hits.some((h) => h.target === "chat" && h.chatId === c1.curriculum.architectChatId),
			false,
			"curriculum-architect chats must never double-count inside chat hits",
		);

		// Semantic-only match (lexical query does not appear in title/summary, but vector matches uConv)
		const semRes = await enquiry.enquire({
			query: "spectral impulse response",
			targets: ["curriculum"],
		});
		assert.ok(
			semRes.hits.some((h) => h.target === "curriculum" && h.entityId === uConv.id),
			"Semantic curriculum_unit vector hit must surface via RRF",
		);

		// Scoped curriculumId restricts hits strictly to c2 (excluding c1)
		const scoped = await enquiry.enquire({
			query: "Convolution",
			targets: ["curriculum"],
			scope: { curriculumId: c2.curriculum.id },
		});
		assert.equal(scoped.hits.length, 0, "Scope curriculumId must filter out other curricula");

		// Live sky_node_ids sync, remap (Sky merge), and deletion cleanup
		curriculumStore.updateUnitProgress(c1.curriculum.id, uConv.id, { skyNodeIds: ["n_a", "n_b"] });
		assert.deepEqual(curriculumStore.getUnit(c1.curriculum.id, uConv.id)!.skyNodeIds, ["n_a", "n_b"]);

		const remapped = curriculumStore.remapSkyNodeAcrossAllUnits!("n_b", "n_merged");
		assert.deepEqual(remapped, [c1.curriculum.id]);
		assert.deepEqual(curriculumStore.getUnit(c1.curriculum.id, uConv.id)!.skyNodeIds, ["n_a", "n_merged"]);

		const removed = curriculumStore.removeSkyNodesFromAllUnits!(new Set(["n_a"]));
		assert.deepEqual(removed, [c1.curriculum.id]);
		assert.deepEqual(curriculumStore.getUnit(c1.curriculum.id, uConv.id)!.skyNodeIds, ["n_merged"]);
	});
});
