"use client";

import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { joinDictation, useDictation } from "@/components/dictation";
import { PluginGraphActions } from "@/components/plugin-chrome";
import { BOARD_TITLE } from "@/components/board/board-header";
import { useSidebarLayout } from "@/components/sidebar";
import { SideWorkPill } from "@/components/session-controls-popover";
import { TitleUnderline } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { useFileDropTarget } from "@/components/file-drop-context";
import { GraphFolderFilterControl, useGraphFolderSelection } from "@/components/sky/graph-folder-filter";
import { useSourceDirectory } from "@/components/source-directory";
import { useAppearance } from "@/components/settings/appearance";
import { useActivity } from "@/components/activity-dock";
import { MenuShell } from "@/components/menu-shell.tsx";
import { useInteractionLayer, useInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { DeleteNodeDialog } from "@/components/delete-node-dialog.tsx";
import { prefersReducedMotion } from "@/components/motion";
import { useSkyNotesImport } from "@/components/sky/use-sky-notes-import";
import {
	graphFolderIds,
	graphFolderVisibleIds,
	partitionSkyOrigins,
	pickRecentLessonNodeIds,
	skyNodeConnections,
	sourceFileLabel,
	type EnquiryResponse,
	type GraphSnapshot,
	type SkyNodeEvidenceSummary,
} from "@/src/core";

import { GraphCanvasRenderer, isImpNodeId } from "./graph-canvas.ts";
import {
	displayCostTotals,
	findLikelyDuplicateStar,
	isNodeVisible,
	observeNodeCardPosition,
	renameSessionsPatch,
	seedMissingNodePositions,
	type SkySelection,
} from "./sky/sky-helpers.ts";
import { GraphCostControl } from "./sky/sky-cost-control.tsx";
import { GraphChromeRow, SkyEmptyState, SkySpatialControls, SkyUtilityChrome, loadChainTableOverlay } from "./sky/sky-header.tsx";
import { SkyCommandBar, type SkySearchMatch } from "./sky/sky-command-bar.tsx";
import { useSkyRenderSettings } from "./sky/use-sky-render-settings.ts";
import { useSkyData } from "./sky/use-sky-data.ts";
import { useSkyCanvasLifecycle } from "./sky/use-sky-canvas-lifecycle.ts";

export {
	isNodeVisible,
	renameSessionsPatch,
	seedMissingNodePositions,
	displayCostTotals,
	GraphCostControl,
	SkyUtilityChrome,
	GraphChromeRow,
	observeNodeCardPosition,
	SkyEmptyState,
};

const LazyChainTableOverlay = lazy(() =>
	loadChainTableOverlay().then((m) => ({ default: m.ChainTableOverlay })),
);
const LazySkyIdeaPanel = lazy(() =>
	import("@/components/sky/sky-idea-panel").then((m) => ({ default: m.SkyIdeaPanel })),
);
const LazySkyMergeDialog = lazy(() =>
	import("@/components/sky/sky-merge-dialog").then((m) => ({ default: m.SkyMergeDialog })),
);

export function GraphView({
	mode = "interactive",
	initialSnapshot,
	initialHighlightChat,
	initialHighlightSince,
	initialFocusNodeId,
	chainSelectOpen = false,
	practiceSelection,
	onPracticeSelectionChange,
	onChainSelectClose,
}: {
	mode?: "ambient" | "interactive";
	initialSnapshot?: GraphSnapshot;
	initialHighlightChat?: string;
	initialHighlightSince?: string;
	initialFocusNodeId?: string;
	chainSelectOpen?: boolean;
	practiceSelection?: ReadonlySet<string>;
	onPracticeSelectionChange?: (nodes: { id: string; name: string; statement: string }[]) => void;
	onChainSelectClose?: () => void;
}) {
	const isAmbient = mode === "ambient";
	const { mode: sidebarMode, mounted: sidebarMounted } = useSidebarLayout();
	const interactions = useInteractionLayers();
	const { resolvedMode, colors, appearance } = useAppearance();
	const refreshActivity = useActivity().refresh;

	const containerRef = useRef<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const rendererRef = useRef<GraphCanvasRenderer | null>(null);

	const [chainsOpen, setChainsOpen] = useState(false);
	const [selected, setSelected] = useState<SkySelection | null>(null);
	const [mergeRequest, setMergeRequest] = useState<{
		node: { id: string; name: string; statement: string; aliases?: readonly string[] };
		initialTargetId?: string;
	} | null>(null);
	const [editingIdea, setEditingIdea] = useState(false);
	const editingIdeaRef = useRef(false);
	editingIdeaRef.current = editingIdea;
	const [showLinks, setShowLinks] = useState(true);
	const [arrivalBanner, setArrivalBanner] = useState<{ count: number; isRecent: boolean } | null>(null);

	const {
		snapshot,
		snapshotRef,
		posRef,
		pipelineRuns,
		readPipelineStatus,
		refreshCosts,
		triggerRefresh,
	} = useSkyData({ isAmbient, chainsOpen, initialSnapshot, rendererRef });

	const { settings, changeSettings, pendingPhysicsReheat } = useSkyRenderSettings();

	const [query, setQuery] = useState("");
	const queryRef = useRef("");
	const [sourceFilter, setSourceFilter] = useState<"all" | "lesson" | "notes">("all");
	const [searchMenuOpen, setSearchMenuOpen] = useState(false);
	const handleQueryChange = useCallback((next: string) => {
		queryRef.current = next;
		setQuery(next);
		setSearchMenuOpen(next.trim().length > 0);
	}, []);

	const { lessonIds, notesOnlyIds, recentLessonIds } = useMemo(() => {
		if (!snapshot) {
			return {
				lessonIds: new Set<string>(),
				notesOnlyIds: new Set<string>(),
				recentLessonIds: new Set<string>(),
			};
		}
		const origins = partitionSkyOrigins(snapshot.nodes, snapshot.sessions, snapshot.fileSources, snapshot.nodeSessions);
		const recent = pickRecentLessonNodeIds(snapshot.nodes, snapshot.sessions, snapshot.fileSources, snapshot.nodeSessions, 25);
		return { lessonIds: origins.lessonIds, notesOnlyIds: origins.notesOnlyIds, recentLessonIds: recent };
	}, [snapshot]);

	const searchInputRef = useRef<HTMLDivElement>(null);
	const dictation = useDictation({
		append: (t) => {
			const v = joinDictation(queryRef.current, t);
			queryRef.current = v;
			setQuery(v);
			setSearchMenuOpen(v.trim().length > 0);
		},
	});
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) dictationWasActiveRef.current = true;
		else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(searchInputRef.current, interactions)) searchInputRef.current?.focus();
		}
	}, [dictation.active, interactions]);

	const { directory: sourceDirectoryState } = useSourceDirectory(!isAmbient);
	const organization = sourceDirectoryState?.organization;
	const { selected: folderSelection, setSelected: setFolderSelection } = useGraphFolderSelection(organization);
	const listedFolders = useMemo(() => {
		if (!organization || !snapshot) return new Set<string>();
		const sources = new Set<string>();
		for (const node of snapshot.propositions) for (const id of snapshot.nodeSessions[node.id] ?? []) sources.add(id);
		return graphFolderIds(organization, sources);
	}, [organization, snapshot]);
	const folderVisibleIds = useMemo(
		() =>
			!organization || !snapshot || isAmbient
				? null
				: graphFolderVisibleIds({
						organization,
						selected: folderSelection,
						listed: listedFolders,
						propositionIds: snapshot.propositions.map((node) => node.id),
						nodeSources: snapshot.nodeSessions,
						impLinks: snapshot.impLinks,
					}),
		[organization, snapshot, isAmbient, folderSelection, listedFolders],
	);

	const deferredQuery = useDeferredValue(query);
	const trimmedQuery = query.trim();
	const trimmedDeferredQuery = deferredQuery.trim();
	const currentQueryKey = useMemo(
		() => (trimmedDeferredQuery.length >= 2 ? `${trimmedDeferredQuery}\0${sourceFilter}` : ""),
		[trimmedDeferredQuery, sourceFilter],
	);
	const [skySearchResult, setSkySearchResult] = useState<{
		key: string;
		sourceFilter: "all" | "lesson" | "notes";
		hits: ReadonlyArray<{ id: string; matchKind: "lexical" | "semantic" | "hybrid" }>;
		semanticUsed: boolean;
		degraded: boolean;
	} | null>(null);
	const [skySearchRetryNonce, setSkySearchRetryNonce] = useState(0);
	const skySearchRetryRef = useRef(false);
	const skySearchSeqRef = useRef(0);

	const activeSkySearch =
		currentQueryKey !== "" && skySearchResult?.key === currentQueryKey ? skySearchResult : null;
	const skySearchPending =
		!isAmbient &&
		trimmedQuery.length >= 2 &&
		(trimmedQuery !== trimmedDeferredQuery || activeSkySearch === null);
	// Stale-while-revalidate: retain prior settled hits for the same sourceFilter while a
	// >= 2-char refinement is in flight so results don't flash empty between keystrokes.
	const staleSkySearch =
		!activeSkySearch &&
		skySearchPending &&
		trimmedDeferredQuery.length >= 2 &&
		skySearchResult !== null &&
		skySearchResult.sourceFilter === sourceFilter
			? skySearchResult
			: null;
	const displayedSkySearch = activeSkySearch ?? staleSkySearch;
	const skySearchSemanticUsed = Boolean(activeSkySearch?.semanticUsed);
	const skySearchDegraded = Boolean(activeSkySearch?.degraded);

	const retrySkySemanticSearch = useCallback(() => {
		skySearchRetryRef.current = true;
		setSkySearchResult(null);
		setSkySearchRetryNonce((n) => n + 1);
	}, []);

	// Self-heal once automatically when connectivity returns while Sky search is degraded.
	useEffect(() => {
		if (isAmbient || !skySearchDegraded || trimmedDeferredQuery.length < 2) return;
		const onOnline = () => retrySkySemanticSearch();
		window.addEventListener("online", onOnline);
		return () => window.removeEventListener("online", onOnline);
	}, [isAmbient, skySearchDegraded, trimmedDeferredQuery, retrySkySemanticSearch]);

	// Debounced (200ms) ranked/semantic Sky overlay via GET /api/enquiry?targets=sky (min 2 chars)
	useEffect(() => {
		const trimmed = trimmedDeferredQuery;
		if (isAmbient || trimmed.length < 2) {
			skySearchSeqRef.current++;
			skySearchRetryRef.current = false;
			setSkySearchResult(null);
			return;
		}
		setSkySearchResult((prev) => (prev && prev.sourceFilter === sourceFilter ? prev : null));
		const seq = ++skySearchSeqRef.current;
		const requestKey = `${trimmed}\0${sourceFilter}`;
		const controller = new AbortController();
		const isExplicitRetry = skySearchRetryRef.current;
		skySearchRetryRef.current = false;
		const timer = setTimeout(() => {
			const params = new URLSearchParams({
				q: trimmed,
				targets: "sky",
				limit: "30",
			});
			if (sourceFilter !== "all") params.set("origin", sourceFilter);
			if (isExplicitRetry) params.set("retrySemantic", "1");
			fetch(`/api/enquiry?${params.toString()}`, { signal: controller.signal })
				.then((res) => (res.ok ? (res.json() as Promise<EnquiryResponse>) : null))
				.then((data) => {
					if (seq !== skySearchSeqRef.current) return;
					if (!data) {
						setSkySearchResult({
							key: requestKey,
							sourceFilter,
							hits: [],
							semanticUsed: false,
							degraded: false,
						});
						return;
					}
					setSkySearchResult({
						key: requestKey,
						sourceFilter,
						hits: data.hits.map((h) => ({ id: h.entityId, matchKind: h.matchKind })),
						semanticUsed: Boolean(data.semanticUsed),
						degraded: Boolean(data.degraded),
					});
				})
				.catch(() => {
					if (!controller.signal.aborted && seq === skySearchSeqRef.current) {
						setSkySearchResult({
							key: requestKey,
							sourceFilter,
							hits: [],
							semanticUsed: false,
							degraded: false,
						});
					}
				});
		}, isExplicitRetry ? 0 : 200);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [trimmedDeferredQuery, isAmbient, sourceFilter, skySearchRetryNonce]);

	const { visibleIds, searchMatches } = useMemo(() => {
		const set = new Set<string>();
		const byId = new Map<string, SkySearchMatch>();
		const trimmed = trimmedDeferredQuery;
		const rankedHits = displayedSkySearch?.hits ?? null;
		const rankedById = rankedHits ? new Map(rankedHits.map((h) => [h.id, h.matchKind])) : null;
		const usingStaleHits = activeSkySearch === null && staleSkySearch !== null;
		if (snapshot) {
			for (const node of snapshot.nodes) {
				const isImp = isImpNodeId(node.id);
				if (folderVisibleIds !== null && !folderVisibleIds.has(node.id)) continue;
				const localHit = !isImp && isNodeVisible(node, deferredQuery);
				const rankedKind = !isImp && trimmed ? rankedById?.get(node.id) : undefined;
				const enquiryHit = usingStaleHits
					? rankedKind === "semantic" || rankedKind === "hybrid"
					: Boolean(rankedKind);
				if (!isImp && !localHit && !enquiryHit) continue;
				const isNotes = !isImp && notesOnlyIds.has(node.id);
				if (!isAmbient && !isImp) {
					if (sourceFilter === "lesson" && isNotes) continue;
					if (sourceFilter === "notes" && !isNotes) continue;
				}
				set.add(node.id);
				if (trimmed && !isImp) {
					const sources = snapshot.nodeSessions[node.id] ?? [];
					let sourceLabel: string | null = null;
					for (const srcId of sources) {
						if (snapshot.sessions[srcId]) { sourceLabel = snapshot.sessions[srcId]!; break; }
						if (snapshot.fileSources[srcId]) sourceLabel = sourceFileLabel(snapshot.fileSources[srcId]!);
					}
					byId.set(node.id, {
						id: node.id,
						name: node.name,
						statement: node.statement,
						origin: isNotes ? "notes" : "lesson",
						sourceLabel,
						matchKind: usingStaleHits
							? localHit
								? rankedKind === "hybrid"
									? "hybrid"
									: "lexical"
								: rankedKind
							: rankedKind ?? (localHit ? "lexical" : undefined),
					});
				}
			}
		}
		const list: SkySearchMatch[] = [];
		if (rankedHits && rankedHits.length > 0) {
			for (const hit of rankedHits) {
				const match = byId.get(hit.id);
				if (match) {
					list.push(match);
					byId.delete(hit.id);
				}
			}
		}
		for (const match of byId.values()) list.push(match);
		return { visibleIds: set, searchMatches: list };
	}, [snapshot, deferredQuery, trimmedDeferredQuery, activeSkySearch, staleSkySearch, displayedSkySearch, sourceFilter, notesOnlyIds, isAmbient, folderVisibleIds]);

	useEffect(() => {
		if (chainsOpen) return;
		const onFind = () => {
			if (isInteractionScopeEligible(searchInputRef.current, interactions)) searchInputRef.current?.focus();
		};
		window.addEventListener("lh:kbd-find", onFind);
		return () => window.removeEventListener("lh:kbd-find", onFind);
	}, [chainsOpen, interactions]);

	useEffect(() => {
		if (chainSelectOpen) setChainsOpen(true);
	}, [chainSelectOpen]);

	const currentPropIds = useMemo(() => (snapshot?.propositions ?? []).map((n) => n.id), [snapshot]);
	const skyImport = useSkyNotesImport({
		currentNodeIds: currentPropIds,
		pipelineRuns,
		onStart: () => {
			refreshActivity();
			setTimeout(() => refreshActivity(), 600);
			setTimeout(() => readPipelineStatus(), 250);
		},
		onBatchSettled: () => {
			readPipelineStatus();
			triggerRefresh();
			refreshCosts();
		},
		onDeltaHighlight: (addedIds) => {
			rendererRef.current?.setArrivalNodes(new Set(addedIds), { reducedMotion: prefersReducedMotion() });
		},
	});

	useFileDropTarget(
		mode === "ambient"
			? { active: false, priority: 0, label: "" }
			: chainsOpen
				? { active: true, priority: 450, policy: "none", label: VOICE.knowledge.indexCloseLedgerHint, rejectReason: VOICE.knowledge.indexCloseLedgerHint }
				: {
						active: true,
						priority: 100,
						policy: "sky",
						label: "Drop notes or folders into your Sky",
						onAcceptFiles: (accepted) => skyImport.stageFiles(accepted),
						onPasteFiles: (files) => skyImport.stageFiles(files),
					},
	);

	const [ctxNode, setCtxNode] = useState<{ id: string; name: string; x: number; y: number } | null>(null);
	const ctxAnchorRef = useRef<HTMLDivElement | null>(null);
	const [deletingNode, setDeletingNode] = useState<{ id: string; name: string } | null>(null);
	useEffect(() => {
		if (ctxNode === null) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="node-context-menu"]'))) return;
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (ctxAnchorRef.current?.contains(target)) return;
			setCtxNode(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [ctxNode, interactions]);

	const isLoading = snapshot === null;
	const isEmpty = snapshot === null || snapshot.nodes.length === 0;
	const isTrulyEmpty = snapshot !== null && snapshot.nodes.length === 0;

	const [zoomPercent, setZoomPercent] = useState(100);

	const clearSpotlight = useCallback(() => {
		setArrivalBanner(null);
		rendererRef.current?.setPendingInitialSpotlight(false);
		rendererRef.current?.setSpotlightNodes(null);
		rendererRef.current?.setArrivalNodes(new Set());
	}, []);

	const reframeSpotlight = useCallback(() => {
		rendererRef.current?.reframeSpotlight();
	}, []);

	useSkyCanvasLifecycle({
		mode,
		isAmbient,
		isEmpty,
		canvasRef,
		rendererRef,
		snapshot,
		snapshotRef,
		posRef,
		settings,
		pendingPhysicsReheat,
		resolvedMode,
		colors,
		appearance,
		recentLessonIds,
		notesOnlyIds,
		showLinks,
		selected,
		setSelected,
		editingIdeaRef,
		setCtxNode,
		deferredQuery,
		sourceFilter,
		folderVisibleIds,
		visibleIds,
		initialHighlightChat,
		initialHighlightSince,
		setArrivalBanner,
		onClearSpotlight: clearSpotlight,
		onZoomPercentChange: setZoomPercent,
	});

	// Keyboard zoom shortcuts (`0` = fit, `+`/`=` = zoom in, `-`/`_` = zoom out) for interactive Sky (`#14`, `SK2`).
	useEffect(() => {
		if (isAmbient || isEmpty || chainsOpen || deletingNode || mergeRequest || editingIdea) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			const target = e.target;
			if (
				target instanceof HTMLElement &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			if (!isInteractionScopeEligible(stageRef.current, interactions)) return;
			if (e.key === "0") {
				e.preventDefault();
				rendererRef.current?.resetView();
			} else if (e.key === "+" || e.key === "=") {
				e.preventDefault();
				rendererRef.current?.zoomBy(1.25);
			} else if (e.key === "-" || e.key === "_") {
				e.preventDefault();
				rendererRef.current?.zoomBy(1 / 1.25);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isAmbient, isEmpty, chainsOpen, deletingNode, mergeRequest, editingIdea, interactions]);

	useInteractionLayer({
		kind: "view",
		enabled: Boolean(!isAmbient && !isEmpty && selected && sidebarMode === "inline" && !editingIdea && !chainsOpen && !deletingNode && !mergeRequest),
		rootRef: stageRef,
		onClose: () => { setSelected(null); return "closed"; },
	});

	// Leaf-first Escape for persistent room spotlight (`INV-09`): runs only once SkyIdeaPanel is closed.
	useInteractionLayer({
		kind: "view",
		enabled: Boolean(!isAmbient && !isEmpty && arrivalBanner !== null && !selected && !editingIdea && !chainsOpen && !deletingNode && !mergeRequest),
		rootRef: stageRef,
		onClose: () => { clearSpotlight(); return "closed"; },
	});

	const selectedConnections = useMemo(
		() =>
			selected && snapshot
				? skyNodeConnections(selected.node.id, snapshot.propositions, snapshot.chains)
				: { buildsOn: [], leadsTo: [], chainIds: [] },
		[selected, snapshot],
	);

	// Local vector-nearest similar stars & two-plane mastery evidence for the selected star (1 single fast GET).
	const selectedNodeId = selected?.node.id ?? null;
	const [semanticSimilar, setSemanticSimilar] = useState<Array<{ id: string; name: string; score: number }>>([]);
	const [selectedEvidence, setSelectedEvidence] = useState<SkyNodeEvidenceSummary | null>(null);
	useEffect(() => {
		if (isAmbient || !selectedNodeId) {
			setSemanticSimilar([]);
			setSelectedEvidence(null);
			return;
		}
		const controller = new AbortController();
		setSemanticSimilar([]);
		setSelectedEvidence(null);
		fetch(`/api/graph/nodes/${encodeURIComponent(selectedNodeId)}?similar=1&evidence=1`, {
			signal: controller.signal,
		})
			.then((res) =>
				res.ok
					? (res.json() as Promise<{
							similar?: Array<{ id: string; name: string; score: number }>;
							evidence?: SkyNodeEvidenceSummary | null;
						}>)
					: null,
			)
			.then((data) => {
				if (controller.signal.aborted || !data) return;
				if (Array.isArray(data.similar)) {
					setSemanticSimilar(
						data.similar.filter(
							(item): item is { id: string; name: string; score: number } =>
								Boolean(
									item &&
										typeof item.id === "string" &&
										typeof item.name === "string" &&
										typeof item.score === "number",
								),
						),
					);
				}
				setSelectedEvidence(data.evidence ?? null);
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setSemanticSimilar([]);
					setSelectedEvidence(null);
				}
			});
		return () => controller.abort();
	}, [isAmbient, selectedNodeId, snapshot]);

	const selectedPossibleDuplicate = useMemo(() => {
		if (!selected || !snapshot) return null;
		const lexical = findLikelyDuplicateStar(selected.node, snapshot.propositions);
		if (lexical) return lexical;
		const topSemantic = semanticSimilar.find(
			(item) => item.id !== selected.node.id && snapshot.propositions.some((p) => p.id === item.id),
		);
		return topSemantic ? { id: topSemantic.id, name: topSemantic.name } : null;
	}, [selected, snapshot, semanticSimilar]);

	const pickSearchMatch = useCallback(
		(id: string): boolean => {
			const snap = snapshotRef.current;
			const resolvedId = snap?.nodeAliases?.[id] ?? id;
			const node = snap?.nodes.find((n) => n.id === resolvedId);
			if (!snap || !node) return false;
			setSearchMenuOpen(false);
			searchInputRef.current?.blur();
			setSelected({ node, sourceIds: snap.nodeSessions[node.id] ?? [], anchor: { x: 0, y: 0 } });
			rendererRef.current?.focusNode(node.id);
			return true;
		},
		[snapshotRef],
	);

	const focusedInitialRef = useRef<{ id: string; settled: boolean } | null>(null);
	useEffect(() => {
		if (!initialFocusNodeId) {
			focusedInitialRef.current = null;
			return;
		}
		if (isAmbient || !snapshot || !rendererRef.current) return;
		if (focusedInitialRef.current?.id === initialFocusNodeId && focusedInitialRef.current.settled) return;
		const targetId = snapshot.nodeAliases?.[initialFocusNodeId] ?? initialFocusNodeId;
		if (!snapshot.nodes.some((n) => n.id === targetId)) return;
		if (pickSearchMatch(targetId)) {
			focusedInitialRef.current = { id: initialFocusNodeId, settled: true };
		}
	}, [isAmbient, initialFocusNodeId, snapshot, pickSearchMatch]);

	// Allow repeat in-place re-focusing of any star (even if previously focused) while already on /knowledge.
	useEffect(() => {
		if (isAmbient) return;
		const onSkyFocusNode = (event: Event) => {
			const nodeId = (event as CustomEvent<{ nodeId?: unknown }>).detail?.nodeId;
			if (typeof nodeId === "string" && nodeId.trim()) {
				pickSearchMatch(nodeId.trim());
			}
		};
		window.addEventListener("lh:sky-focus-node", onSkyFocusNode);
		return () => window.removeEventListener("lh:sky-focus-node", onSkyFocusNode);
	}, [isAmbient, pickSearchMatch]);

	return (
		<div className="relative flex h-full w-full overflow-hidden">
			<div ref={stageRef} className="relative h-full min-w-0 flex-1">
				{isTrulyEmpty ? (
					!isAmbient ? <SkyEmptyState onOpenImport={skyImport.openStaging} /> : null
				) : !isLoading ? (
					<div ref={containerRef} className="relative h-full w-full">
						<canvas
							ref={canvasRef}
							onDoubleClick={() => {
								if (!isAmbient && !selected) rendererRef.current?.resetView();
							}}
							className={isAmbient ? "block h-full w-full touch-none opacity-60" : "block h-full w-full touch-none"}
						/>
						{ctxNode !== null && (
							<div ref={ctxAnchorRef} style={{ position: "absolute", left: ctxNode.x, top: ctxNode.y, width: 0, height: 0 }} />
						)}
					</div>
				) : null}

				{ctxNode !== null && (
					<MenuShell
						anchorRef={ctxAnchorRef}
						onClose={() => { setCtxNode(null); return "closed"; }}
						testid="node-context-menu"
						preferredSide="down"
						menuClass="flex w-fit flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs text-[var(--chalk)] shadow-xl"
					>
						<button
							type="button"
							data-testid="ctx-node-delete"
							onClick={() => {
								setDeletingNode({ id: ctxNode.id, name: ctxNode.name });
								setCtxNode(null);
							}}
							className="flex cursor-pointer items-center rounded-lg px-2.5 py-1.5 text-left text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--miss)_10%,transparent)] hover:text-[var(--miss)]"
						>
							{VOICE.knowledge.removeFromSky}
						</button>
					</MenuShell>
				)}

				<DeleteNodeDialog
					nodes={deletingNode ? [deletingNode] : null}
					onClose={() => setDeletingNode(null)}
					onDeleted={(nodeIds, graphRevision) => {
						setDeletingNode(null);
						if (selected && nodeIds.includes(selected.node.id)) setSelected(null);
						window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { graphRevision } }));
					}}
				/>

				{!isAmbient && (
					<div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5] bg-[radial-gradient(ellipse_38%_28%_at_12%_10%,color-mix(in_oklab,var(--board)_82%,transparent)_18%,transparent_72%)]" />
				)}
				{!isAmbient && (
					<PluginGraphActions folderFilterVisible={Boolean(!isEmpty && organization && organization.folders.length > 0)} />
				)}
				{!isAmbient && (
					<div className="lh-no-drag lh-wco-floating pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 pl-[var(--lh-nav-clearance)] pr-4 pt-4 md:pt-5">
						<div className="relative inline-block shrink-0 pb-3.5">
							<h1 className={BOARD_TITLE}>{VOICE.knowledge.title}</h1>
							<TitleUnderline className="absolute inset-x-0 bottom-0 h-2.5" />
						</div>
						<div className="pointer-events-auto ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
							<SideWorkPill align="right" excludeProcesses={["extraction"]} />
							{!isEmpty && organization && organization.folders.length > 0 && (
								<GraphFolderFilterControl
									organization={organization}
									listed={listedFolders}
									selected={folderSelection}
									onChange={setFolderSelection}
								/>
							)}
							<SkyUtilityChrome
								isEmpty={isEmpty}
								settings={settings}
								changeSettings={changeSettings}
								showLinks={showLinks}
								onToggleLinks={setShowLinks}
								onResetView={() => rendererRef.current?.resetView()}
								onOpenChains={() => setChainsOpen(true)}
							/>
						</div>
					</div>
				)}

				{!isAmbient && !isEmpty && !chainsOpen && (
					<SkySpatialControls
						zoomPercent={zoomPercent}
						lifted={arrivalBanner !== null}
						onZoomOut={() => rendererRef.current?.zoomBy(1 / 1.25)}
						onZoomFit={() => rendererRef.current?.resetView()}
						onZoomIn={() => rendererRef.current?.zoomBy(1.25)}
					/>
				)}

				{!isAmbient && !chainsOpen && (!isTrulyEmpty || skyImport.stagingOpen || skyImport.hasRunningWork || skyImport.delta !== null) && (
					<SkyCommandBar
						isEmpty={isEmpty}
						isTrulyEmpty={isTrulyEmpty}
						hasSnapshot={snapshot !== null}
						query={query}
						onQueryChange={handleQueryChange}
						sourceFilter={sourceFilter}
						onSourceFilterChange={setSourceFilter}
						hasFolderFilter={folderVisibleIds !== null}
						visibleCount={visibleIds.size}
						searchMenuOpen={searchMenuOpen}
						onSearchMenuOpenChange={setSearchMenuOpen}
						searchMatches={searchMatches}
						searchLoading={skySearchPending}
						searchSemanticUsed={skySearchSemanticUsed}
						searchDegraded={skySearchDegraded}
						onRetrySemanticSearch={retrySkySemanticSearch}
						onPickSearchMatch={pickSearchMatch}
						searchInputRef={searchInputRef}
						dictation={dictation}
						lessonCount={lessonIds.size}
						notesOnlyCount={notesOnlyIds.size}
						arrivalBanner={arrivalBanner}
						onReframeArrivalBanner={reframeSpotlight}
						onDismissArrivalBanner={clearSpotlight}
						skyImport={skyImport}
						onShowAddedInSky={(ids) => {
							const idSet = new Set(ids);
							setSourceFilter("all");
							handleQueryChange("");
							rendererRef.current?.fitNodes(idSet);
							rendererRef.current?.setArrivalNodes(idSet, { reducedMotion: prefersReducedMotion() });
						}}
					/>
				)}

				{chainsOpen && (
					<Suspense fallback={null}>
						<LazyChainTableOverlay
							open={chainsOpen}
							nodes={snapshot?.propositions ?? []}
							chains={snapshot?.chains ?? []}
							sessions={snapshot?.sessions ?? {}}
							fileSources={snapshot?.fileSources ?? {}}
							onClose={() => {
								setChainsOpen(false);
								onChainSelectClose?.();
							}}
							selectMode={chainSelectOpen}
							controlledSelection={practiceSelection}
							onSelectionChange={(ids) => {
								const props = snapshot?.propositions ?? [];
								const picked: { id: string; name: string; statement: string }[] = [];
								for (const id of ids) {
									const n = props.find((node) => node.id === id);
									if (n) picked.push({ id: n.id, name: n.name, statement: n.statement });
								}
								onPracticeSelectionChange?.(picked);
							}}
						/>
					</Suspense>
				)}
			</div>

			{!isAmbient && !isEmpty && (
				<Suspense fallback={null}>
					<LazySkyIdeaPanel
						selected={selected ? { node: selected.node, sourceIds: selected.sourceIds } : null}
						connections={selectedConnections}
						evidence={selectedEvidence}
						sessions={snapshot?.sessions ?? {}}
						fileSources={snapshot?.fileSources ?? {}}
						mode={sidebarMode}
						mounted={sidebarMounted}
						onClose={() => setSelected(null)}
						onFocusIdea={pickSearchMatch}
						possibleDuplicate={selectedPossibleDuplicate}
						onRequestMerge={(node, initialTargetId) =>
							setMergeRequest({
								node: {
									...node,
									aliases: selected?.node.id === node.id ? selected.node.aliases : undefined,
								},
								initialTargetId,
							})
						}
						onRequestDelete={(node) => setDeletingNode(node)}
						onUpdated={(updatedNode, graphRevision) => {
							setSelected((cur) => (cur && cur.node.id === updatedNode.id ? { ...cur, node: updatedNode } : cur));
							window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { graphRevision } }));
						}}
						onEditingChange={setEditingIdea}
					/>
				</Suspense>
			)}

			{!isAmbient && mergeRequest && (
				<Suspense fallback={null}>
					<LazySkyMergeDialog
						open
						sourceNode={mergeRequest.node}
						candidates={snapshot?.propositions ?? []}
						initialTargetId={mergeRequest.initialTargetId ?? null}
						semanticSimilar={selectedNodeId === mergeRequest.node.id ? semanticSimilar : undefined}
						onClose={() => setMergeRequest(null)}
						onMerged={(targetId, graphRevision) => {
							setMergeRequest(null);
							setSelected(null);
							triggerRefresh();
							window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { graphRevision } }));
							pickSearchMatch(targetId);
						}}
					/>
				</Suspense>
			)}
		</div>
	);
}
