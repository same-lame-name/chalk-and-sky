import { useEffect, type RefObject } from "react";
import { useInteractionLayer, useInteractionLayers } from "./interaction-layers";

/**
 * Close-on-dismissal for floating panels (graph chrome, 2026-09-17):
 * any pointerdown landing OUTSIDE the control's root closes it; Escape
 * closes it too. The root contains both the toggle button and the panel,
 * so clicks on the control's own button stay "inside" — its toggle keeps
 * working — while a click on a sibling chrome button counts as outside:
 * pointerdown closes the open panel first, then the sibling's click opens
 * its own. Two dropdowns can therefore never be open at once.
 */
export function usePopoverDismiss(
	rootRef: RefObject<HTMLElement | null>,
	open: boolean,
	close: () => void,
	options?: { layerRootRef?: RefObject<HTMLElement | null>; ownerId?: string; containLayerRoot?: boolean },
) {
	const controller = useInteractionLayers();
	const panel = options?.layerRootRef ?? rootRef;
	const containLayerRoot = options?.containLayerRoot === true;
	const layer = useInteractionLayer({ kind: "popup", enabled: open, rootRef: panel, anchorRef: rootRef, ownerId: options?.ownerId,
		onClose: () => { close(); return "closed"; } });
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!controller.isElementEligible(panel.current)) return;
			const target = e.target as Node | null;
			if (target && rootRef.current?.contains(target)) return;
			if (containLayerRoot && target && panel.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			close();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [open, close, rootRef, panel, containLayerRoot, controller]);
	return layer;
}
