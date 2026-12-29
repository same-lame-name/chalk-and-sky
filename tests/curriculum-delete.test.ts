import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	deleteCurriculumById,
	getCurriculumDeletionImpact,
	proposeDraftStructure,
	startUnitSession,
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

function seedCurriculumWithSky(label: string) {
	const created = createDraftCurriculum({ title: label, goal: "Goal" });
	proposeDraftStructure(created.curriculum.id, {
		title: label,
		goal: "Goal",
		units: [{ slug: "step-1", title: "Step 1", objectives: ["Understand step 1"] }],
	});
	const act = activateDraftCurriculum(created.curriculum.id);
	const unit = act.units[0]!;
	const lesson = startUnitSession({ curriculumId: created.curriculum.id, unitId: unit.id, role: "lesson" });
	const practice = startUnitSession({ curriculumId: created.curriculum.id, unitId: unit.id, role: "practice" });
	const outsideChat = chatStore.createChat("Outside Ad-hoc Lesson");

	const exclusiveId = `n_excl_${label}`;
	const sharedId = `n_shared_${label}`;
	graphStore.appendNode({
		id: exclusiveId,
		name: "Exclusive Idea",
		statement: "Only from this curriculum.",
		aliases: [],
		createdAt: "2026-01-01T00:00:00.000Z",
		provenance: [{ chatId: lesson.chat.id, messageId: "m1" }],
	});
	graphStore.appendNode({
		id: sharedId,
		name: "Shared Idea",
		statement: "Covered both here and in an ad-hoc lesson.",
		aliases: [],
		createdAt: "2026-01-01T00:00:01.000Z",
		provenance: [
			{ chatId: lesson.chat.id, messageId: "m2" },
			{ chatId: outsideChat.id, messageId: "m3" },
		],
	});

	return {
		curriculumId: created.curriculum.id,
		architectChatId: created.curriculum.architectChatId,
		lessonChatId: lesson.chat.id,
		practiceChatId: practice.chat.id,
		outsideChatId: outsideChat.id,
		exclusiveId,
		sharedId,
	};
}

function findNode(id: string) {
	return graphStore.readNodes().find((n) => n.id === id) ?? null;
}

describe("Curriculum deletion — progressive cascading safety with strict exclusive-provenance Sky protection", () => {
	it("base delete preserves linked lessons, practice sittings, and all Sky stars", async () => {
		useIsolatedDataDir("lh-cur-del-base-");
		const s = seedCurriculumWithSky("Base");
		const impact = getCurriculumDeletionImpact(s.curriculumId);
		assert.deepEqual(impact, {
			linkedLessonCount: 1,
			linkedPracticeCount: 1,
			exclusiveSkyNodeCount: 1,
		});

		const deleted = await deleteCurriculumById(s.curriculumId);
		assert.equal(deleted, true);
		assert.equal(curriculumStore.getCurriculum(s.curriculumId), null);
		assert.equal(chatStore.getChat(s.architectChatId), null);
		assert.ok(chatStore.getChat(s.lessonChatId), "Linked lesson must stay intact");
		assert.ok(chatStore.getChat(s.practiceChatId), "Linked practice must stay intact");
		assert.ok(findNode(s.exclusiveId), "Exclusive Sky star must stay intact");
		assert.ok(findNode(s.sharedId), "Shared Sky star must stay intact");
	});

	it("deleteSessions=true, deleteSkyNodes=false removes linked sittings while keeping all Sky stars", async () => {
		useIsolatedDataDir("lh-cur-del-sess-");
		const s = seedCurriculumWithSky("Sessions");

		const deleted = await deleteCurriculumById(s.curriculumId, {
			deleteSessions: true,
			deleteSkyNodes: false,
		});
		assert.equal(deleted, true);
		assert.equal(chatStore.getChat(s.lessonChatId), null);
		assert.equal(chatStore.getChat(s.practiceChatId), null);
		assert.ok(findNode(s.exclusiveId), "Sky stars stay untouched when deleteSkyNodes is false");
		assert.ok(findNode(s.sharedId));
	});

	it("deleteSessions=true, deleteSkyNodes=true removes strictly exclusive Sky stars and preserves shared stars", async () => {
		useIsolatedDataDir("lh-cur-del-sky-");
		const s = seedCurriculumWithSky("Sky");

		const deleted = await deleteCurriculumById(s.curriculumId, {
			deleteSessions: true,
			deleteSkyNodes: true,
		});
		assert.equal(deleted, true);
		assert.equal(chatStore.getChat(s.lessonChatId), null);
		assert.equal(chatStore.getChat(s.practiceChatId), null);
		assert.equal(findNode(s.exclusiveId), null, "Exclusive-provenance Sky star must be removed");
		const survivingShared = findNode(s.sharedId);
		assert.ok(survivingShared, "Shared Sky star with outside provenance must survive");
		assert.ok(
			survivingShared.provenance.some((p) => p.chatId === s.outsideChatId),
			"Outside provenance must remain on shared Sky star",
		);
	});
});
