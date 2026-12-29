import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import {
	MODEL_SLOT_TRIGGER_WIDTH,
	SETTINGS_CONTROL_WIDTH,
	SettingsMenuTrigger,
	THINKING_SLOT_TRIGGER_WIDTH,
	ThinSelect,
} from "../components/settings/controls.tsx";
import { CurriculaSection } from "../components/settings/curricula-section.tsx";
import { AgentSection } from "../components/settings/agent-section.tsx";
import { AgentAdvancedDrawer } from "../components/settings/agent-advanced-drawer.tsx";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import { AppearanceSection } from "../components/settings/appearance-section.tsx";
import { GraphSection } from "../components/settings/graph-section.tsx";
import { GeneralPreferencesProvider } from "../components/settings/general-preferences.tsx";
import { SkyComposer } from "../components/platform/composer.tsx";
import { SkyCommandBar } from "../components/sky/sky-command-bar.tsx";
import { isNodeVisible } from "../components/sky/sky-helpers.ts";
import { BOARD_DOCK_FLOOR, DOCKED_SIDE_THREAD_PADDING } from "../components/board/layout.ts";
import { SideThreadPanel } from "../components/side-thread.tsx";
import { NavigationPendingProvider, notifyNavigationPending } from "../components/navigation-pending.tsx";
import { peekRoomTransitionClock, resetRoomTransitionClock } from "../components/room-loading-shell.tsx";
import {
	discoverPromptAgents,
	effectiveCatalogPromptSegments,
	PROMPT_SEGMENT_DESCRIPTIONS,
} from "../src/agent/prompt-segments.ts";
import { DEFAULT_THEME, FACTORY_SETTINGS, type GraphSettings } from "../src/core/index.ts";
import { installModalDom } from "./modal-dom.ts";

let root: Root | undefined;
let cleanup: (() => void) | undefined;

function setupDom() {
	const dom = parseHTML("<html><head></head><body><div id='root'></div></body></html>");
	const globals = {
		React,
		window: dom.window,
		self: dom.window,
		document: dom.document,
		Element: dom.window.Element,
		HTMLElement: dom.window.HTMLElement,
		Node: dom.window.Node,
		CustomEvent: dom.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	const restoreModal = installModalDom(dom);
	root = createRoot(dom.document.querySelector("#root")!);
	cleanup = () => {
		restoreModal();
		for (const [k, desc] of saved) {
			if (desc) Object.defineProperty(globalThis, k, desc);
			else Reflect.deleteProperty(globalThis, k);
		}
	};
	return dom;
}

afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	await new Promise((r) => setTimeout(r, 5));
	cleanup?.();
	cleanup = undefined;
	resetRoomTransitionClock();
});

const NOOP_DICTATION = {
	active: false,
	phase: "idle" as const,
	supported: true,
	keyPresent: true,
	level: 0,
	error: null,
	outcome: null,
	toggle: () => {},
	start: () => {},
	finish: async () => {},
	cancel: () => {},
	clearOutcome: () => {},
};

const NOOP_SKY_IMPORT = {
	stagingOpen: false,
	stagedFiles: [],
	stagingNotices: [],
	selectedFolderId: null,
	setSelectedFolderId: () => {},
	availableFolders: [],
	queuedFiles: [],
	pendingDuplicates: [],
	groupedRuns: [],
	stoppingChatIds: new Set<string>(),
	delta: null,
	hasRunningWork: false,
	openStaging: () => {},
	closeStaging: () => {},
	stageFiles: () => {},
	removeStagedFile: () => {},
	confirmImport: async () => {},
	cancelQueuedFile: () => {},
	reextractDuplicate: () => {},
	skipDuplicate: () => {},
	stopRun: async () => {},
	createNotebook: async () => null,
	dismissDelta: () => {},
};

