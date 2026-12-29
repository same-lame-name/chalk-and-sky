"use client";

import { useRef } from "react";
import type { PromptLayer } from "@/src/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Toggle } from "./controls";

export function promptSegmentName(path: string): string {
	const name = (path.split("/").at(-1) ?? "").replace(/\.[^.]+$/, "").replace(/^[\d-]+/, "").replace(/-+/g, " ");
	return name.charAt(0).toUpperCase() + name.slice(1);
}

const LAYER_LABELS: Record<PromptLayer, string> = {
	posture: "Posture",
	doctrine: "Doctrine",
	mechanics: "Mechanics",
	voice: "Voice",
};

export function PromptSegmentRow({
	path,
	description,
	usageHint,
	layer,
	conditionHint,
	developerMode = false,
	hasOverride,
	enabled,
	busy,
	switching,
	error,
	onView,
	onEdit,
	onToggle,
}: {
	path: string;
	description?: string;
	usageHint?: string;
	layer?: PromptLayer;
	conditionHint?: string;
	developerMode?: boolean;
	hasOverride: boolean;
	enabled: boolean;
	busy: boolean;
	switching: boolean;
	error?: string;
	onView: (row: HTMLDivElement) => void;
	onEdit: (row: HTMLDivElement) => void;
	onToggle: (enabled: boolean) => void;
}) {
	const name = promptSegmentName(path);
	const row = useRef<HTMLDivElement>(null);
	const showDevMeta = developerMode && Boolean(layer || conditionHint);
	return (
		<div
			ref={row}
			role="group"
			aria-label={name}
			tabIndex={-1}
			data-testid={`prompt-segment-${path}`}
			className="border-t border-[var(--line)]/55 px-3.5 py-2.5 font-ui first:border-t-0"
		>
			<div data-testid={`prompt-row-${path}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div className="min-w-0 flex-1 basis-52">
					<div className="flex flex-wrap items-center gap-1.5">
						<p className="text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)]">{name}</p>
						{showDevMeta && layer && (
							<span
								data-testid={`prompt-layer-${path}`}
								className="rounded border border-[var(--line)] bg-[var(--board)] px-1.5 py-px text-[length:var(--lh-ui-micro)] font-medium text-[var(--dust)]"
							>
								{LAYER_LABELS[layer]}
							</span>
						)}
					</div>
					{description && (
						<p
							data-testid={`prompt-description-${path}`}
							className="mt-0.5 text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]"
						>
							{description}
						</p>
					)}
					{usageHint && (
						<p className="mt-0.5 text-[length:var(--lh-ui-micro)] text-[var(--dust-faint)]">{usageHint}</p>
					)}
					{showDevMeta && conditionHint && (
						<p data-testid={`prompt-condition-${path}`} className="mt-0.5 text-[length:var(--lh-ui-micro)] text-[var(--dust-faint)]">
							{conditionHint}
						</p>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
					<Button
						type="button"
						size="xs"
						variant="ghost"
						disabled={busy}
						onClick={() => { if (row.current) onView(row.current); }}
					>
						View default
					</Button>
					<Button
						type="button"
						size="xs"
						variant="outline"
						className={cn("min-w-[14ch]", switching && !busy && "disabled:opacity-100")}
						disabled={busy || switching}
						onClick={() => { if (row.current) onEdit(row.current); }}
					>
						{hasOverride ? "Edit override" : "+ Add override"}
					</Button>
					<div className="flex items-center gap-2 sm:ml-2">
						<span className="min-w-[16ch] text-xs text-[var(--dust)]">
							In use: <span className="text-[var(--chalk)]">{enabled ? "Your version" : "Default"}</span>
						</span>
						<span className={cn("flex", !hasOverride && "opacity-40")}>
							<Toggle
								label={`Use your override for ${name}`}
								checked={enabled}
								disabled={!hasOverride || busy || switching}
								onChange={onToggle}
							/>
						</span>
					</div>
				</div>
			</div>
			{error && <p role="alert" className="mt-1 text-xs text-[var(--miss)]">{error}</p>}
		</div>
	);
}
