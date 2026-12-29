"use client";

import { Suspense, lazy, useEffect, useMemo, useRef } from "react";
import { useAppearance } from "@/components/settings/appearance";
import { CLUSTER_LIGHTNESS, GraphCanvasRenderer } from "@/components/graph-canvas";
import { partitionSkyOrigins, pickRecentLessonNodeIds } from "@/src/core";
import { NODE_COLOR_TOKEN, tokenHex } from "./sky-helpers";
import { loadChainTableOverlay } from "./sky-header";
import { useSkyData } from "./use-sky-data";
import { useSkyRenderSettings } from "./use-sky-render-settings";

const LazyChainTableOverlay = lazy(() =>
	loadChainTableOverlay().then((m) => ({ default: m.ChainTableOverlay })),
);

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * Lightweight ambient starfield backdrop for Home (`/`):
 * mounts ONLY the drifting canvas renderer + `/api/graph/ambient` snapshot +
 * on-demand `ChainTableOverlay` when the learner opens Practice picks — zero
 * interactive search, dictation, inspector, merge, or notes-import hooks.
 */
export function AmbientSkyCanvas({
	chainSelectOpen = false,
	practiceSelection,
	onPracticeSelectionChange,
	onChainSelectClose,
}: {
	chainSelectOpen?: boolean;
	practiceSelection?: ReadonlySet<string>;
	onPracticeSelectionChange?: (nodes: { id: string; name: string; statement: string }[]) => void;
	onChainSelectClose?: () => void;
}) {
	const { resolvedMode, colors, appearance } = useAppearance();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const rendererRef = useRef<GraphCanvasRenderer | null>(null);

	const { snapshot, posRef } = useSkyData({
		isAmbient: true,
		chainsOpen: chainSelectOpen,
		rendererRef,
	});
	const { settings } = useSkyRenderSettings();

	const isEmpty = !snapshot || snapshot.nodes.length === 0;
	const { notesOnlyIds, recentLessonIds } = useMemo(() => {
		if (!snapshot) return { notesOnlyIds: EMPTY_SET, recentLessonIds: EMPTY_SET };
		const origins = partitionSkyOrigins(
			snapshot.nodes,
			snapshot.sessions,
			snapshot.fileSources,
			snapshot.nodeSessions,
		);
		return {
			notesOnlyIds: origins.notesOnlyIds,
			recentLessonIds: pickRecentLessonNodeIds(
				snapshot.nodes,
				snapshot.sessions,
				snapshot.fileSources,
				snapshot.nodeSessions,
				25,
			),
		};
	}, [snapshot]);

	useEffect(() => {
		if (isEmpty) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const renderer = new GraphCanvasRenderer(
			canvas,
			{
				onSelect: () => {},
				onStageClick: () => {},
				onContext: () => {},
				onCameraMove: () => {},
				onCommit: () => {},
			},
			null,
		);
		renderer.setAmbientDrift(true);
		rendererRef.current = renderer;
		return () => {
			rendererRef.current = null;
			renderer.destroy();
		};
	}, [isEmpty]);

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
				edge: tokenHex("--muted-foreground"),
				label: tokenHex("--chalk-soft"),
				hoverText: tokenHex("--foreground"),
				board: tokenHex("--board"),
				ink: tokenHex("--ink"),
				clusterLightness: CLUSTER_LIGHTNESS[resolvedMode],
			},
			recentIds: recentLessonIds,
			notesOnlyIds,
			fontFamily: getComputedStyle(document.body).fontFamily,
		});
	}, [snapshot, isEmpty, resolvedMode, colors, appearance.uiFont, appearance.fontFamily, recentLessonIds, notesOnlyIds, posRef]);

	useEffect(() => {
		rendererRef.current?.setSettings(settings);
	}, [settings, isEmpty]);

	useEffect(() => {
		rendererRef.current?.setRegionTuning(settings.regions);
	}, [settings.regions, isEmpty]);

	useEffect(() => {
		rendererRef.current?.setPhysicsTuning(settings.physics, { reheat: false });
	}, [settings.physics, isEmpty]);

	return (
		<div className="relative h-full w-full overflow-hidden" data-testid="ambient-sky-canvas">
			{!isEmpty && (
				<canvas
					ref={canvasRef}
					aria-hidden="true"
					className="block h-full w-full touch-none opacity-60"
				/>
			)}
			{chainSelectOpen && (
				<Suspense fallback={null}>
					<LazyChainTableOverlay
						open={chainSelectOpen}
						nodes={snapshot?.propositions ?? []}
						chains={snapshot?.chains ?? []}
						sessions={snapshot?.sessions ?? {}}
						fileSources={snapshot?.fileSources ?? {}}
						onClose={() => onChainSelectClose?.()}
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
	);
}
