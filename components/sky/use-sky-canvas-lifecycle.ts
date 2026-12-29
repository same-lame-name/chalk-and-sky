"use client";

import { useDeferredValue, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { readClientPrefJson, writeClientPrefJson } from "@/components/platform/client-prefs";
import type { AppearanceSettings, GraphRenderSettings, GraphSnapshot, Position } from "@/src/core";
import { CLUSTER_LIGHTNESS, GraphCanvasRenderer } from "@/components/graph-canvas";
import { SPOTLIGHT_VIEWPORT_PADDING } from "@/components/sky/canvas-camera";
import { CAMERA_STORAGE_KEY, NODE_COLOR_TOKEN, tokenHex, type SkySelection } from "@/components/sky/sky-helpers";

/**
 * Owns `GraphCanvasRenderer` instantiation, camera persistence, theme/data/filter/physics
 * synchronization, and arrival-spotlight effects for `GraphView`.
 */
export function useSkyCanvasLifecycle({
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
	onClearSpotlight,
	onZoomPercentChange,
}: {
	mode: "ambient" | "interactive";
	isAmbient: boolean;
	isEmpty: boolean;
	canvasRef: RefObject<HTMLCanvasElement | null>;
	rendererRef: MutableRefObject<GraphCanvasRenderer | null>;
	snapshot: GraphSnapshot | null;
	snapshotRef: RefObject<GraphSnapshot | null>;
	posRef: RefObject<Map<string, Position> | null>;
	settings: GraphRenderSettings;
	pendingPhysicsReheat: MutableRefObject<boolean>;
	resolvedMode: "dark" | "light";
	colors: unknown;
	appearance: AppearanceSettings;
	recentLessonIds: ReadonlySet<string>;
	notesOnlyIds: ReadonlySet<string>;
	showLinks: boolean;
	selected: SkySelection | null;
	setSelected: Dispatch<SetStateAction<SkySelection | null>>;
	editingIdeaRef: RefObject<boolean>;
	setCtxNode: Dispatch<SetStateAction<{ id: string; name: string; x: number; y: number } | null>>;
	deferredQuery: string;
	sourceFilter: "all" | "lesson" | "notes";
	folderVisibleIds: ReadonlySet<string> | null;
	visibleIds: ReadonlySet<string>;
	initialHighlightChat?: string;
	initialHighlightSince?: string;
	setArrivalBanner: Dispatch<SetStateAction<{ count: number; isRecent: boolean } | null>>;
	onClearSpotlight?: () => void;
	onZoomPercentChange?: (pct: number) => void;
}) {
	const modeRef = useRef(mode);
	modeRef.current = mode;
	const onZoomPercentChangeRef = useRef(onZoomPercentChange);
	onZoomPercentChangeRef.current = onZoomPercentChange;
	const selectedRef = useRef(selected);
	selectedRef.current = selected;
	const onClearSpotlightRef = useRef(onClearSpotlight);
	onClearSpotlightRef.current = onClearSpotlight;
	const initialHighlightChatRef = useRef(initialHighlightChat);
	initialHighlightChatRef.current = initialHighlightChat;

	const appliedHighlightRef = useRef<string | null>(null);
	const [dataReadySeq, setDataReadySeq] = useState(0);

	useEffect(() => {
		if (isEmpty) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		let initialCamera: { k: number; x: number; y: number } | null = null;
		if (modeRef.current !== "ambient") {
			initialCamera = readClientPrefJson<{ k: number; x: number; y: number } | null>(
				CAMERA_STORAGE_KEY,
				(raw) => {
					if (!raw || typeof raw !== "object") return null;
					const parsed = raw as { k?: unknown; x?: unknown; y?: unknown };
					if (
						typeof parsed.k === "number" && Number.isFinite(parsed.k) && parsed.k > 0 &&
						typeof parsed.x === "number" && Number.isFinite(parsed.x) &&
						typeof parsed.y === "number" && Number.isFinite(parsed.y)
					) {
						return { k: parsed.k, x: parsed.x, y: parsed.y };
					}
					return null;
				},
				null,
			);
		}
		let cameraTimer: ReturnType<typeof setTimeout> | null = null;
		let lastCamera: { k: number; x: number; y: number } | null = null;
		const persistCamera = (t: { k: number; x: number; y: number }) => {
			lastCamera = t;
			if (cameraTimer) clearTimeout(cameraTimer);
			cameraTimer = setTimeout(() => {
				cameraTimer = null;
				writeClientPrefJson(CAMERA_STORAGE_KEY, t);
			}, 250);
		};
		const renderer = new GraphCanvasRenderer(
			canvas,
			{
				onSelect: (nodeId, pos) => {
					if (modeRef.current === "ambient") return;
					const snap = snapshotRef.current;
					const node = snap?.nodes.find((n) => n.id === nodeId);
					if (!snap || !node) return;
					setSelected({ node, sourceIds: snap.nodeSessions[node.id] ?? [], anchor: pos });
				},
				onStageClick: () => {
					if (editingIdeaRef.current) return;
					if (selectedRef.current !== null) {
						setSelected(null);
						return;
					}
					onClearSpotlightRef.current?.();
				},
				onContext: (nodeId, pos) => {
					if (modeRef.current === "ambient") return;
					if (nodeId === null) {
						setCtxNode(null);
						return;
					}
					const node = snapshotRef.current?.nodes.find((n) => n.id === nodeId);
					if (!node) return;
					setCtxNode({ id: node.id, name: node.name, x: pos.x, y: pos.y });
				},
				onCameraMove: (t) => {
					setCtxNode(null);
					if (modeRef.current !== "ambient") {
						persistCamera({ k: t.k, x: t.x, y: t.y });
						if (t.kFit && Number.isFinite(t.kFit) && t.kFit > 0) {
							onZoomPercentChangeRef.current?.(Math.max(5, Math.round((t.k / t.kFit) * 100)));
						}
					}
				},
				onCommit: (positions) => {
					if (modeRef.current === "ambient") return;
					void fetch("/api/graph/positions", {
						method: "PUT",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(positions),
					}).catch((err) => console.error("[graph] positions commit failed", err));
				},
			},
			initialCamera,
		);
		renderer.setAmbientDrift(modeRef.current === "ambient");
		if (modeRef.current !== "ambient" && initialHighlightChatRef.current) {
			renderer.setPendingInitialSpotlight(true);
		}
		rendererRef.current = renderer;
		return () => {
			rendererRef.current = null;
			if (cameraTimer && lastCamera && modeRef.current !== "ambient") {
				clearTimeout(cameraTimer);
				cameraTimer = null;
				writeClientPrefJson(CAMERA_STORAGE_KEY, lastCamera);
			}
			renderer.destroy();
		};
	}, [isEmpty, canvasRef, rendererRef, snapshotRef, editingIdeaRef, setSelected, setCtxNode]);

	useEffect(() => {
		if (isAmbient) {
			setSelected(null);
			setCtxNode(null);
		}
		rendererRef.current?.setAmbientDrift(isAmbient);
	}, [isAmbient, rendererRef, setSelected, setCtxNode]);

	useEffect(() => {
		const renderer = rendererRef.current;
		const positions = posRef.current;
		if (!renderer || !snapshot || snapshot.nodes.length === 0 || !positions) return;
		renderer.setData({
			nodes: snapshot.nodes.map((n) => ({
				id: n.id,
				x: positions.get(n.id)?.x ?? 0,
				y: positions.get(n.id)?.y ?? 0,
				label: n.name,
			})),
			edges: snapshot.edges.map((e) => ({ from: e.from, to: e.to })),
			logicalEdges: snapshot.logicalEdges.map((e) => ({ from: e.from, to: e.to })),
			impLinks: snapshot.impLinks,
			clusters: snapshot.clusters.map((c) => ({ id: c.id, label: c.label, members: c.members })),
			colors: {
				node: tokenHex(NODE_COLOR_TOKEN),
				edge: tokenHex(resolvedMode === "light" ? "--line-strong" : "--muted-foreground"),
				label: tokenHex("--chalk-soft"),
				hoverText: tokenHex("--foreground"),
				board: tokenHex("--board"),
				ink: tokenHex("--ink"),
				clusterLightness: CLUSTER_LIGHTNESS[resolvedMode],
				resolvedMode,
			},
			recentIds: recentLessonIds,
			notesOnlyIds,
			fontFamily: getComputedStyle(document.body).fontFamily,
		});
		setDataReadySeq((n) => n + 1);
	}, [snapshot, isEmpty, resolvedMode, colors, appearance.uiFont, appearance.fontFamily, recentLessonIds, notesOnlyIds, posRef, rendererRef]);

	// Strictly sequenced AFTER `renderer.setData()` (`N5`, `A-4`, `INV-09`):
	// activates persistent `spotlightIds` and asymmetric bottom-padded `fitNodes()` once nodes are mounted.
	useEffect(() => {
		if (isAmbient || !initialHighlightChat || !snapshot || !rendererRef.current || dataReadySeq === 0) return;
		const key = `${initialHighlightChat}|${initialHighlightSince ?? ""}`;
		if (appliedHighlightRef.current === key) return;
		const renderer = rendererRef.current;
		const matchingChat = snapshot.nodes.filter((n) =>
			n.provenance.some((p) => p.chatId === initialHighlightChat),
		);
		if (matchingChat.length === 0) {
			appliedHighlightRef.current = key;
			renderer.setPendingInitialSpotlight(false);
			renderer.resetView();
			return;
		}
		const recent = initialHighlightSince
			? matchingChat.filter((n) => n.createdAt >= initialHighlightSince)
			: [];
		const spotlight = recent.length > 0 ? recent : matchingChat;
		appliedHighlightRef.current = key;
		const idSet = new Set(spotlight.map((n) => n.id));
		renderer.setPendingInitialSpotlight(false);
		renderer.setSpotlightNodes(idSet);
		renderer.fitNodes(idSet, SPOTLIGHT_VIEWPORT_PADDING);
		setArrivalBanner({ count: idSet.size, isRecent: recent.length > 0 });
	}, [isAmbient, initialHighlightChat, initialHighlightSince, snapshot, dataReadySeq, rendererRef, setArrivalBanner]);

	useEffect(() => {
		rendererRef.current?.setShowLinks(showLinks);
	}, [showLinks, isEmpty, rendererRef]);

	useEffect(() => {
		if (isAmbient) return;
		rendererRef.current?.setFocusNode(selected?.node.id ?? null);
	}, [isAmbient, selected, isEmpty, rendererRef]);

	const deferredSettings = useDeferredValue(settings);
	useEffect(() => {
		rendererRef.current?.setSettings(deferredSettings);
	}, [deferredSettings, isEmpty, rendererRef]);

	useEffect(() => {
		const activeFilter = deferredQuery.trim() !== "" || (!isAmbient && (sourceFilter !== "all" || folderVisibleIds !== null));
		rendererRef.current?.setVisible(activeFilter ? visibleIds : null);
		setSelected((sel) => (sel && visibleIds.has(sel.node.id) ? sel : null));
	}, [visibleIds, deferredQuery, sourceFilter, isAmbient, folderVisibleIds, isEmpty, rendererRef, setSelected]);

	useEffect(() => {
		rendererRef.current?.setRegionTuning(settings.regions);
	}, [settings.regions, isEmpty, rendererRef]);

	useEffect(() => {
		const reheat = pendingPhysicsReheat.current;
		pendingPhysicsReheat.current = false;
		rendererRef.current?.setPhysicsTuning(settings.physics, { reheat });
	}, [settings.physics, isEmpty, pendingPhysicsReheat, rendererRef]);
}
