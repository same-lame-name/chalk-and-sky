import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Value } from "typebox/value";
import { riskOf } from "../components/acp-permission-prompt.tsx";
import { buildDemoSrcDoc, buildDemoThemeStyle } from "../components/artifacts/demo-card.tsx";
import { PromptSegmentRow, promptSegmentName } from "../components/settings/prompt-segment-row.tsx";
import HomeLoading from "../app/loading.tsx";
import ChatLoading from "../app/chat/[id]/loading.tsx";
import GraphLoading from "../app/knowledge/loading.tsx";
import { createVisualTools } from "../src/agent/subagents/visual-maker.ts";
import { visualInputSchema } from "../src/agent/tools/jobs.ts";
import { cropFraction, MIN_CROP_SIDE } from "../src/agent/tools/pdf-figure.ts";
import { practiceProblemInputSchema } from "../src/core/practice-problems.ts";
import {
	folderAndDescendants,
	graphFolderCheck,
	graphFolderIds,
	graphFolderVisibleIds,
	toggleGraphFolder,
} from "../src/core/session-folders.ts";
import type { SourceOrganization } from "../src/core/source-organization.ts";
import { translateToolActivity } from "../src/core/teacher-activity.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("Phase E1 · PDF figure cropping & visual tool contract", () => {
	it("clamps and rounds crop boxes into page fractions and rejects tiny crops", () => {
		const crop = cropFraction({ x: -10, y: 200, width: 410, height: 300 }, 1000, 1000);
		assert.deepEqual(crop, { x: 0, y: 0.2, width: 0.4, height: 0.3 });

		assert.throws(
			() => cropFraction({ x: 10, y: 10, width: MIN_CROP_SIDE - 1, height: 100 }, 800, 600),
			/at least/i,
		);
	});

	it("accepts visual pdf input schema and registers crop_page only when pdf source is present", () => {
		const valid = Value.Check(visualInputSchema, {
			brief: "Highlight the second branch of the figure",
			pdf: { path: "./notes/chapter2.pdf", page: 4 },
		});
		assert.equal(valid, true);

		const toolsWithoutPdf = createVisualTools();
		assert.equal("crop_page" in toolsWithoutPdf, false);

		const toolsWithPdf = createVisualTools({ pdf: true });
		assert.equal("crop_page" in toolsWithPdf, true);
		assert.equal(toolsWithPdf.crop_page?.name, "crop_page");
	});

	it("documents PDF figure cropping in teacher/55-images.md", () => {
		const prompt = fs.readFileSync(path.join(ROOT, "src/agent/prompts/teacher/55-images.md"), "utf8");
		assert.match(prompt, /pdf:\s*\{\s*sourceId,\s*page\s*\}/);
		assert.match(prompt, /\{\s*path,\s*page\s*\}/);
		assert.match(prompt, /crop/i);
	});
});

describe("Phase E2 · Sky notebook filter & cycle-safe folder tree helpers", () => {
	const org: SourceOrganization = {
		version: 1,
		folders: [
			{ id: "f-math", name: "Math", parentId: null, createdAt: "2026-01-01T00:00:00Z" },
			{ id: "f-calc", name: "Calculus", parentId: "f-math", createdAt: "2026-01-01T00:00:00Z" },
			{ id: "f-empty", name: "Empty", parentId: null, createdAt: "2026-01-01T00:00:00Z" },
		],
		placements: {
			"src-1": { folderId: "f-calc" },
			"src-2": { folderId: "f-math" },
		},
	};

	it("lists only folders whose subtrees hold graph sources and computes indeterminate state", () => {
		const listed = graphFolderIds(org, new Set(["src-1"]));
		assert.deepEqual([...listed].sort(), ["f-calc", "f-math"]);

		// Toggling parent selects parent + descendant
		const selected = toggleGraphFolder(org, new Set(), "f-math", true, listed);
		assert.deepEqual(graphFolderCheck(org, selected, "f-math", listed), { checked: true, indeterminate: false });
		assert.deepEqual(graphFolderCheck(org, selected, "f-calc", listed), { checked: true, indeterminate: false });

		// Unchecking child turns parent indeterminate
		const partial = toggleGraphFolder(org, selected, "f-calc", false, listed);
		assert.deepEqual(graphFolderCheck(org, partial, "f-calc", listed), { checked: false, indeterminate: false });
		assert.deepEqual(graphFolderCheck(org, partial, "f-math", listed), { checked: true, indeterminate: true });
	});

	it("filters visible graph node ids to matching sources and complete implication links", () => {
		const listed = graphFolderIds(org, new Set(["src-1", "src-2"]));
		const visible = graphFolderVisibleIds({
			organization: org,
			selected: new Set(["f-calc"]),
			listed,
			propositionIds: ["n1", "n2", "n3"],
			nodeSources: {
				n1: ["src-1"],
				n2: ["src-1"],
				n3: ["src-2"],
			},
			impLinks: [
				{ id: "imp-complete", premises: ["n1"], conclusion: "n2" },
				{ id: "imp-partial", premises: ["n1"], conclusion: "n3" },
			],
		});
		assert.ok(visible);
		assert.equal(visible.has("n1"), true);
		assert.equal(visible.has("n2"), true);
		assert.equal(visible.has("imp-complete"), true);
		assert.equal(visible.has("imp-partial"), false);
		assert.equal(visible.has("n3"), false);
	});

	it("handles cyclic parent pointers safely in folderAndDescendants", () => {
		const cyclic: SourceOrganization = {
			version: 1,
			folders: [
				{ id: "a", name: "A", parentId: "b", createdAt: "2026-01-01T00:00:00Z" },
				{ id: "b", name: "B", parentId: "a", createdAt: "2026-01-01T00:00:00Z" },
			],
			placements: {},
		};
		assert.deepEqual(folderAndDescendants(cyclic, "a"), ["a", "b"]);
	});
});

