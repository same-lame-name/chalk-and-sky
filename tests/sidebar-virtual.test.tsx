import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import {
	buildSidebarVirtualLayout,
	computeScrollTopForRow,
	computeVisibleWindow,
	SIDEBAR_GROUP_HEADER_HEIGHT_PX,
	SIDEBAR_SESSION_ROW_HEIGHT_PX,
	SIDEBAR_VIRTUALIZE_THRESHOLD,
} from "../components/sidebar-virtual.ts";
import { LessonsList, recencyGroup } from "../components/sidebar.tsx";
import type { ChatListItem } from "../src/core/index.ts";

const T0 = Date.parse("2026-12-10T18:00:00Z");

function makeChats(count: number): ChatListItem[] {
	return Array.from({ length: count }, (_, i) => {
		const ageHours = i < 4 ? i + 1 : i < 20 ? 30 + i : 240 + i;
		const ts = new Date(T0 - ageHours * 3600_000).toISOString();
		return {
			id: `chat_virt_${i}`,
			title: `Lesson ${i}`,
			kind: "teach",
			createdAt: ts,
			updatedAt: ts,
			messageCount: 6,
			phase: "teach",
			pendingQuestion: false,
			pendingProblem: false,
			busy: false,
			compacting: false,
		};
	});
}

describe("sidebar-virtual pure geometry", () => {
	it("builds cumulative offsets with recency group headers and fast chatRowIndex lookup", () => {
		const chats = makeChats(30);
		const layout = buildSidebarVirtualLayout(chats, {
			includeRecencyGroups: true,
			recencyGroupOf: (iso) => recencyGroup(iso, new Date(T0)),
		});
		// 3 recency groups (Today, This week, Earlier) + 30 sessions = 33 rows
		assert.equal(layout.rows.length, 33);
		assert.equal(
			layout.totalHeight,
			3 * SIDEBAR_GROUP_HEADER_HEIGHT_PX + 30 * SIDEBAR_SESSION_ROW_HEIGHT_PX,
		);
		assert.equal(layout.offsets[0], 0);
		assert.equal(layout.offsets[1], SIDEBAR_GROUP_HEADER_HEIGHT_PX);
		assert.equal(layout.chatRowIndex.get("chat_virt_0"), 1);
		assert.equal(layout.chatRowIndex.get("chat_virt_29"), 32);
	});

	it("windows an 800-session list down to ~30 mounted rows with exact spacer totals", () => {
		const chats = makeChats(800);
		const layout = buildSidebarVirtualLayout(chats, {
			includeRecencyGroups: true,
			recencyGroupOf: (iso) => recencyGroup(iso, new Date(T0)),
		});

		const topWin = computeVisibleWindow({
			rows: layout.rows,
			offsets: layout.offsets,
			totalHeight: layout.totalHeight,
			scrollTop: 0,
			viewportHeight: 660,
			overscan: 8,
		});
		assert.equal(topWin.startIndex, 0);
		assert.equal(topWin.topSpacerPx, 0);
		assert.ok(topWin.endIndex - topWin.startIndex <= 26, `expected <=26 mounted rows, got ${topWin.endIndex - topWin.startIndex}`);
		const renderedHTop = layout.rows
			.slice(topWin.startIndex, topWin.endIndex)
			.reduce((s, r) => s + r.height, 0);
		assert.equal(topWin.topSpacerPx + renderedHTop + topWin.bottomSpacerPx, layout.totalHeight);

		// Scroll halfway down (~20,000px)
		const midWin = computeVisibleWindow({
			rows: layout.rows,
			offsets: layout.offsets,
			totalHeight: layout.totalHeight,
			scrollTop: 20_000,
			viewportHeight: 660,
			overscan: 8,
		});
		assert.ok(midWin.startIndex > 300);
		assert.ok(midWin.endIndex - midWin.startIndex <= 32);
		assert.ok(midWin.topSpacerPx > 15_000);
		assert.ok(midWin.bottomSpacerPx > 15_000);
		const renderedHMid = layout.rows
			.slice(midWin.startIndex, midWin.endIndex)
			.reduce((s, r) => s + r.height, 0);
		assert.equal(midWin.topSpacerPx + renderedHMid + midWin.bottomSpacerPx, layout.totalHeight);
	});

	it("computes nearest scrollTop for keyboard-targeted rows below or above the viewport", () => {
		const chats = makeChats(200);
		const layout = buildSidebarVirtualLayout(chats, { includeRecencyGroups: false });
		const idx100 = layout.chatRowIndex.get("chat_virt_100")!;
		const below = computeScrollTopForRow({
			rowIndex: idx100,
			rows: layout.rows,
			offsets: layout.offsets,
			scrollTop: 0,
			viewportHeight: 600,
			containerOffsetTop: 120,
		});
		assert.ok(below !== null && below > 5000);

		// Already visible returns null (0px unnecessary jump)
		const visible = computeScrollTopForRow({
			rowIndex: idx100,
			rows: layout.rows,
			offsets: layout.offsets,
			scrollTop: below!,
			viewportHeight: 600,
			containerOffsetTop: 120,
		});
		assert.equal(visible, null);
	});
});

describe("LessonsList virtualization threshold", () => {
	it("renders large lists (> threshold) windowed in SSR instead of mounting all 800 rows", () => {
		const big = makeChats(SIDEBAR_VIRTUALIZE_THRESHOLD + 240);
		const html = renderToStaticMarkup(
			<LessonsList shown={big} activeId="chat_virt_0" now={new Date(T0)} onOpen={() => {}} />,
		);
		assert.ok(html.includes('data-testid="virtualized-session-list"'));
		const mountedRows = (html.match(/data-testid="session-row"/g) ?? []).length;
		assert.ok(mountedRows > 10 && mountedRows < 40, `expected 10..40 mounted rows, got ${mountedRows}`);
		assert.ok(html.includes("Lesson 0"));
		assert.ok(!html.includes("Lesson 299"), "far-off tail row must not be mounted initially");
	});
});
