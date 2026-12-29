"use client";

import { use, useRef, type ReactNode } from "react";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { useFileDropTarget } from "@/components/file-drop-context";
import {
	InteractionLayerOwner,
	useInteractionLayer,
	type CloseOutcome,
} from "@/components/interaction-layers";
import { cn } from "@/lib/utils";

export type HostSheetVariant = "workspace";

export interface HostSheetProps {
	open?: boolean;
	variant: HostSheetVariant;
	onClose: () => CloseOutcome | void;
	/** Freeze transcript scroll tracking while this workspace sheet covers the board. */
	freezeTranscript?: boolean;
	/** Set false when an outer modal/pane owns the InteractionLayer registration. */
	registerInteraction?: boolean;
	/** Disable Escape ownership temporarily (e.g. while a child modal handles keyboard focus). */
	interactionEnabled?: boolean;
	/** Shield file drops while a workspace sheet covers the board (default false). */
	shieldFileDrops?: boolean;
	/** Optional click handler when clicking the empty outer workspace backdrop. */
	onBackdropClick?: () => void;
	role?: "dialog" | "region";
	ariaLabel?: string;
	testId?: string;
	className?: string;
	children: ReactNode;
}

/**
 * Unified workspace sheet primitive built on `InteractionLayers` (`variant="workspace"`).
 * Right-edge sheets were retired in `UI-WS4` (`#24`) in favor of the
 * centered, Electron-WCO-safe `<AssetFocusStage />`.
 */
export function HostSheet({
	open = true,
	onClose,
	freezeTranscript = false,
	registerInteraction = true,
	interactionEnabled = true,
	shieldFileDrops = false,
	onBackdropClick,
	role,
	ariaLabel,
	testId,
	className,
	children,
}: HostSheetProps) {
	const rootRef = useRef<HTMLDivElement>(null);
	const inheritedOwner = use(InteractionLayerOwner);
	const layer = useInteractionLayer({
		kind: "view",
		enabled: open && registerInteraction && interactionEnabled,
		freezeTranscript,
		rootRef,
		onClose: () => onClose() ?? "closed",
	});

	useFileDropTarget({
		active: open && shieldFileDrops,
		priority: 450 + layer.order,
		policy: "none",
		label: ariaLabel ? `Close ${ariaLabel} to attach files` : "Close this panel to attach files",
		rejectReason: ariaLabel
			? `Files can't be attached while ${ariaLabel} is open.`
			: "Files can't be attached while this panel is open.",
	});

	if (!open) return null;

	const ownerValue = registerInteraction && interactionEnabled ? layer.id : inheritedOwner;
	const layerZ = registerInteraction ? INTERACTION_LAYER_Z_BASE + layer.order : undefined;
	const zStyle = layerZ !== undefined ? { zIndex: layerZ } : undefined;

	return (
		<InteractionLayerOwner value={ownerValue}>
			<div
				ref={rootRef}
				role={role}
				aria-label={ariaLabel}
				data-testid={testId}
				style={zStyle}
				className={cn("absolute inset-0 z-40 flex flex-col", className)}
				onClick={
					onBackdropClick
						? (e) => {
								if (e.target === e.currentTarget) onBackdropClick();
							}
						: undefined
				}
			>
				{children}
			</div>
		</InteractionLayerOwner>
	);
}
