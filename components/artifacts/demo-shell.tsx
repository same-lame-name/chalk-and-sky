"use client";

import type { ReactNode } from "react";
import {
	ExhibitStage,
	type ExhibitDownloadCapability,
	type ExhibitExpandCapability,
	type ExhibitPlateToggleCapability,
} from "@/components/exhibit-stage";
import type { DemoSize, ExhibitStageBand } from "@/src/core";

/**
 * Unified outer `<ExhibitStage kind="demo" sizing="min-band" />` shell for BOTH
 * pending/paused demo slots (`DispatchCard`) and live rendered demos (`DemoFrame`).
 *
 * Retires the legacy `-mx-[160px]` wide-bleed override so interactive demos stay
 * flush with the learner's chosen Reading Width (`--lh-col-w`) with zero 320px
 * snap when `CompanionSidebar` toggles. Wide exploration lives cleanly inside
 * `Look closer` (`DemoSheet`, up to `960px`).
 */
export function DemoShell({
	title,
	band,
	size,
	explicitHeight,
	loaded = true,
	paused = false,
	pendingLabel,
	pendingOverlay,
	plateToggle,
	download,
	expand,
	noticeSlot,
	testId = "demo-card",
	children,
}: {
	title: string;
	band?: ExhibitStageBand;
	size?: DemoSize;
	explicitHeight?: number | string;
	loaded?: boolean;
	paused?: boolean;
	pendingLabel?: string;
	pendingOverlay?: ReactNode;
	plateToggle?: ExhibitPlateToggleCapability;
	download?: ExhibitDownloadCapability;
	expand?: ExhibitExpandCapability;
	noticeSlot?: ReactNode;
	testId?: string;
	children?: ReactNode;
}) {
	return (
		<ExhibitStage
			kind="demo"
			sizing="min-band"
			preset="demo"
			band={band}
			size={size}
			explicitHeight={explicitHeight}
			loaded={loaded}
			paused={paused}
			title={title}
			pendingLabel={pendingLabel}
			pendingOverlay={pendingOverlay}
			plateToggle={plateToggle}
			download={download}
			expand={expand}
			noticeSlot={noticeSlot}
			contentClassName="block w-full p-0"
			testId={testId}
		>
			{children}
		</ExhibitStage>
	);
}
