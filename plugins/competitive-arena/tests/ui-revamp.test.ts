import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MARK_PATHS } from "../../../components/teacher-mark-paths.ts";
import {
	ARENA_MARK_PATHS,
	describeEnvIssues,
	shortProblemLabel,
	verdictLabel,
	verdictMarkKind,
} from "../src/marks.ts";
import { verdictBadgeColor } from "../src/frontend-utils.ts";

describe("Arena UI revamp (Item 8)", () => {
	it("copies TeacherMark stroke paths verbatim from components/teacher-mark-paths.ts", () => {
		assert.deepEqual(ARENA_MARK_PATHS.tick, MARK_PATHS.tick);
		assert.deepEqual(ARENA_MARK_PATHS.notYet, MARK_PATHS.notYet);
		assert.deepEqual(ARENA_MARK_PATHS.setAside, MARK_PATHS.setAside);
		assert.deepEqual(ARENA_MARK_PATHS.caution, MARK_PATHS.caution);
	});

	it("maps verdicts to TeacherMark dispositions and classroom words", () => {
		assert.equal(verdictMarkKind("AC"), "tick");
		assert.equal(verdictLabel("AC"), "accepted");
		assert.equal(verdictMarkKind("WA"), "not-yet");
		assert.equal(verdictLabel("WA"), "wrong answer");
		assert.equal(verdictMarkKind("TLE"), "caution");
		assert.equal(verdictLabel("TLE"), "time limit");
		assert.equal(verdictMarkKind("SKIPPED"), "none");
		assert.equal(verdictLabel("SKIPPED"), "not attempted");
		assert.equal(verdictBadgeColor("AC"), "var(--tick)");
		assert.equal(verdictBadgeColor("WA"), "var(--miss)");
		assert.equal(verdictBadgeColor("TLE"), "var(--caution)");
	});

	it("translates failing environment items into warm teacher voice", () => {
		const desc = describeEnvIssues([
			{ id: "python3", label: "Python 3", ok: true, required: true, detail: "ok" },
			{ id: "gpp", label: "C++ compiler", ok: false, required: false, detail: "missing" },
			{ id: "curl_cffi", label: "Codeforces fetch", ok: false, required: false, detail: "missing" },
		]);
		assert.ok(desc);
		assert.match(desc.headline, /can't compile C\+\+/i);
		assert.match(desc.body, /hidden tests can't run/i);
		assert.match(desc.body, /optional and also missing/i);
		assert.equal(desc.blocking, true);
		assert.ok(desc.commands.some((c) => c.command.includes("g++")));
	});

	it("shortProblemLabel extracts problem code or short title", () => {
		assert.equal(shortProblemLabel("C. Balanced Cuts", "c"), "C");
		assert.equal(shortProblemLabel("Two Arrays", "b"), "Two Arrays");
	});

	it("styles.css uses only classroom role tokens (no legacy shadcn or --lh-* variables)", () => {
		const entryUrl = new URL("../src/styles.css", import.meta.url);
		const rawCss = readFileSync(entryUrl, "utf8");
		const css = rawCss.replace(
			/@import\s+["']([^"']+)["'];?/g,
			(_m, rel: string) => readFileSync(new URL(rel, entryUrl), "utf8"),
		);
		for (const legacy of [
			"--foreground",
			"--muted-foreground",
			"--background",
			"--card",
			"--primary",
			"--accent",
			"--border",
			"--destructive",
			"--lh-accent",
			"--lh-success",
			"--lh-error",
			"--lh-warning",
		]) {
			assert.ok(!css.includes(`var(${legacy}`), `styles.css must not read legacy ${legacy}`);
		}
		for (const role of ["--board", "--board-raised", "--board-deep", "--chalk", "--dust", "--ink", "--on-ink", "--tick", "--miss", "--caution"]) {
			assert.ok(css.includes(role), `styles.css uses role ${role}`);
		}
	});
});