describe("Phase E3 · PromptSegmentRow formatting and rendering", () => {
	it("formats prompt segment filenames cleanly", () => {
		assert.equal(promptSegmentName("prober/10-probe-doctrine.md"), "Probe doctrine");
		assert.equal(promptSegmentName("shared/25-confidence.md"), "Confidence");
		assert.equal(promptSegmentName("teacher/55-images.md"), "Images");
	});

	it("renders View default, override action, and In use indicator", () => {
		const html = renderToStaticMarkup(
			React.createElement(PromptSegmentRow, {
				path: "teacher/55-images.md",
				usageHint: "Figures & image crops",
				hasOverride: true,
				enabled: true,
				busy: false,
				switching: false,
				onView: () => {},
				onEdit: () => {},
				onToggle: () => {},
			}),
		);
		assert.match(html, /Images/);
		assert.match(html, /View default/);
		assert.match(html, /Edit override/);
		assert.match(html, /Your version/);
	});
});

describe("Phase E4 · Route shells & backlog convergence (E2, E3, E5, B5)", () => {
	it("classifies ACP permission risk using explicit kind and safeRead before tool-name fallback (E2)", () => {
		assert.equal(riskOf("custom_tool", "execute", false), "run");
		assert.equal(riskOf("custom_tool", "edit", false), "change");
		assert.equal(riskOf("custom_tool", "read", false), "read");
		assert.equal(riskOf("custom_tool", "execute", true), "read");
		assert.equal(riskOf("run_command"), "run");
	});

	it("accepts optional short title on practiceProblemInputSchema (E3)", () => {
		const withTitle = Value.Check(practiceProblemInputSchema, {
			title: "Integration by Parts",
			statement: "Evaluate the integral of x e^x dx.",
			mode: "composition",
			modelSolution: "Use u = x and dv = e^x dx.",
		});
		assert.equal(withTitle, true);
	});

	it("injects Chalk & Sky CSS theme variables into demo <head> alongside resize bridge (E5)", () => {
		const style = buildDemoThemeStyle({
			mode: "light",
			board: "#F5F2EB",
			boardRaised: "#EFECE4",
			chalk: "#1C1A17",
			chalkSoft: "#3E3B35",
			dust: "#6F6A61",
			line: "#DDD7CA",
			ink: "#235789",
			inkWash: "rgba(35,87,137,0.08)",
			tick: "#2E6F40",
			miss: "#A63A32",
			caution: "#9A6700",
		});
		const doc = buildDemoSrcDoc("<!doctype html><html><head><title>Demo</title></head><body><p>Hi</p></body></html>", style);
		assert.match(doc, /<head><style data-lh-demo-theme>:root\{color-scheme:light;--board:#F5F2EB;/);
		assert.match(doc, /demo-resize.*<\/body>/s);
	});

	it("translates ACP startup cold-start activity into calm classroom copy (B5)", () => {
		const translated = translateToolActivity("acp_startup", undefined, { acpKind: "startup" });
		assert.equal(translated.live, "Getting the room ready…");
		assert.equal(translated.settled, null);
	});

	it("renders warm Chalk/Paper route loading shells without errors (Principle 11)", () => {
		const homeHtml = renderToStaticMarkup(React.createElement(HomeLoading));
		const chatHtml = renderToStaticMarkup(React.createElement(ChatLoading));
		const graphHtml = renderToStaticMarkup(React.createElement(GraphLoading));
		assert.match(homeHtml, /data-testid="route-loading-shell"/);
		assert.match(homeHtml, /Opening the room…/);
		assert.match(chatHtml, /data-testid="chat-loading-shell"/);
		assert.match(chatHtml, /Opening the room…/);
		assert.match(graphHtml, /data-testid="graph-loading-shell"/);
		assert.match(graphHtml, /Opening your Sky…/);
	});
});

describe("Phase E5 · Cross-platform runner, smoke scripts & CI gates", () => {
	it("ships scripts/run-tests.mjs, standalone smoke scripts, and .github/workflows/ci.yml", () => {
		for (const rel of [
			"scripts/run-tests.mjs",
			"scripts/smoke-server.mjs",
			"scripts/smoke-provider-runtime.mjs",
			"scripts/smoke-demo-runtime.mjs",
			"scripts/smoke-compression-runtime.mjs",
			"scripts/smoke-core-plugins.mjs",
			".github/workflows/ci.yml",
		]) {
			const full = path.join(ROOT, rel);
			assert.equal(fs.existsSync(full), true, `missing ${rel}`);
			assert.ok(fs.readFileSync(full, "utf8").length > 100, `empty ${rel}`);
		}
		const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
		assert.equal(pkg.scripts.test, "node scripts/run-tests.mjs");
		assert.equal(pkg.scripts["smoke:server"], "node scripts/smoke-server.mjs");
		assert.equal(pkg.scripts["smoke:providers"], "node scripts/smoke-provider-runtime.mjs");
	});
});
