"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { incrementalLayout, type GraphCostSummary, type GraphSnapshot } from "@/src/core";
import type { GraphCanvasRenderer } from "./graph-canvas-renderer.ts";
import { renameSessionsPatch, seedMissingNodePositions } from "./sky-helpers.ts";

export interface SkyPipelineRun {
	id: string;
	chatId: string;
	title: string;
	phase: string;
	startedAt: number;
}

/**
 * Owns Sky snapshot fetching, ledger/fallback layout positions, live SSE pipeline
 * status, graph pipeline cost refreshes, deletion revisions, and label-only live renames.
 */
export function useSkyData({
	isAmbient,
	chainsOpen,
	initialSnapshot,
	rendererRef,
}: {
	isAmbient: boolean;
	chainsOpen: boolean;
	initialSnapshot?: GraphSnapshot;
	rendererRef: RefObject<GraphCanvasRenderer | null>;
}) {
	const hasInitialSnapshotRef = useRef(initialSnapshot !== undefined);
	const [snapshot, setSnapshot] = useState<GraphSnapshot | null>(initialSnapshot ?? null);
	const snapshotRef = useRef<GraphSnapshot | null>(null);
	snapshotRef.current = snapshot;

	const [refreshTick, setRefreshTick] = useState(0);
	const triggerRefresh = useCallback(() => setRefreshTick((t) => t + 1), []);

	useEffect(() => {
		if (refreshTick === 0 && hasInitialSnapshotRef.current) return;
		let cancelled = false;
		const endpoint = isAmbient && !chainsOpen ? "/api/graph/ambient" : "/api/graph";
		fetch(endpoint)
			.then((res) => res.json() as Promise<GraphSnapshot>)
			.then((data) => {
				if (!cancelled) setSnapshot(data);
			})
			.catch((err) => console.error("[graph] fetch failed:", err));
		return () => {
			cancelled = true;
		};
	}, [refreshTick, isAmbient, chainsOpen]);

	const [pipelineRuns, setPipelineRuns] = useState<SkyPipelineRun[]>([]);
	const rowIdsRef = useRef<Set<string>>(new Set());
	const readPipelineStatus = useCallback(() => {
		fetch("/api/graph/status")
			.then((res) => res.json() as Promise<{ runs: SkyPipelineRun[] }>)
			.then(({ runs }) => {
				setPipelineRuns(runs);
				const ids = new Set(runs.map((r) => r.id));
				if ([...rowIdsRef.current].some((id) => !ids.has(id))) setRefreshTick((t) => t + 1);
				rowIdsRef.current = ids;
			})
			.catch(() => {});
	}, []);

	const [costs, setCosts] = useState<GraphCostSummary | null>(null);
	const refreshCosts = useCallback(() => {
		fetch("/api/graph/costs")
			.then((res) => res.json() as Promise<GraphCostSummary>)
			.then(setCosts)
			.catch(() => {});
	}, []);

	const statusDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useServerEvent("activity-changed", () => {
		if (isAmbient) return;
		if (statusDebounceRef.current) clearTimeout(statusDebounceRef.current);
		statusDebounceRef.current = setTimeout(() => {
			statusDebounceRef.current = undefined;
			readPipelineStatus();
		}, 250);
	});
	useServerEvent("graph-changed", () => {
		triggerRefresh();
	});
	useServerResync(() => {
		if (!isAmbient) readPipelineStatus();
	});
	useEffect(() => {
		if (isAmbient) return;
		readPipelineStatus();
		return () => {
			if (statusDebounceRef.current) clearTimeout(statusDebounceRef.current);
		};
	}, [readPipelineStatus, isAmbient]);

	useEffect(() => {
		if (isAmbient) return;
		refreshCosts();
	}, [refreshCosts, isAmbient]);

	const prevRunIds = useRef(new Set<string>());
	useEffect(() => {
		const gone = [...prevRunIds.current].some((id) => !pipelineRuns.some((r) => r.id === id));
		if (gone && prevRunIds.current.size > 0) refreshCosts();
		prevRunIds.current = new Set(pipelineRuns.map((r) => r.id));
	}, [pipelineRuns, refreshCosts]);

	useEffect(() => {
		const onRevision = () => {
			setRefreshTick((t) => t + 1);
			refreshCosts();
		};
		window.addEventListener("lh:graph-revision", onRevision);
		return () => window.removeEventListener("lh:graph-revision", onRevision);
	}, [refreshCosts]);

	const [, setLabelTick] = useState(0);
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id?: string; title?: string }>).detail ?? {};
			if (typeof id !== "string" || typeof title !== "string" || id === "" || title === "") return;
			const snap = snapshotRef.current;
			if (snap != null) renameSessionsPatch(snap, id, title);
			rendererRef.current?.setClusterLabels(new Map([[id, title]]));
			setLabelTick((t) => t + 1);
		};
		const onSourceRenamed = (event: Event) => {
			const { id, title } = (event as CustomEvent<{ id?: string; title?: string }>).detail ?? {};
			if (typeof id !== "string" || typeof title !== "string") return;
			rendererRef.current?.setClusterLabels(new Map([[id, title]]));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		window.addEventListener("lh:source-renamed", onSourceRenamed);
		return () => {
			window.removeEventListener("lh:chat-renamed", onRenamed);
			window.removeEventListener("lh:source-renamed", onSourceRenamed);
		};
	}, [rendererRef]);

	// Layout: ledger positions are authoritative; fallback runs incrementalLayout once.
	const posRef = useRef<Map<string, { x: number; y: number }> | null>(null);
	useEffect(() => {
		if (!snapshot || snapshot.nodes.length === 0) return;
		const ledger = snapshot.positions;
		if (ledger) {
			const positions = new Map<string, { x: number; y: number }>();
			for (const node of snapshot.nodes) {
				const p = ledger[node.id];
				if (p) positions.set(node.id, { x: p.x, y: p.y });
			}
			if (positions.size > 0) {
				posRef.current = seedMissingNodePositions(snapshot.nodes, positions);
				return () => {
					posRef.current = null;
				};
			}
		}
		posRef.current = incrementalLayout(snapshot.nodes, snapshot.edges, new Map());
		return () => {
			posRef.current = null;
		};
	}, [snapshot]);

	return {
		snapshot,
		snapshotRef,
		posRef,
		pipelineRuns,
		costs,
		readPipelineStatus,
		refreshCosts,
		triggerRefresh,
	};
}
