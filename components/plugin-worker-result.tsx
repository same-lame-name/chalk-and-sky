"use client";

import type { ReactNode } from "react";
import { CheckIcon, CircleX, XIcon } from "lucide-react";
import { BoardActivityDrawer } from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { WorkerResultDetails } from "@/components/artifacts/worker-result-presentation";
import { Hint } from "@/components/ui/hint";

/** Host presentation shared by persisted worker results and the plugin widget.
 * Rich bodies may replace the text, never the host identity/status. */
export function PluginWorkerResultSurface({
	label,
	status,
	text,
	children,
	presentation = "collapsed",
	disclosureKey,
}: {
	label: string;
	status: "succeeded" | "failed" | "cancelled" | "interrupted";
	text: string;
	children?: ReactNode;
	presentation?: "collapsed" | "card" | "plain";
	disclosureKey?: string;
}) {
	const icon = status === "succeeded" ? <CheckIcon aria-hidden="true" className="size-3.5" />
		: status === "failed" ? <XIcon aria-hidden="true" className="size-3.5 text-[var(--miss)]" />
			: <CircleX aria-hidden="true" className="size-3.5" />;
	const tooltip = `${label}: ${status}`;
	const heading = <>
		<span className="font-medium tracking-wide text-[var(--chalk)]">{label}</span>
		<span className="sr-only"> {status}</span>
	</>;
	const body = children ?? (
		<div className="lh-drawer-prose lh-prose [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
			<ClassroomText>{text}</ClassroomText>
		</div>
	);
	if (presentation === "card") return (
		<div data-testid="plugin-worker-result-card" className="rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 text-[var(--chalk)]">
			<Hint label={tooltip}><div data-testid="plugin-worker-header" className="relative mb-1 flex items-center gap-2 text-xs text-[var(--dust)]">{icon}{heading}</div></Hint>
			{body}
		</div>
	);
	if (presentation === "plain") return (
		<div data-testid="plugin-worker-result-plain">
			<Hint label={tooltip}><div data-testid="plugin-worker-header" className="relative mb-1 flex items-center gap-2 text-xs text-[var(--dust)]">{icon}{heading}</div></Hint>
			{body}
		</div>
	);
	return (
		<WorkerResultDetails
			testId="plugin-worker-result"
			headerTestId="plugin-worker-header"
			heading={heading}
			icon={icon}
			headerTooltip={tooltip}
			disclosureKey={disclosureKey}
		>
			<BoardActivityDrawer>{body}</BoardActivityDrawer>
		</WorkerResultDetails>
	);
}
