"use client";

import { useRef, useState } from "react";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { Hint } from "@/components/ui/hint";
import type { GraphCostSummary } from "@/src/core";
import { displayCostTotals, fmtRunCost, fmtTokens, graphProviders, graphUsageLabel, runTimeAgo } from "./sky-helpers.ts";

/** Bare cumulative-dollars pill + breakdown popover for graph pipeline runs. */
export function GraphCostControl({ costs }: { costs: GraphCostSummary }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const popupLayer = usePopoverDismiss(rootRef, open, () => setOpen(false), { layerRootRef: panelRef });
	return (
		<div ref={rootRef} className="relative">
			<Hint label="Graph costs — click for details" side="bottom">
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen((o) => !o)}
					className={`rounded-lg px-2 py-1 text-xs tabular-nums transition-colors hover:bg-accent ${
						open ? "text-foreground" : "text-muted-foreground hover:text-foreground"
					}`}
				>
					{graphUsageLabel(costs)}
				</button>
			</Hint>
			{open && (
				<div
					ref={panelRef}
					style={{ zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
					className="absolute right-0 top-full mt-2 max-h-[60vh] overflow-y-auto"
				>
					<GraphCostPanel costs={costs} />
				</div>
			)}
		</div>
	);
}

function GraphCostPanel({ costs }: { costs: GraphCostSummary }) {
	const stageRows: [string, GraphCostSummary["stages"]["extraction"]][] = [
		["Extraction", costs.stages.extraction],
		["Audit", costs.stages.audit],
	];
	const { unpricedRuns } = displayCostTotals(costs);
	return (
		<div className="w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border bg-card/95 p-3 text-xs shadow-lg backdrop-blur">
			<div className="mb-2 flex items-baseline justify-between">
				<span className="text-xs font-medium text-muted-foreground">
					Graph pipeline costs
				</span>
				<span className="text-foreground tabular-nums">
					{graphUsageLabel(costs)}
					{unpricedRuns > 0 && (
						<span className="text-muted-foreground"> · {unpricedRuns} unpriced</span>
					)}
				</span>
			</div>
			<div className="flex flex-col gap-1">
				{stageRows.map(([label, stage]) => (
					<div key={label} className="flex items-baseline justify-between gap-2 text-xs">
						<span className="shrink-0 text-muted-foreground">{label}</span>
						<span className="min-w-0 text-right tabular-nums">
							{fmtRunCost(stage.runs - stage.unpricedRuns - (stage.subscriptionRuns ?? 0) <= 0 ? null : stage.dollars, graphProviders(stage))}
							{stage.unpricedRuns > 0 && (stage.runs - stage.unpricedRuns - (stage.subscriptionRuns ?? 0) > 0 || (stage.subscriptionRuns ?? 0) > 0) && (
								<span className="text-muted-foreground"> +{stage.unpricedRuns} unpriced</span>
							)}
							<span className="text-muted-foreground">
								{" "}
								· {fmtTokens(stage.tokens.inputTokens)} in / {fmtTokens(stage.tokens.outputTokens)} out
							</span>
						</span>
					</div>
				))}
			</div>
			<div className="mt-2 flex flex-col gap-0.5 border-t pt-2">
				{costs.runs.map((run) => (
					<div key={run.startedAt} className="flex items-baseline justify-between gap-2 text-xs">
						<span className="min-w-0 flex-1 truncate text-muted-foreground">
							<span className="text-foreground/70">{runTimeAgo(run.startedAt)}</span>{" "}
							{run.title}
							{run.merged && (
								<span className="text-muted-foreground">
									{" "}
									+{run.merged.nodes}n
								</span>
							)}
						</span>
						<span className="shrink-0 tabular-nums">
							{fmtRunCost(run.dollars, graphProviders(run))}
							{run.dollars === null && run.subscriptionRuns === 1 ? " +1 unpriced" : ""}
						</span>
					</div>
				))}
			</div>
		</div>
	);
}