describe("UI Consistency, Spatial Stability & Ergonomics Polish Pass", () => {
	it("#1: dropdown primitives lock to stable fixed widths with narrow-viewport safety; Curricula matches Teacher model geometry", () => {
		const triggerHtml = renderToStaticMarkup(
			<SettingsMenuTrigger value="Short" data-testid="t1" />,
		);
		const { document: tDoc } = parseHTML(triggerHtml);
		const tBtn = tDoc.querySelector('[data-testid="t1"]')!;
		for (const token of SETTINGS_CONTROL_WIDTH.split(" ")) {
			assert.ok(tBtn.className.includes(token), `SettingsMenuTrigger includes ${token}`);
		}

		const selectHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<ThinSelect ariaLabel="Demo" value="a" onChange={() => {}} testid="s1">
					<option value="a">A</option>
					<option value="b">A much longer option label</option>
				</ThinSelect>
			</InteractionLayersProvider>,
		);
		const { document: sDoc } = parseHTML(selectHtml);
		const sBtn = sDoc.querySelector('[data-testid="s1"]')!;
		const sWrapper = sBtn.parentElement!;
		for (const token of SETTINGS_CONTROL_WIDTH.split(" ")) {
			assert.ok(sWrapper.className.includes(token), `ThinSelect wrapper includes ${token}`);
		}
		assert.ok(sBtn.className.includes("w-full"), "ThinSelect trigger fills its fixed wrapper");

		const models = { strong: { model: { provider: "anthropic", id: "claude-sonnet-4-20250514" } } };
		const curriculaHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<GeneralPreferencesProvider initialGeneral={{ developerMode: false }}>
					<CurriculaSection
						curricula={{ model: { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" } }}
						models={models}
						onSectionChange={() => true}
					/>
				</GeneralPreferencesProvider>
			</InteractionLayersProvider>,
		);
		const { document: cDoc } = parseHTML(curriculaHtml);
		assert.ok(cDoc.querySelector('[data-testid="model-slot-column-headers"]'), "Curricula shows Model/Thinking headers");
		const mTrigger = cDoc.querySelector('[data-testid="curricula-model-trigger"]')!;
		const tTrigger = cDoc.querySelector('[data-testid="curricula-thinking-trigger"]')!;
		for (const token of MODEL_SLOT_TRIGGER_WIDTH.split(" ")) {
			assert.ok(mTrigger.className.includes(token), `Curricula model trigger shares ${token}`);
		}
		for (const token of THINKING_SLOT_TRIGGER_WIDTH.split(" ")) {
			assert.ok(tTrigger.className.includes(token), `Curricula thinking trigger shares ${token}`);
		}
		const resetBtn = cDoc.querySelector('[data-testid="curricula-model-reset"]')!;
		assert.ok(resetBtn, "Curricula reset button exists when override is active");
		assert.equal(
			cDoc.querySelector('[data-testid="curricula-row-model"]')?.contains(resetBtn),
			false,
			"Reset sits in SettingsGroup trailing header so it never squeezes the ModelSlotPicker row",
		);
	});

	it("#3 & #4: every built-in prompt segment exposes a single-source description and renders inside clear room group cards (zero nested collapsibles)", () => {
		for (const agent of discoverPromptAgents()) {
			const segments = effectiveCatalogPromptSegments(agent, {});
			assert.ok(segments.length > 0, `${agent} has segments`);
			for (const seg of segments) {
				assert.ok(
					seg.description && seg.description.trim().length > 10,
					`missing description for ${seg.path} (in ${agent})`,
				);
				assert.equal(seg.description, PROMPT_SEGMENT_DESCRIPTIONS[seg.path]);
			}
		}

		const prompts = {
			lesson: effectiveCatalogPromptSegments("lesson", {}),
			"curriculum-architect": effectiveCatalogPromptSegments("curriculum-architect", {}),
		};
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<AgentAdvancedDrawer
					agent={undefined}
					models={undefined}
					graph={undefined}
					resolvedExtractionChunkTokens={FACTORY_SETTINGS.graph.extractionChunkTokens}
					resolvedWorkerConcurrency={FACTORY_SETTINGS.agent.workerRequestConcurrency}
					resolvedMaterials={FACTORY_SETTINGS.agent.materials}
					compaction={undefined}
					resolvedCompaction={FACTORY_SETTINGS.compaction}
					prompts={prompts}
					promptsFailed={false}
					developerMode={false}
					switchPending={false}
					switchError={null}
					onModelsChange={() => {}}
					onGraphChange={() => true}
					onSectionChange={() => true}
					onCompactionChange={() => true}
					onReadPrompts={() => {}}
					onSwitchSegment={() => {}}
					onSaveSegment={async () => "saved"}
					onDeleteSegment={async () => "deleted"}
				/>
			</InteractionLayersProvider>,
		);
		const { document } = parseHTML(html);
		assert.ok(document.querySelector('[data-testid="prompt-section-header-lesson"]'), "distinct Lesson group header");
		assert.ok(document.querySelector('[data-testid="prompt-section-header-curriculum-architect"]'), "distinct Curriculum group header");
		assert.ok(document.querySelector('[data-testid="prompt-description-lesson/00-phase-gate.md"]'), "room-specific segment shows description");
		assert.ok(document.querySelector('[data-testid="prompt-description-shared/10-voice.md"]'), "shared segment shows description");
		// Verify zero nested collapsibles inside group-prompts
		assert.equal(
			document.querySelectorAll('[data-testid="group-prompts"] button[aria-expanded]').length,
			0,
			"no nested collapsible accordions inside System prompts",
		);
	});

	it("#5: flipping Your Sky OFF opens warning confirmation dialog; Cancel/Esc keeps ON, Confirm writes OFF, and OFF -> ON is instant", async () => {
		setupDom();
		const writes: GraphSettings[] = [];
		let currentGraph: GraphSettings = { enabled: true, rendering: true };

		const renderGraph = () =>
			root!.render(
				<InteractionLayersProvider>
					<GraphSection
						graph={currentGraph}
						onSectionChange={(next) => {
							writes.push(next);
							currentGraph = next;
							return true;
						}}
					/>
				</InteractionLayersProvider>,
			);

		await act(async () => renderGraph());
		assert.equal(document.querySelector('[data-testid="sky-memory-note"]'), null, "meek standalone box removed");
		const toggle = document.querySelector<HTMLButtonElement>('[data-testid="toggle-extraction-enabled"]')!;
		assert.equal(toggle.getAttribute("aria-checked"), "true");

		// Click ON -> OFF: dialog opens, NO write yet
		await act(async () => toggle.click());
		assert.equal(writes.length, 0, "turning Your Sky OFF waits for confirmation");
		assert.ok(document.querySelector('[data-testid="sky-disable-dialog"]'), "warning confirmation dialog appears");

		// Cancel keeps Your Sky ON
		await act(async () => {
			document.querySelector<HTMLButtonElement>('[data-testid="sky-disable-cancel"]')!.click();
		});
		assert.equal(writes.length, 0);
		assert.equal(document.querySelector('[data-testid="sky-disable-dialog"]'), null);

		// Confirm writes enabled: false
		await act(async () => toggle.click());
		await act(async () => {
			document.querySelector<HTMLButtonElement>('[data-testid="sky-disable-confirm"]')!.click();
		});
		assert.equal(writes.length, 1);
		assert.equal(writes[0]?.enabled, false);

		// Re-render in OFF state: dependent controls are dimmed, and toggling back ON is instant
		await act(async () => renderGraph());
		assert.ok(
			document.querySelector('[data-testid="graph-row-rendering"]')?.className.includes("opacity-40"),
			"Sky map row dims when Your Sky is OFF",
		);
		assert.ok(
			document.querySelector('[data-testid="sky-map-display-disclosure"]')?.className.includes("opacity-40"),
			"Sky map display disclosure dims when Your Sky is OFF",
		);

		const toggleOff = document.querySelector<HTMLButtonElement>('[data-testid="toggle-extraction-enabled"]')!;
		await act(async () => toggleOff.click());
		assert.equal(document.querySelector('[data-testid="sky-disable-dialog"]'), null, "turning ON never opens confirmation dialog");
		assert.equal(writes.length, 2);
		assert.equal(writes[1]?.enabled, true);
	});

	it("#6: Compaction threshold (default 150,000), Extraction chunk budget, and Heading weight show helpful non-echo hints", () => {
		const agentHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<AgentSection
					agent={undefined}
					models={undefined}
					graph={undefined}
					compaction={undefined}
					onSectionChange={() => true}
					onModelsChange={() => {}}
					onGraphChange={() => true}
					onCompactionChange={() => true}
				/>
			</InteractionLayersProvider>,
		);
		assert.equal(FACTORY_SETTINGS.compaction.thresholdTokens, 150_000, "factory default stays 150,000");
		assert.ok(agentHtml.includes("auto-clamps to fit smaller model windows"), "compaction hint explains auto-clamping");
		assert.ok(!agentHtml.includes(">150000 tok<"), "no raw echo hint for compaction threshold");

		const appearanceHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<AppearanceProvider initialAppearance={undefined} initialTheme={DEFAULT_THEME}>
					<AppearanceSection appearance={undefined} onSectionChange={() => true} />
				</AppearanceProvider>
			</InteractionLayersProvider>,
		);
		assert.ok(appearanceHtml.includes("Font weight for lesson and document headings (100–900, default 600)."));
	});

	it("#7 & #8: SkyComposer uses the unified 2-row shell with invariant input wrapper, alias matching, and honest hybrid search states", async () => {
		const emptySkyComposerHtml = renderToStaticMarkup(
			<SkyComposer
				value=""
				onChange={() => {}}
				onJumpToTopMatch={() => {}}
				canJump={false}
				placeholder="Search ideas…"
				onStageFiles={() => {}}
				leadingSlot={<div data-testid="sky-filter-slot">All</div>}
			/>,
		);
		const typedSkyComposerHtml = renderToStaticMarkup(
			<SkyComposer
				value="B"
				onChange={() => {}}
				onJumpToTopMatch={() => {}}
				canJump
				placeholder="Search ideas…"
				onStageFiles={() => {}}
				leadingSlot={<div data-testid="sky-filter-slot">All</div>}
			/>,
		);
		const { document: emptyDoc } = parseHTML(emptySkyComposerHtml);
		const { document: typedDoc } = parseHTML(typedSkyComposerHtml);
		const emptyTextbox = emptyDoc.querySelector('[role="textbox"]')!;
		const typedTextbox = typedDoc.querySelector('[role="textbox"]')!;
		assert.equal(emptyDoc.querySelector('[data-testid="sky-search-clear"]'), null, "clear button omitted when empty");
		assert.ok(typedDoc.querySelector('[data-testid="sky-search-clear"]'), "clear button shown when query is non-empty");
		assert.equal(emptyTextbox.parentElement?.tagName, "DIV", "empty SkyComposer wraps PathInput in invariant DIV");
		assert.equal(typedTextbox.parentElement?.tagName, "DIV", "typed SkyComposer keeps identical DIV wrapper around PathInput");
		assert.equal(
			emptyTextbox.parentElement?.className,
			typedTextbox.parentElement?.className,
			"wrapper classes stay identical across empty -> typed transitions",
		);
		assert.ok(emptyTextbox.className.includes("pl-2.5") && emptyTextbox.className.includes("pr-2.5"), "no-slot composer preserves pl-2.5 pr-2.5 alignment");

		const skyComposerHtml = renderToStaticMarkup(
			<SkyComposer
				value="eigen"
				onChange={() => {}}
				onJumpToTopMatch={() => {}}
				canJump
				placeholder="Search ideas…"
				onStageFiles={() => {}}
				leadingSlot={<div data-testid="sky-filter-slot">All</div>}
			/>,
		);
		const { document: scDoc } = parseHTML(skyComposerHtml);
		const form = scDoc.querySelector('[data-testid="composer"]')!;
		assert.ok(form.className.includes("flex-col"), "SkyComposer uses the 2-row flex-col shell");
		assert.equal(scDoc.querySelector('[data-testid="sky-search-icon"]'), null, "SkyComposer aligns left edge pixel-uniformly with room composers");
		assert.ok(scDoc.querySelector('[data-testid="sky-search-clear"]'), "clear button shown when query is non-empty");
		assert.ok(scDoc.querySelector('[data-testid="sky-filter-slot"]'), "leading provenance slot preserved");

		// Live React reconciliation check: toggling inputTrailingSlot ("" -> "B" -> "") never unmounts PathInput
		setupDom();
		const renderSkyComposer = (val: string) =>
			root!.render(
				<InteractionLayersProvider>
					<SkyComposer
						value={val}
						onChange={() => {}}
						onJumpToTopMatch={() => {}}
						canJump={val.length > 0}
						placeholder="Search ideas…"
						onStageFiles={() => {}}
					/>
				</InteractionLayersProvider>,
			);
		await act(async () => renderSkyComposer(""));
		const liveTextboxEmpty = document.querySelector('[role="textbox"]')!;
		const liveWrapperEmpty = liveTextboxEmpty.parentElement!;
		assert.equal(liveWrapperEmpty.tagName, "DIV");
		assert.equal(document.querySelector('[data-testid="sky-search-clear"]'), null);

		await act(async () => renderSkyComposer("B"));
		const liveTextboxTyped = document.querySelector('[role="textbox"]')!;
		assert.equal(liveTextboxTyped, liveTextboxEmpty, "PathInput DOM node must not remount on first keystroke");
		assert.equal(liveTextboxTyped.parentElement, liveWrapperEmpty, "parent DIV wrapper identity must remain invariant");
		assert.ok(document.querySelector('[data-testid="sky-search-clear"]'), "clear button mounts beside live PathInput");

		await act(async () => renderSkyComposer(""));
		assert.equal(document.querySelector('[role="textbox"]'), liveTextboxEmpty, "clearing back to empty must not remount PathInput");

		// Alias matching works in local isNodeVisible
		assert.equal(
			isNodeVisible({ name: "Eigenvalues", statement: "Scalars", aliases: ["characteristic roots"] }, "characteristic"),
			true,
		);

		// Pending search with no matches yet never flashes "No matching ideas."
		const loadingBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="quantum decoherence"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={0}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[]}
					searchLoading
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={3}
					notesOnlyCount={1}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(loadingBarHtml.includes('data-testid="sky-search-loading"'), "shows searching state while in flight");
		assert.ok(!loadingBarHtml.includes('data-testid="sky-search-no-match"'), "does not prematurely flash no-match");
		assert.ok(!loadingBarHtml.includes('data-testid="sky-search-refining"'), "does not duplicate refining footer when list is empty");

		// Stale-while-revalidate: pending search with live matches keeps showing matches + quiet refining footer
		const refiningBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="Bhish"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={1}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[
						{ id: "n-bhishma", name: "Bhishma's Vow", statement: "Celibacy vow for Hastinapura.", origin: "lesson", sourceLabel: "Mahabharata", matchKind: "lexical" },
					]}
					searchLoading
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={3}
					notesOnlyCount={1}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(refiningBarHtml.includes("Bhishma"), "keeps live matches visible while semantic refinement is in flight");
		assert.ok(refiningBarHtml.includes('data-testid="sky-search-refining"'), "renders quiet refining footer while pending");
		assert.ok(refiningBarHtml.includes("Searching by meaning…"), "refining footer communicates semantic pass");
		assert.ok(!refiningBarHtml.includes('data-testid="sky-search-no-match"'), "does not flash no-match while refining");
		assert.ok(!refiningBarHtml.includes('data-testid="sky-search-mode-keyword"'), "does not prematurely show keyword-only footer while refining");

		// 1-character prefix query: shows instant local matches with no misleading keyword-only footer
		const singleCharBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="B"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={1}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[
						{ id: "n-bhishma", name: "Bhishma's Vow", statement: "Celibacy vow for Hastinapura.", origin: "lesson", sourceLabel: "Mahabharata", matchKind: "lexical" },
					]}
					searchLoading={false}
					searchSemanticUsed={false}
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={3}
					notesOnlyCount={1}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(singleCharBarHtml.includes("Bhishma"), "shows instant 1-char local matches");
		assert.ok(!singleCharBarHtml.includes('data-testid="sky-search-mode-keyword"'), "suppresses keyword-only footer on 1-char query");
		assert.ok(!singleCharBarHtml.includes('data-testid="sky-search-refining"'), "does not show refining spinner on 1-char query");

		// Semantic search mode renders "by meaning" badge + semantic footer
		const semanticBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="energy conservation"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={1}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[
						{ id: "n1", name: "Noether's theorem", statement: "Symmetry implies conservation.", origin: "lesson", sourceLabel: "Mechanics", matchKind: "semantic" },
					]}
					searchLoading={false}
					searchSemanticUsed
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={1}
					notesOnlyCount={0}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(semanticBarHtml.includes('data-testid="sky-match-semantic-badge"'));
		assert.ok(semanticBarHtml.includes('data-testid="sky-search-mode-semantic"'));

		// Keyword-only mode surfaces Settings shortcut to enable semantic search
		const keywordBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="noether"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={1}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[
						{ id: "n1", name: "Noether's theorem", statement: "Symmetry implies conservation.", origin: "lesson", sourceLabel: "Mechanics", matchKind: "lexical" },
					]}
					searchLoading={false}
					searchSemanticUsed={false}
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={1}
					notesOnlyCount={0}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(keywordBarHtml.includes('data-testid="sky-search-mode-keyword"'));
		assert.ok(keywordBarHtml.includes('data-testid="sky-search-enable-semantic"'));

		// Degraded mode surfaces retry affordance on >= 2-char settled queries
		const degradedBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyCommandBar
					isEmpty={false}
					isTrulyEmpty={false}
					hasSnapshot
					query="noether"
					onQueryChange={() => {}}
					sourceFilter="all"
					onSourceFilterChange={() => {}}
					hasFolderFilter={false}
					visibleCount={1}
					searchMenuOpen
					onSearchMenuOpenChange={() => {}}
					searchMatches={[
						{ id: "n1", name: "Noether's theorem", statement: "Symmetry implies conservation.", origin: "lesson", sourceLabel: "Mechanics", matchKind: "lexical" },
					]}
					searchLoading={false}
					searchDegraded
					onRetrySemanticSearch={() => {}}
					onPickSearchMatch={() => {}}
					searchInputRef={{ current: null }}
					dictation={NOOP_DICTATION as never}
					lessonCount={1}
					notesOnlyCount={0}
					arrivalBanner={null}
					onDismissArrivalBanner={() => {}}
					skyImport={NOOP_SKY_IMPORT as never}
					onShowAddedInSky={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(degradedBarHtml.includes('data-testid="sky-search-degraded-note"'));
		assert.ok(degradedBarHtml.includes('data-testid="sky-search-retry-semantic"'));
	});

	it("#9: unified bottom-floor clearance aligns Dock, Sky, and docked SideThreadPanel on pb-5", () => {
		assert.equal(BOARD_DOCK_FLOOR, "pb-5");
		assert.ok(DOCKED_SIDE_THREAD_PADDING.includes("pb-5"));
		const panelHtml = renderToStaticMarkup(
			<SideThreadPanel>
				<div>Body</div>
			</SideThreadPanel>,
		);
		assert.ok(panelHtml.includes("pb-5"), "SideThreadPanel shares pb-5 bottom clearance");
	});

	it("#10: NavigationPendingProvider renders no top-edge progress bar while still arming room transition clock", async () => {
		setupDom();
		await act(async () => {
			root!.render(
				<PathnameContext.Provider value="/">
					<NavigationPendingProvider />
				</PathnameContext.Provider>,
			);
		});
		assert.equal(peekRoomTransitionClock().active, false);
		await act(async () => {
			notifyNavigationPending();
			await new Promise((r) => setTimeout(r, 180));
		});
		assert.equal(peekRoomTransitionClock().active, true, "headless room-transition clock is armed");
		assert.equal(document.querySelector('[data-testid="navigation-pending-bar"]'), null, "legacy top bar is completely removed");
	});
});
