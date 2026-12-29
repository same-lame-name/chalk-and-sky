"use client";

import { useEffect, useState } from "react";
import type { AgentSettings, EmbeddingSettings, GraphSettings } from "@/src/core";
import { prefersReducedMotion } from "@/components/motion";
import { highlightArrivalElement } from "@/components/platform/arrival-spotlight";
import { GraphRenderAdvancedControls } from "@/components/sky/graph-render-advanced";
import { cn } from "@/lib/utils";
import { SettingsDisclosure, SettingsGroup, SettingsRow, Toggle } from "./controls.tsx";
import { EmbeddingsSection } from "./embeddings-section.tsx";
import { YourSkyDisableDialog } from "./your-sky-disable-dialog.tsx";

export function GraphSection({
	graph,
	agent,
	embeddings,
	scrollTo,
	scrollTick = 0,
	onSectionChange,
	onAgentChange,
	onEmbeddingsChange,
}: {
	graph: GraphSettings | undefined;
	/** Used to heal legacy `agent.graphTools.enabled: false` when toggling `Your Sky` ON. */
	agent?: AgentSettings | undefined;
	embeddings?: EmbeddingSettings | undefined;
	scrollTo?: string;
	scrollTick?: number;
	onSectionChange: (next: GraphSettings) => boolean | Promise<boolean>;
	/** Used to heal legacy `agent.graphTools.enabled: false` when toggling `Your Sky` ON. */
	onAgentChange?: (next: AgentSettings) => boolean | Promise<boolean>;
	onEmbeddingsChange?: (next: EmbeddingSettings) => boolean | Promise<boolean>;
}) {
	const graphOn = graph?.enabled ?? true;
	const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
	const [disabling, setDisabling] = useState(false);

	const applyGraphToggle = async (on: boolean) => {
		const ok = await onSectionChange({ ...graph, enabled: on });
		if (ok && on && agent?.graphTools?.enabled === false && onAgentChange) {
			const { graphTools: _drop, ...restAgent } = agent;
			await onAgentChange(restAgent);
		}
		return ok;
	};

	const handleGraphToggle = (on: boolean) => {
		if (!on && graphOn) {
			setConfirmDisableOpen(true);
			return;
		}
		void applyGraphToggle(on);
	};

	const confirmDisable = async () => {
		setDisabling(true);
		try {
			const ok = await applyGraphToggle(false);
			if (ok) setConfirmDisableOpen(false);
		} finally {
			setDisabling(false);
		}
	};

	useEffect(() => {
		if (!scrollTo || scrollTick <= 0) return;
		const timer = window.setTimeout(() => {
			const target =
				document.querySelector<HTMLElement>(`[data-testid="${scrollTo}"]`) ??
				document.getElementById("settings-semantic-search");
			target?.scrollIntoView?.({
				block: "start",
				behavior: prefersReducedMotion() ? "auto" : "smooth",
			});
			if (target) highlightArrivalElement(target, { kind: "source", durationMs: 2200 });
		}, 40);
		return () => window.clearTimeout(timer);
	}, [scrollTo, scrollTick]);

	return (
		<>
			<SettingsGroup label="Memory & star map" testid="group-sky-memory">
				<SettingsRow
					label="Your Sky"
					hint={
						graphOn
							? "Chart ideas from lessons and notes, and recall what you already know across sessions. Edit or remove any star anytime."
							: "Paused — new lessons aren't charted and teacher recall is off. Existing stars remain saved."
					}
					testid="graph-row-enabled"
				>
					<Toggle
						checked={graphOn}
						label="extraction enabled"
						onChange={handleGraphToggle}
					/>
				</SettingsRow>
				<SettingsRow
					label="Sky map"
					hint="Off shows a simple list of ideas instead of the star map."
					testid="graph-row-rendering"
					dimmed={!graphOn}
				>
					<Toggle
						checked={graph?.rendering ?? true}
						disabled={!graphOn}
						label="graph rendering enabled"
						onChange={(on) => onSectionChange({ ...graph, rendering: on })}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsDisclosure
				testid="sky-map-display-disclosure"
				className={cn("mt-4", !graphOn && "opacity-40")}
				summary={<span>Sky map display</span>}
				bodyClassName="mt-3 space-y-3 border-t border-[var(--line)] pt-3"
			>
				<GraphRenderAdvancedControls />
			</SettingsDisclosure>

			{onEmbeddingsChange && (
				<EmbeddingsSection
					embeddings={embeddings}
					onSectionChange={onEmbeddingsChange}
				/>
			)}

			<YourSkyDisableDialog
				open={confirmDisableOpen}
				busy={disabling}
				onCancel={() => setConfirmDisableOpen(false)}
				onConfirm={() => void confirmDisable()}
			/>
		</>
	);
}
