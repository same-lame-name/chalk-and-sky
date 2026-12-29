"use client";

import type { ReactNode } from "react";
import { BoardActivityRow } from "@/components/board-activity-row";
import { resolveSettledDisclosure } from "@/src/core";

/**
 * Shared research/PDF/plugin completion grammar backed by `<BoardActivityRow />`
 * (Initiative 19 — Law 5 & Law 6): smooth `<DisclosureMotion unmountWhenClosed>`
 * open AND close transitions (replacing native `<details>`), uniform upright
 * `--font-ui` fluid typography, pointer-aware touch targets, and session-scoped
 * disclosure persistence across `c_... -> serverId` syncs.
 */
export function WorkerResultDetails({
	heading,
	meta,
	children,
	icon,
	disclosureKey,
	testId,
	headerTestId,
	headerTooltip,
}: {
	heading: ReactNode;
	meta?: ReactNode;
	children: ReactNode;
	icon?: ReactNode;
	disclosureKey?: string;
	testId?: string;
	headerTestId?: string;
	headerTooltip?: string;
	/** Retained for backwards-compatible callers; `<BoardActivityRow />` always uses its unified left chevron. */
	disclosure?: "labels" | "chevron";
	viewLabel?: string;
	hideLabel?: string;
}) {
	const policy = resolveSettledDisclosure({ kind: "worker-result" });

	const label = icon ? (
		<span className="inline-flex min-w-0 items-center gap-1.5">
			<span className="inline-flex shrink-0 items-center">{icon}</span>
			<span className="min-w-0 truncate">{heading}</span>
		</span>
	) : (
		heading
	);

	return (
		<BoardActivityRow
			state="expandable"
			label={label}
			meta={meta}
			hint={headerTooltip}
			disclosureKey={disclosureKey}
			defaultOpen={policy.defaultOpen}
			unmountWhenClosed={false}
			testId={testId}
			buttonTestId={headerTestId}
		>
			{children}
		</BoardActivityRow>
	);
}
