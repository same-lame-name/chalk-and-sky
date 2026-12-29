"use client";

import { useEffect, useRef, useState } from "react";
import { SettingsSlider as SettingSlider, SETTINGS_CONTROL_WIDTH_SM, ThinSelect, Toggle } from "@/components/settings/controls";
import {
	ARROW_LENGTH_LADDER,
	CHARGE_RANGE,
	CLUSTER_LABEL_SIZE_LADDER,
	CLUSTER_PULL_RANGE,
	DEPTH_BASE_RADIUS_RANGE,
	DEPTH_SPACING_RANGE,
	DEPTH_STRENGTH_RANGE,
	DEFAULT_RENDER_SETTINGS,
	EDGE_WIDTH_LADDER,
	GRAVITY_RANGE,
	LABEL_SIZE_LADDER,
	LABEL_ZOOM_LADDER,
	LINK_DISTANCE_RANGE,
	LINK_STRENGTH_RANGE,
	NODE_SIZE_LADDER,
	REGION_BITMAP_OPTIONS,
	REGION_BLUR_LADDER,
	REGION_DILATION_LADDER,
	REGION_EDGE_ALPHA_LADDER,
	VELOCITY_DECAY_RANGE,
	fromLadderPosition,
	fromOffSliderPosition,
	fromSliderPosition,
	labelZoomDisplay,
	sanitizeRenderSettings,
	toLadderPosition,
	toOffSliderPosition,
	toSliderPosition,
	type GraphRenderSettings,
} from "@/src/core";

export const RENDER_SETTINGS_EVENT = "lh:render-settings-changed";

function sizeDisplay(v: number): string {
	return `${v >= 1 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100}`;
}

