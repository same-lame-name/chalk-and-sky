"use client";

import {
	createContext,
	lazy,
	Suspense,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type RefObject,
} from "react";
import { useInteractionLayers, type CloseOutcome } from "@/components/interaction-layers";
import type { UserSettings } from "@/src/core";
import { ChatGPTUIProvider } from "./chatgpt-connection.tsx";
import { NativeSubscriptionUIProvider } from "./subscription-connections.tsx";

const loadSettingsDialog = () => import("./settings-dialog.tsx");
const LazySettingsDialog = lazy(() =>
	loadSettingsDialog().then((m) => ({ default: m.SettingsDialog })),
);

/** Preload the SettingsDialog chunk on hover/focus so opening feels instantaneous. */
export function preloadSettingsDialog(): void {
	void loadSettingsDialog();
}

export type SettingsSectionId =
	| "appearance"
	| "curricula"
	| "keyboard"
	| "rooms"
	| "general"
	| "keys"
	| "embeddings"
	| "agent"
	| "graph"
	| "plugins"
	| "core-plugins"
	| `plugin:${string}`;

export interface SettingsNavigationIntent {
	readonly row?: string | null;
	readonly openDrawer?: "prompts" | "engine";
	readonly focusAgent?: string;
	readonly scrollTo?: string;
}

export interface SettingsWriteOrder {
	issued: number;
	acknowledged: number;
	record?: UserSettings;
	fileAccessError?: string | null;
	listeners: Set<(record: UserSettings, fileAccessError: string | null) => void>;
}

/** Normalize legacy & deep-link section targets into the canonical 8-tab IA. */
export function normalizeSettingsNavigation(
	section?: string,
	rowOrIntent?: string | SettingsNavigationIntent,
): { section: SettingsSectionId; intent: SettingsNavigationIntent } {
	const baseIntent: SettingsNavigationIntent =
		typeof rowOrIntent === "string"
			? { row: rowOrIntent }
			: rowOrIntent
				? { ...rowOrIntent }
				: {};
	if (!section) return { section: "appearance", intent: baseIntent };
	if (section === "embeddings") {
		return {
			section: "graph",
			intent: { ...baseIntent, scrollTo: baseIntent.scrollTo ?? "embeddings-section" },
		};
	}
	if (section === "plugins" || section === "core-plugins") {
		return { section: "rooms", intent: baseIntent };
	}
	return { section: section as SettingsSectionId, intent: baseIntent };
}

const DialogContext = createContext<{
	open: (section?: string, rowOrIntent?: string | SettingsNavigationIntent) => void;
	isOpen: boolean;
}>({
	open: () => {},
	isOpen: false,
});

export const WriteOrderContext = createContext<RefObject<SettingsWriteOrder> | null>(null);

export function SettingsDialogProvider({
	children,
}: {
	children: React.ReactNode;
}) {
	const interactions = useInteractionLayers();
	const layerId = useId();
	const writeOrder = useRef<SettingsWriteOrder>({ issued: 0, acknowledged: 0, listeners: new Set() });
	const [show, setShow] = useState(false);
	const [landOn, setLandOn] = useState<SettingsSectionId>("appearance");
	const [landIntent, setLandIntent] = useState<SettingsNavigationIntent>({});
	const [navigationRequest, setNavigationRequest] = useState(0);
	const open = useCallback(
		(section?: string, rowOrIntent?: string | SettingsNavigationIntent) => {
			if (interactions.getLayer(layerId) && interactions.popTo(layerId) !== "closed") return;
			interactions.invalidateOpening();
			const normalized = normalizeSettingsNavigation(section, rowOrIntent);
			setNavigationRequest((request) => request + 1);
			setLandOn(normalized.section);
			setLandIntent(normalized.intent);
			setShow(true);
		},
		[interactions, layerId],
	);
	const close = useCallback((): CloseOutcome => {
		setShow(false);
		return "closed";
	}, []);
	useEffect(() => window.lh?.onOpenSettings?.((section) => open(section)), [open]);
	useEffect(() => {
		const onPluginSettings = (event: Event) => {
			const pluginId: unknown = (event as CustomEvent<unknown>).detail;
			if (typeof pluginId === "string") open(`plugin:${pluginId}`);
		};
		window.addEventListener("lh:open-plugin-settings", onPluginSettings);
		return () => window.removeEventListener("lh:open-plugin-settings", onPluginSettings);
	}, [open]);

	const dialogContextValue = useMemo(() => ({ open, isOpen: show }), [open, show]);

	return (
		<ChatGPTUIProvider lazy>
			<NativeSubscriptionUIProvider lazy>
				<WriteOrderContext.Provider value={writeOrder}>
					<DialogContext.Provider value={dialogContextValue}>
						{children}
						{show && (
							<Suspense fallback={null}>
								<LazySettingsDialog
									onClose={close}
									initialSection={landOn}
									initialRow={landIntent.row ?? null}
									initialIntent={landIntent}
									navigationRequest={navigationRequest}
									layerId={layerId}
								/>
							</Suspense>
						)}
					</DialogContext.Provider>
				</WriteOrderContext.Provider>
			</NativeSubscriptionUIProvider>
		</ChatGPTUIProvider>
	);
}

export function useSettingsDialog() {
	return useContext(DialogContext);
}
