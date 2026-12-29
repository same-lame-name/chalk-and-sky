"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { useOptionalSidebarRegistry, usePluginSidePanels } from "@/components/sidebar-registry";
import { CLIENT_PREF_KEYS, readClientPrefRaw, writeClientPrefRaw } from "@/components/platform/client-prefs";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import {
	COMPANION_OPEN_COOKIE,
	kbdEventForAction as kbdEventForChat,
	resolveSidebarMode,
	serializeUiCookie,
	type SidebarMode,
} from "@/src/core";

/**
 * Right Companion sidebar state: SSR cookie + `client-prefs.ts` hydration,
 * inline vs. narrow-overlay responsive mode, side-thread dock promotion,
 * keyboard toggle (`toggle-companion`), and plugin right-panel command sync.
 */
export function useChatCompanion({
	enabled = true,
	initialCompanionOpen,
	hasPlanTree,
	hasExtraCompanion = false,
	defaultTabId,
	sideThreadMode,
	sideThreadId,
	planOpen,
	deferredPlanJumpAfterCloseRef,
	companionOverlayOpenRef,
	sideCompanionRef,
	executePlanStepJump,
	scopeRef,
	controller,
}: {
	enabled?: boolean;
	initialCompanionOpen?: boolean | null;
	hasPlanTree: boolean;
	hasExtraCompanion?: boolean;
	defaultTabId?: string;
	sideThreadMode?: "popover" | "panel" | null;
	sideThreadId?: string | null;
	planOpen: boolean;
	deferredPlanJumpAfterCloseRef: MutableRefObject<string | null>;
	companionOverlayOpenRef: MutableRefObject<boolean>;
	sideCompanionRef: MutableRefObject<{ open: boolean; tab: string; reveal: () => void }>;
	executePlanStepJump: (nodeId: string) => void;
	scopeRef: RefObject<HTMLDivElement | null>;
	controller: InteractionLayersController | null;
}) {
	const sidebarRegistry = useOptionalSidebarRegistry();
	const rightPluginPanels = usePluginSidePanels("right");
	const hasExplicitCompanionPref = enabled && initialCompanionOpen !== null && initialCompanionOpen !== undefined;
	const [companionMode, setCompanionMode] = useState<SidebarMode>("inline");
	const [companionMounted, setCompanionMounted] = useState(false);
	const [companionOpen, setCompanionOpen] = useState<boolean>(() =>
		!enabled ? false : hasExplicitCompanionPref ? initialCompanionOpen : true,
	);
	const [companionTab, setCompanionTab] = useState<string>(() => defaultTabId ?? "plan");
	companionOverlayOpenRef.current = enabled && companionMode === "overlay" && companionOpen;

	// Fire any deferred Map step jump right after PlanPopup / overlay CompanionSidebar
	// closes and TranscriptViewportController leaves `modal-frozen`.
	useEffect(() => {
		if (!enabled) return;
		const target = deferredPlanJumpAfterCloseRef.current;
		if (!target || planOpen || (companionMode === "overlay" && companionOpen)) return;
		deferredPlanJumpAfterCloseRef.current = null;
		const raf = requestAnimationFrame(() => executePlanStepJump(target));
		return () => cancelAnimationFrame(raf);
	}, [enabled, planOpen, companionOpen, companionMode, executePlanStepJump, deferredPlanJumpAfterCloseRef]);

	const writeCompanionOpenCookie = useCallback((next: boolean) => {
		if (!enabled || typeof document === "undefined") return;
		try {
			document.cookie = serializeUiCookie(COMPANION_OPEN_COOKIE, next ? "1" : "0");
		} catch {
			/* ignore cookie failure */
		}
	}, [enabled]);

	useEffect(() => {
		if (!enabled) return;
		const syncMode = () => setCompanionMode(resolveSidebarMode(window.innerWidth));
		syncMode();
		const mql = window.matchMedia?.("(min-width: 960px)");
		mql?.addEventListener?.("change", syncMode);
		window.addEventListener("resize", syncMode);

		const isNarrowOverlay = resolveSidebarMode(window.innerWidth) === "overlay";
		if (isNarrowOverlay) {
			// Never pop an overlay drawer over the chat on narrow/mobile initial load.
			setCompanionOpen(false);
		} else {
			const stored = readClientPrefRaw(CLIENT_PREF_KEYS.companionOpen);
			if (stored === "1") {
				setCompanionOpen(true);
				if (initialCompanionOpen !== true) writeCompanionOpenCookie(true);
			} else if (stored === "0") {
				setCompanionOpen(false);
				if (initialCompanionOpen !== false) writeCompanionOpenCookie(false);
			} else if (hasExplicitCompanionPref) {
				setCompanionOpen(initialCompanionOpen);
			} else {
				setCompanionOpen(window.innerWidth >= 1180);
			}
		}
		setCompanionMounted(true);

		return () => {
			mql?.removeEventListener?.("change", syncMode);
			window.removeEventListener("resize", syncMode);
		};
	}, [enabled, hasExplicitCompanionPref, initialCompanionOpen, writeCompanionOpenCookie]);

	const setCompanionOpenPersisted = useCallback(
		(next: boolean) => {
			if (!enabled) return;
			setCompanionOpen(next);
			writeClientPrefRaw(CLIENT_PREF_KEYS.companionOpen, next ? "1" : "0");
			writeCompanionOpenCookie(next);
		},
		[enabled, writeCompanionOpenCookie],
	);

	const hasSidePanelDocked = enabled && sideThreadMode === "panel";
	const hasAnyCompanion =
		enabled && (hasPlanTree || hasExtraCompanion || hasSidePanelDocked || rightPluginPanels.length > 0);
	sideCompanionRef.current = {
		open: enabled && companionOpen,
		tab: companionTab,
		reveal: () => {
			if (!enabled) return;
			setCompanionTab("side-thread");
			setCompanionOpen(true);
		},
	};

	const prevDockedSideRef = useRef<string | null>(null);
	useEffect(() => {
		if (!enabled) return;
		const dockedKey = sideThreadMode === "panel" ? (sideThreadId ?? null) : null;
		if (dockedKey && dockedKey !== prevDockedSideRef.current) {
			setCompanionTab("side-thread");
			setCompanionOpen(true);
		}
		prevDockedSideRef.current = dockedKey;
	}, [enabled, sideThreadMode, sideThreadId]);

	useEffect(() => {
		if (!enabled || !hasAnyCompanion) return;
		const event = kbdEventForChat("toggle-companion");
		const onToggle = () => {
			if (!isInteractionScopeEligible(scopeRef.current, controller)) return;
			setCompanionOpenPersisted(!companionOpen);
		};
		window.addEventListener(event, onToggle);
		return () => window.removeEventListener(event, onToggle);
	}, [enabled, hasAnyCompanion, companionOpen, setCompanionOpenPersisted, scopeRef, controller]);

	useEffect(() => {
		if (!enabled || !sidebarRegistry) return;
		return sidebarRegistry.subscribeCommands((cmd) => {
			if (cmd.side !== "right") return;
			if (cmd.type === "open") {
				setCompanionTab(cmd.id);
				setCompanionOpen(true);
			} else if (cmd.type === "close") {
				setCompanionOpen((cur) => (!cmd.id || companionTab === cmd.id ? false : cur));
			} else if (cmd.type === "toggle") {
				if (companionOpen && companionTab === cmd.id) {
					setCompanionOpen(false);
				} else {
					setCompanionTab(cmd.id);
					setCompanionOpen(true);
				}
			}
		});
	}, [enabled, sidebarRegistry, companionOpen, companionTab]);

	return {
		rightPluginPanels,
		hasExplicitCompanionPref,
		companionMode,
		companionMounted,
		companionOpen,
		setCompanionOpen,
		companionTab,
		setCompanionTab,
		setCompanionOpenPersisted,
		hasSidePanelDocked,
		hasAnyCompanion,
	};
}