export function GraphRenderAdvancedControls({
	settings: controlledSettings,
	onChange: controlledChange,
}: {
	settings?: GraphRenderSettings;
	onChange?: (update: (cur: GraphRenderSettings) => GraphRenderSettings) => void;
}) {
	const [localSettings, setLocalSettings] = useState<GraphRenderSettings>(DEFAULT_RENDER_SETTINGS);
	const settingsRef = useRef(localSettings);
	settingsRef.current = localSettings;
	const userTouched = useRef(false);
	const serverLoaded = useRef(false);
	const savePending = useRef(false);
	const dirtyRef = useRef(false);

	const saveToServer = (s: GraphRenderSettings) => {
		dirtyRef.current = false;
		fetch("/api/graph/render-settings", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(s),
			keepalive: true,
		}).catch((err) => console.error("[graph] settings save failed:", err));
	};

	useEffect(() => {
		if (controlledSettings) return;
		fetch("/api/graph/render-settings")
			.then((res) => (res.ok ? (res.json() as Promise<unknown>) : null))
			.then((raw) => {
				if (raw !== null && !userTouched.current) setLocalSettings(sanitizeRenderSettings(raw));
			})
			.catch(() => {})
			.finally(() => {
				serverLoaded.current = true;
				if (savePending.current) {
					savePending.current = false;
					saveToServer(settingsRef.current);
				}
			});
	}, [controlledSettings]);

	useEffect(() => {
		if (controlledSettings || !userTouched.current) return;
		// Live broadcast immediately so every Sky knob responds without debounce lag.
		if (typeof window !== "undefined") {
			window.dispatchEvent(new CustomEvent(RENDER_SETTINGS_EVENT, { detail: localSettings }));
		}
		dirtyRef.current = true;
		if (!serverLoaded.current) {
			savePending.current = true;
			return;
		}
		const id = setTimeout(() => saveToServer(localSettings), 400);
		return () => clearTimeout(id);
	}, [localSettings, controlledSettings]);

	// Flush pending edits on unmount (e.g. closing Settings immediately after moving a slider).
	useEffect(() => {
		if (controlledSettings) return;
		return () => {
			if (dirtyRef.current) saveToServer(settingsRef.current);
		};
	}, [controlledSettings]);

	const settings = controlledSettings ?? localSettings;
	const changeSettings =
		controlledChange ??
		((update: (cur: GraphRenderSettings) => GraphRenderSettings) => {
			userTouched.current = true;
			setLocalSettings(update);
		});

	const regionTuning = settings.regions;
	const physicsTuning = settings.physics;

	return (
		<div className="flex flex-col gap-4 font-ui text-xs text-[var(--chalk)]">
			<div className="flex flex-col gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3">
				<span className="font-medium text-[var(--dust)]">Geometry &amp; labels</span>
				<SettingSlider
					label="Node size"
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.nodeSize, NODE_SIZE_LADDER)}
					display={sizeDisplay(settings.nodeSize)}
					onChange={(p) =>
						changeSettings((cur) => ({ ...cur, nodeSize: fromLadderPosition(p, NODE_SIZE_LADDER) }))
					}
				/>
				<SettingSlider
					label="Edge width"
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.edgeWidth, EDGE_WIDTH_LADDER)}
					display={sizeDisplay(settings.edgeWidth)}
					onChange={(p) =>
						changeSettings((cur) => ({ ...cur, edgeWidth: fromLadderPosition(p, EDGE_WIDTH_LADDER) }))
					}
				/>
				<SettingSlider
					label="Arrowhead size"
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.arrowLength, ARROW_LENGTH_LADDER)}
					display={sizeDisplay(settings.arrowLength)}
					onChange={(p) =>
						changeSettings((cur) => ({ ...cur, arrowLength: fromLadderPosition(p, ARROW_LENGTH_LADDER) }))
					}
				/>
				<SettingSlider
					label="Label size"
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.labelSize, LABEL_SIZE_LADDER)}
					display={sizeDisplay(settings.labelSize)}
					onChange={(p) =>
						changeSettings((cur) => ({ ...cur, labelSize: fromLadderPosition(p, LABEL_SIZE_LADDER) }))
					}
				/>
				<SettingSlider
					label="Labels until zoom"
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.labelZoom, LABEL_ZOOM_LADDER)}
					display={labelZoomDisplay(settings.labelZoom)}
					onChange={(p) =>
						changeSettings((cur) => ({ ...cur, labelZoom: fromLadderPosition(p, LABEL_ZOOM_LADDER) }))
					}
				/>
			</div>

			<div className="flex flex-col gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3">
				<span className="font-medium text-[var(--dust)]">Regions</span>
				<div className="flex items-center justify-between gap-2 text-[var(--chalk-soft)]">
					<span>Background colors</span>
					<Toggle
						checked={settings.regions.enabled}
						label="Background colors"
						onChange={(next) =>
							changeSettings((cur) => ({
								...cur,
								regions: { ...cur.regions, enabled: next },
							}))
						}
					/>
				</div>
				<SettingSlider
					label="Dilation"
					disabled={!regionTuning.enabled}
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(regionTuning.dilation, REGION_DILATION_LADDER)}
					display={sizeDisplay(regionTuning.dilation)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							regions: { ...cur.regions, dilation: fromLadderPosition(p, REGION_DILATION_LADDER) },
						}))
					}
				/>
				<SettingSlider
					label="Blur"
					disabled={!regionTuning.enabled}
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(regionTuning.blur, REGION_BLUR_LADDER)}
					display={sizeDisplay(regionTuning.blur)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							regions: { ...cur.regions, blur: fromLadderPosition(p, REGION_BLUR_LADDER) },
						}))
					}
				/>
				<SettingSlider
					label="Edge alpha"
					disabled={!regionTuning.enabled}
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(regionTuning.edgeAlpha, REGION_EDGE_ALPHA_LADDER)}
					display={sizeDisplay(regionTuning.edgeAlpha)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							regions: { ...cur.regions, edgeAlpha: fromLadderPosition(p, REGION_EDGE_ALPHA_LADDER) },
						}))
					}
				/>
				<div className={`flex items-center justify-between gap-2 text-[var(--chalk-soft)]${!regionTuning.enabled ? " opacity-40" : ""}`}>
					<span>Bitmap resolution</span>
					<ThinSelect
						disabled={!regionTuning.enabled}
						ariaLabel="Bitmap resolution"
						value={String(regionTuning.bitmap)}
						className={SETTINGS_CONTROL_WIDTH_SM}
						onChange={(next) =>
							changeSettings((cur) => ({
								...cur,
								regions: { ...cur.regions, bitmap: Number(next) },
							}))
						}
					>
						{REGION_BITMAP_OPTIONS.map((o) => (
							<option key={o} value={o}>
								{o}
							</option>
						))}
					</ThinSelect>
				</div>
				<div className="flex items-center justify-between gap-2 text-[var(--chalk-soft)]">
					<span>Cluster labels</span>
					<Toggle
						checked={settings.clusterLabels}
						label="Cluster labels"
						onChange={(next) => changeSettings((cur) => ({ ...cur, clusterLabels: next }))}
					/>
				</div>
				<SettingSlider
					label="Cluster label size"
					disabled={!settings.clusterLabels}
					min={0}
					max={100}
					step={10}
					value={toLadderPosition(settings.clusterLabelSize, CLUSTER_LABEL_SIZE_LADDER)}
					display={sizeDisplay(settings.clusterLabelSize)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							clusterLabelSize: fromLadderPosition(p, CLUSTER_LABEL_SIZE_LADDER),
						}))
					}
				/>
			</div>

			<div className="flex flex-col gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3">
				<span className="font-medium text-[var(--dust)]">Physics</span>
				<SettingSlider
					label="Node repulsion"
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(-physicsTuning.chargeStrength, -CHARGE_RANGE.max, -CHARGE_RANGE.min)}
					display={`-${Math.round(-physicsTuning.chargeStrength)}`}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, chargeStrength: -fromSliderPosition(p, -CHARGE_RANGE.max, -CHARGE_RANGE.min) },
						}))
					}
				/>
				<SettingSlider
					label="Edge attraction"
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.linkStrength, LINK_STRENGTH_RANGE.min, LINK_STRENGTH_RANGE.max)}
					display={sizeDisplay(physicsTuning.linkStrength)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, linkStrength: fromSliderPosition(p, LINK_STRENGTH_RANGE.min, LINK_STRENGTH_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Edge length"
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.linkDistance, LINK_DISTANCE_RANGE.min, LINK_DISTANCE_RANGE.max)}
					display={sizeDisplay(physicsTuning.linkDistance)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, linkDistance: fromSliderPosition(p, LINK_DISTANCE_RANGE.min, LINK_DISTANCE_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Central pull"
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.gravity, GRAVITY_RANGE.min, GRAVITY_RANGE.max)}
					display={sizeDisplay(physicsTuning.gravity)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, gravity: fromSliderPosition(p, GRAVITY_RANGE.min, GRAVITY_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Cluster pull"
					min={0}
					max={100}
					step={5}
					value={toOffSliderPosition(physicsTuning.clusterPull, CLUSTER_PULL_RANGE.min, CLUSTER_PULL_RANGE.max)}
					display={physicsTuning.clusterPull <= 0 ? "off" : sizeDisplay(physicsTuning.clusterPull)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, clusterPull: fromOffSliderPosition(p, CLUSTER_PULL_RANGE.min, CLUSTER_PULL_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Friction"
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.velocityDecay, VELOCITY_DECAY_RANGE.min, VELOCITY_DECAY_RANGE.max)}
					display={sizeDisplay(physicsTuning.velocityDecay)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, velocityDecay: fromSliderPosition(p, VELOCITY_DECAY_RANGE.min, VELOCITY_DECAY_RANGE.max) },
						}))
					}
				/>
				<div className="flex items-center justify-between gap-2 text-[var(--chalk-soft)]">
					<span>Depth anchor</span>
					<ThinSelect
						ariaLabel="Depth anchor"
						value={physicsTuning.depthMode}
						onChange={(next) =>
							changeSettings((cur) => ({
								...cur,
								physics: { ...cur.physics, depthMode: next as GraphRenderSettings["physics"]["depthMode"] },
							}))
						}
					>
						<option value="off">Off</option>
						<option value="vertical">Vertical (up)</option>
						<option value="radial">Radial (outward)</option>
					</ThinSelect>
				</div>
				<SettingSlider
					label="Depth strength"
					disabled={physicsTuning.depthMode === "off"}
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.depthStrength, DEPTH_STRENGTH_RANGE.min, DEPTH_STRENGTH_RANGE.max)}
					display={sizeDisplay(physicsTuning.depthStrength)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, depthStrength: fromSliderPosition(p, DEPTH_STRENGTH_RANGE.min, DEPTH_STRENGTH_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Depth spacing"
					disabled={physicsTuning.depthMode === "off"}
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.depthSpacing, DEPTH_SPACING_RANGE.min, DEPTH_SPACING_RANGE.max)}
					display={sizeDisplay(physicsTuning.depthSpacing)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: { ...cur.physics, depthSpacing: fromSliderPosition(p, DEPTH_SPACING_RANGE.min, DEPTH_SPACING_RANGE.max) },
						}))
					}
				/>
				<SettingSlider
					label="Base ring radius"
					disabled={physicsTuning.depthMode !== "radial"}
					min={0}
					max={100}
					step={5}
					value={toSliderPosition(physicsTuning.depthBaseRadius, DEPTH_BASE_RADIUS_RANGE.min, DEPTH_BASE_RADIUS_RANGE.max)}
					display={sizeDisplay(physicsTuning.depthBaseRadius)}
					onChange={(p) =>
						changeSettings((cur) => ({
							...cur,
							physics: {
								...cur.physics,
								depthBaseRadius: fromSliderPosition(p, DEPTH_BASE_RADIUS_RANGE.min, DEPTH_BASE_RADIUS_RANGE.max),
							},
						}))
					}
				/>
			</div>
		</div>
	);
}
