"use client";
/**
 * THE SETTINGS DIALOG (`UI-WS5` 8-tab IA):
 * - Two balanced 4-item groups (`Classroom` + `System`) = 8 calm top-level tabs.
 * - Plugin settings drill in inline inside `Rooms & Extensions` (`← Rooms & Extensions / Plugin`).
 * - Semantic Search lives inside `Your Sky` (`open("embeddings")` jumps & scrolls straight to it).
 * - Labs & Community plugins gate behind Developer mode (keeping already-enabled plugins manageable).
 * - Quiet bolted opacity-only `"Saved"` indicator in the header (`0.00px` layout shift).
 */

import {
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
	type ReactElement,
	type ReactNode,
} from "react";
import {
	ArrowLeftIcon,
	CheckIcon,
	GraduationCapIcon,
	KeyIcon,
	KeyboardIcon,
	PaletteIcon,
	PuzzleIcon,
	SettingsIcon,
	WaypointsIcon,
	XIcon,
} from "lucide-react";
import { CurriculaPathIcon } from "@/components/room-rail";
import { HostDialog } from "@/components/host-dialog";
import { type CloseOutcome } from "@/components/interaction-layers";
import {
	CURRENT_SETTINGS_VERSION,
	MOTION_CONTRACT,
	type AgentSettings,
	type AppearanceSettings,
	type CompactionSettings,
	type CurriculaSettings,
	type EmbeddingSettings,
	type GraphSettings,
	type ModelsSettings,
	type UserSettings,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { useAppearance } from "./appearance.tsx";
import { useDeveloperMode, useGeneralPreferences } from "./general-preferences.tsx";
import { SettingsCrossLink, SettingsCrossLinks, SettingsRow, SettingsSection, Toggle } from "./controls.tsx";
import { UpdateSettings } from "./update-settings.tsx";
import { AgentSection } from "./agent-section.tsx";
import { MENU_CLOSE_EVENT, MENU_OPEN_EVENT } from "@/components/menu-shell";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { KeysSection } from "./keys-section.tsx";
import { Hint } from "@/components/ui/hint";
import { AppearanceSection } from "./appearance-section.tsx";
import { CurriculaSection } from "./curricula-section.tsx";
import { GraphSection } from "./graph-section.tsx";
import { KeyboardSection } from "./keyboard-section.tsx";
import { PluginsSection } from "./plugins-section.tsx";
import { PluginSettingsPage } from "./plugin-settings-page.tsx";
import { usePlugins } from "@/components/plugins";
import {
	normalizeSettingsNavigation,
	SettingsDialogProvider,
	useSettingsDialog,
	WriteOrderContext,
	type SettingsNavigationIntent,
	type SettingsSectionId,
	type SettingsWriteOrder,
} from "./settings-dialog-host.tsx";
export { SettingsDialogProvider, useSettingsDialog };

/** Two balanced 4-item navigation groups = 8 calm top-level tabs (`ST1`). */
const CLASSROOM_SECTIONS = [
	{ id: "appearance", label: "Appearance", icon: PaletteIcon },
	{ id: "agent", label: "Teacher", icon: GraduationCapIcon },
	{ id: "curricula", label: "Curricula", icon: CurriculaPathIcon },
	{ id: "graph", label: "Your Sky", icon: WaypointsIcon },
] as const;
const SYSTEM_SECTIONS = [
	{ id: "rooms", label: "Rooms & Extensions", icon: PuzzleIcon },
	{ id: "keys", label: "Providers", icon: KeyIcon },
	{ id: "keyboard", label: "Keyboard", icon: KeyboardIcon },
	{ id: "general", label: "General", icon: SettingsIcon },
] as const;

type TopLevelTabId =
	| (typeof CLASSROOM_SECTIONS)[number]["id"]
	| (typeof SYSTEM_SECTIONS)[number]["id"];

const WRITE_SECTION_LABELS: Record<
	"general" | "agent" | "models" | "appearance" | "graph" | "curricula" | "compaction" | "embeddings",
	string
> = {
	general: "General",
	agent: "Teacher",
	models: "Models",
	appearance: "Appearance",
	graph: "Your Sky",
	curricula: "Curricula",
	compaction: "Context",
	embeddings: "Semantic Search",
};

type SectionId = SettingsSectionId;

function resolveInitialTarget(
	section: SectionId,
	intent?: SettingsNavigationIntent,
): { tab: TopLevelTabId; pluginId: string | null; intent: SettingsNavigationIntent } {
	const normalized = normalizeSettingsNavigation(section, intent);
	if (normalized.section.startsWith("plugin:")) {
		return {
			tab: "rooms",
			pluginId: normalized.section.slice("plugin:".length),
			intent: normalized.intent,
		};
	}
	const known = [...CLASSROOM_SECTIONS, ...SYSTEM_SECTIONS].some((s) => s.id === normalized.section);
	return {
		tab: (known ? normalized.section : "appearance") as TopLevelTabId,
		pluginId: null,
		intent: normalized.intent,
	};
}

export function SettingsDialog({
	onClose,
	initialSection,
	initialRow,
	initialIntent,
	navigationRequest,
	layerId,
}: {
	onClose: () => CloseOutcome;
	initialSection: SectionId;
	navigationRequest: number;
	layerId: string;
	initialRow: string | null;
	initialIntent?: SettingsNavigationIntent;
}) {
	return (
		<SettingsDialogBody
			onClose={onClose}
			initialSection={initialSection}
			initialRow={initialRow}
			initialIntent={initialIntent}
			navigationRequest={navigationRequest}
			renderFrame={(frame) => (
				<HostDialog
					open
					layerId={layerId}
					ownerId={null}
					onClose={onClose}
					frame={frame}
					aria-label="Settings"
					backdropProps={{ "data-testid": "settings-backdrop" }}
				>
					{frame.props.children}
				</HostDialog>
			)}
		/>
	);
}

/** The dialog without the portal/backdrop — the SSR-testable frame. */
export function SettingsDialogBody({
	onClose,
	initialSection = "appearance",
	initialRow = null,
	initialIntent,
	navigationRequest = 0,
	renderFrame,
}: {
	onClose: () => void;
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode;
	initialSection?: SectionId;
	navigationRequest?: number;
	initialRow?: string | null;
	initialIntent?: SettingsNavigationIntent;
}) {
	const { onAppearanceChange } = useAppearance();
	const { actions: { onGeneralChange } } = useGeneralPreferences();
	const developerMode = useDeveloperMode();
	const inheritedWriteOrder = useContext(WriteOrderContext);
	const standaloneWriteOrder = useRef<SettingsWriteOrder>({ issued: 0, acknowledged: 0, listeners: new Set() });
	const writeOrder = inheritedWriteOrder ?? standaloneWriteOrder;
	const { snapshot } = usePlugins();
	const [record, setRecord] = useState<UserSettings | null | undefined>(undefined);
	const [error, setError] = useState<string | null>(null);
	const [fileAccessError, setFileAccessError] = useState<string | null>(null);
	const [openMenus, setOpenMenus] = useState(0);
	const contentRef = useRef<HTMLDivElement | null>(null);

	// Bolted opacity-only "Saved" indicator (0.00px layout shift).
	const [savedVisible, setSavedVisible] = useState(false);
	const savedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const mountedRef = useRef(true);
	const flashSaved = useCallback(() => {
		if (!mountedRef.current) return;
		setSavedVisible(true);
		if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current);
		savedTimerRef.current = setTimeout(() => {
			if (mountedRef.current) setSavedVisible(false);
		}, MOTION_CONTRACT.durationMs.confirmHoldMs);
	}, []);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (savedTimerRef.current !== undefined) {
				clearTimeout(savedTimerRef.current);
				savedTimerRef.current = undefined;
			}
		};
	}, []);
	useSettingsSaved(() => flashSaved());

	useEffect(() => {
		const el = contentRef.current;
		if (!el || openMenus === 0) return;
		const block = (e: Event) => e.preventDefault();
		el.addEventListener("wheel", block, { passive: false });
		el.addEventListener("touchmove", block, { passive: false });
		return () => {
			el.removeEventListener("wheel", block);
			el.removeEventListener("touchmove", block);
		};
	}, [openMenus]);

	useEffect(() => {
		const onOpen = () => setOpenMenus((n) => n + 1);
		const onClose = () => setOpenMenus((n) => Math.max(0, n - 1));
		window.addEventListener(MENU_OPEN_EVENT, onOpen);
		window.addEventListener(MENU_CLOSE_EVENT, onClose);
		return () => {
			window.removeEventListener(MENU_OPEN_EVENT, onOpen);
			window.removeEventListener(MENU_CLOSE_EVENT, onClose);
		};
	}, []);

	const initialResolved = resolveInitialTarget(initialSection, initialIntent);
	const [active, setActive] = useState<TopLevelTabId>(initialResolved.tab);
	const [focusedPluginId, setFocusedPluginId] = useState<string | null>(initialResolved.pluginId);
	const [intentState, setIntentState] = useState<{ intent: SettingsNavigationIntent; tick: number }>({
		intent: initialResolved.intent,
		tick: initialResolved.intent.openDrawer || initialResolved.intent.scrollTo ? 1 : 0,
	});

	const prevNavReqRef = useRef(navigationRequest);
	const prevInitialSectionRef = useRef(initialSection);
	useEffect(() => {
		if (
			prevNavReqRef.current === navigationRequest &&
			prevInitialSectionRef.current === initialSection
		) {
			return;
		}
		prevNavReqRef.current = navigationRequest;
		prevInitialSectionRef.current = initialSection;
		const resolved = resolveInitialTarget(initialSection, initialIntent);
		setActive(resolved.tab);
		setFocusedPluginId(resolved.pluginId);
		if (resolved.intent.openDrawer || resolved.intent.scrollTo || resolved.intent.focusAgent) {
			setIntentState((prev) => ({ intent: resolved.intent, tick: prev.tick + 1 }));
		}
	}, [initialSection, initialIntent, navigationRequest]);

	const navigateInDialog = useCallback((tab: TopLevelTabId, intent?: SettingsNavigationIntent) => {
		setFocusedPluginId(null);
		setActive(tab);
		if (intent) {
			setIntentState((prev) => ({ intent, tick: prev.tick + 1 }));
		}
	}, []);

	const enabledPlugins = snapshot.plugins.filter((plugin) => plugin.info.enabled);
	const activePlugin = focusedPluginId
		? enabledPlugins.find((plugin) => plugin.info.id === focusedPluginId)
		: undefined;
	const missingPlugin = focusedPluginId !== null && !activePlugin && !snapshot.loading;
	useEffect(() => {
		if (missingPlugin) setFocusedPluginId(null);
	}, [missingPlugin]);

	const selectedTab: TopLevelTabId = active;
	const effectivePluginId = missingPlugin ? null : focusedPluginId;

	const hasDeepScrollTarget = Boolean(
		intentState.intent.scrollTo || intentState.intent.focusAgent || intentState.intent.openDrawer,
	);
	useEffect(() => {
		if (contentRef.current && !hasDeepScrollTarget) {
			contentRef.current.scrollTop = 0;
		}
	}, [selectedTab, effectivePluginId, hasDeepScrollTarget]);

	type NavEntry = {
		id: TopLevelTabId;
		label: string;
		icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
	};
	const navGroups: Array<{ label: string; items: readonly NavEntry[] }> = [
		{ label: "Classroom", items: CLASSROOM_SECTIONS },
		{ label: "System", items: SYSTEM_SECTIONS },
	];

	const activeTabLabel =
		[...CLASSROOM_SECTIONS, ...SYSTEM_SECTIONS].find((s) => s.id === selectedTab)?.label ?? "Settings";
	const activePluginName = activePlugin?.info.manifest?.name ?? activePlugin?.info.id ?? effectivePluginId;

	useEffect(() => {
		const authority = writeOrder.current;
		const apply = (nextRecord: UserSettings, nextFileAccessError: string | null) => {
			setRecord(nextRecord);
			setFileAccessError(nextFileAccessError);
		};
		authority.listeners.add(apply);
		return () => { authority.listeners.delete(apply); };
	}, [writeOrder]);

	useEffect(() => {
		const authority = writeOrder.current;
		const acknowledgedAtRead = authority.acknowledged;
		let alive = true;
		const applyLoaded = (loaded: UserSettings | null, nextFileAccessError: string | null = null) => {
			if (!alive) return;
			const unchanged = authority.acknowledged === acknowledgedAtRead;
			setRecord(unchanged ? loaded : authority.record ?? loaded);
			setFileAccessError(unchanged ? nextFileAccessError : authority.fileAccessError ?? null);
		};
		fetch("/api/settings")
			.then((r) => (r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`))))
			.then((body: { settings: UserSettings | null; fileAccessError?: string }) =>
				applyLoaded(body.settings ?? { version: CURRENT_SETTINGS_VERSION }, body.fileAccessError ?? null),
			)
			.catch(() => applyLoaded(null));
		return () => { alive = false; };
	}, [writeOrder]);

	const write = useCallback(
		async (
			section: "general" | "agent" | "models" | "appearance" | "graph" | "curricula" | "compaction" | "embeddings",
			body: object,
		): Promise<boolean> => {
			const ticket = ++writeOrder.current.issued;
			setError(null);
			try {
				const res = await fetch(`/api/settings/${section}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body),
				});
				if (!res.ok) {
					const detail = (await res.json().catch(() => ({}))) as { error?: string };
					if (ticket === writeOrder.current.issued) {
						setError(`${WRITE_SECTION_LABELS[section]}: ${detail.error ?? res.status}`);
					}
					return false;
				}
				const reply = (await res.json().catch(() => null)) as {
					settings?: UserSettings;
					fileAccessError?: string;
				} | null;
				const stored = reply?.settings;
				if (
					!stored ||
					typeof stored !== "object" ||
					Array.isArray(stored) ||
					stored.version !== 1 ||
					!stored[section] ||
					typeof stored[section] !== "object" ||
					Array.isArray(stored[section])
				) {
					if (ticket === writeOrder.current.issued) {
						setError(`${WRITE_SECTION_LABELS[section]}: Could not confirm saved settings. Your input has been kept.`);
					}
					return false;
				}
				if (ticket >= writeOrder.current.acknowledged) {
					writeOrder.current.acknowledged = ticket;
					writeOrder.current.record = stored;
					writeOrder.current.fileAccessError = reply?.fileAccessError ?? null;
					for (const apply of writeOrder.current.listeners) apply(stored, writeOrder.current.fileAccessError);
					onAppearanceChange(stored.appearance);
					onGeneralChange(stored.general);
				}
				flashSaved();
				notifySettingsSaved(section);
				return true;
			} catch (err) {
				if (ticket === writeOrder.current.issued) {
					setError(`${WRITE_SECTION_LABELS[section]}: ${err instanceof Error ? err.message : String(err)}`);
				}
				return false;
			}
		},
		[flashSaved, onAppearanceChange, onGeneralChange, writeOrder],
	);

	const effectiveDeveloperMode = record?.general?.developerMode ?? developerMode;
	const showRoomsDevNote = !effectiveDeveloperMode;

	const frame = (
		<div
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-label="Settings"
			data-testid="settings-dialog"
			style={
				{
					"--lh-ui-scale": "1",
					"--lh-ui-micro": "11.5px",
					"--lh-ui-meta": "12.5px",
					"--lh-ui-body": "13.5px",
					"--lh-ui-group": "15.5px",
					"--lh-chrome-micro-size": "11.5px",
					"--lh-chrome-meta-size": "12.5px",
					"--lh-chrome-item-size": "13.5px",
					"--lh-chrome-group-size": "15.5px",
				} as React.CSSProperties
			}
			className="settings-dialog-pop flex h-[min(660px,90dvh)] w-[960px] max-w-[95vw] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] text-[var(--chalk)] shadow-2xl sm:flex-row"
			onClick={(e) => e.stopPropagation()}
		>
			<nav
				aria-label="Settings sections"
				data-testid="settings-nav"
				className="flex min-h-0 shrink-0 flex-row items-center gap-1 overflow-x-auto border-b border-[var(--line)] bg-[var(--board-deep)] px-3 py-2 sm:w-56 sm:flex-col sm:items-stretch sm:gap-0.5 sm:overflow-y-auto sm:overflow-x-visible sm:border-b-0 sm:border-r sm:p-3"
			>
				<div className="hidden px-2.5 pb-1.5 pt-1 font-ui text-[length:var(--lh-ui-body)] font-semibold text-[var(--chalk)] sm:block">
					Settings
				</div>
				{navGroups.map((group, groupIndex) => (
					<div
						key={group.label}
						className={groupIndex > 0 ? "contents sm:mt-5 sm:block sm:space-y-0.5" : "contents sm:mt-1.5 sm:block sm:space-y-0.5"}
					>
						<div className="hidden px-2.5 pb-1 text-[length:var(--lh-ui-meta)] font-semibold tracking-normal text-[var(--dust)] sm:block">
							{group.label}
						</div>
						{group.items.map((s) => {
							const isCurrent = selectedTab === s.id;
							return (
								<button
									key={s.id}
									type="button"
									data-testid={`settings-nav-${s.id}`}
									aria-current={isCurrent ? "true" : "false"}
									className={cn(
										"flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left font-ui text-[length:var(--lh-ui-body)] transition-colors sm:w-full",
										isCurrent
											? "bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] font-semibold text-[var(--chalk)]"
											: "font-normal text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]",
									)}
									onClick={() => {
										setFocusedPluginId(null);
										setActive(s.id);
									}}
								>
									<s.icon aria-hidden="true" focusable="false" className="size-4 shrink-0" />
									<span className="min-w-0">{s.label}</span>
								</button>
							);
						})}
					</div>
				))}
			</nav>

			<div className="flex min-w-0 flex-1 flex-col">
				<header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--board-raised)] px-6">
					<div className="flex min-w-0 items-center gap-2">
						{effectivePluginId ? (
							<>
								<button
									type="button"
									data-testid="settings-plugin-back"
									onClick={() => setFocusedPluginId(null)}
									className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 font-ui text-xs font-medium text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
								>
									<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
									<span>Rooms &amp; Extensions</span>
								</button>
								<span aria-hidden="true" className="font-ui text-sm text-[var(--dust-faint)]">/</span>
								<h2 className="lh-chrome-title truncate text-[20px] text-[var(--chalk)]">
									{activePluginName}
								</h2>
							</>
						) : (
							<h2 className="lh-chrome-title truncate text-[20px] text-[var(--chalk)]">
								{activeTabLabel}
							</h2>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<span
							role="status"
							aria-live="polite"
							data-testid="settings-saved-indicator"
							data-visible={savedVisible ? "true" : "false"}
							className={cn(
								"inline-flex min-w-[4.75rem] items-center justify-end gap-1 font-ui text-xs text-[var(--tick)] transition-opacity duration-[var(--lh-dur-micro)] motion-reduce:transition-none",
								savedVisible ? "opacity-100" : "pointer-events-none opacity-0",
							)}
						>
							<CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
							<span>Saved</span>
						</span>
						<Hint label="Close" binding="escape" side="left">
							<button
								type="button"
								aria-label="Close settings"
								data-testid="settings-close"
								className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
								onClick={onClose}
							>
								<XIcon className="size-4" aria-hidden="true" />
							</button>
						</Hint>
					</div>
				</header>

				<div
					ref={contentRef}
					className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
					data-testid="settings-content"
				>
					{error && !effectivePluginId && selectedTab !== "rooms" && (
						<p
							role="alert"
							className="m-4 rounded-xl border border-[color-mix(in_oklab,var(--miss)_40%,transparent)] px-3 py-2 text-xs text-[var(--miss)]"
							data-testid="settings-error"
						>
							{error}
						</p>
					)}
					{selectedTab === "rooms" && effectivePluginId ? (
						activePlugin ? (
							<PluginSettingsPage
								hideTitle
								key={`${activePlugin.info.id}/${activePlugin.info.revision}`}
								plugin={activePlugin}
							/>
						) : (
							<p role="status" className="px-6 py-5 text-xs text-[var(--dust)]">
								Loading plugins…
							</p>
						)
					) : selectedTab === "rooms" ? (
						<div data-testid="section-rooms" className="divide-y divide-[var(--line)]">
							<PluginsSection
								hideTitle
								origin="core"
								developerMode={effectiveDeveloperMode}
								onOpenSettings={(pluginId) => setFocusedPluginId(pluginId)}
							/>
							<PluginsSection
								origin="community"
								developerMode={effectiveDeveloperMode}
								onOpenSettings={(pluginId) => setFocusedPluginId(pluginId)}
							/>
							{showRoomsDevNote && (
								<div className="px-6 py-4">
									<SettingsCrossLinks testid="rooms-dev-mode-note" className="border-t-0 pt-0">
										<SettingsCrossLink onClick={() => navigateInDialog("general")}>
											Turn on Developer mode in General for experimental rooms and community plugins
										</SettingsCrossLink>
									</SettingsCrossLinks>
								</div>
							)}
						</div>
					) : record === undefined ? (
						<p className="px-6 py-5 text-xs text-[var(--dust)]">Loading settings…</p>
					) : record === null ? (
						<p className="px-6 py-5 text-xs text-[var(--dust)]">
							Settings could not be loaded — refresh to retry.
						</p>
					) : (
						<div>
							{selectedTab === "general" && (
								<SettingsSection title="General" hideTitle testid="section-general">
									<UpdateSettings
										autoUpdate={record.general?.autoUpdate ?? true}
										onAutoUpdateChange={(on) =>
											void write("general", { ...record.general, autoUpdate: on })
										}
									/>
									<SettingsRow
										label="Auto-name new sessions"
										hint="Uses your Fast helpers model once after the first reply to give new rooms a short title"
										testid="row-auto-title"
									>
										<Toggle
											checked={record.general?.autoTitle ?? true}
											label="Auto-name new sessions"
											onChange={(on) =>
												void write("general", { ...record.general, autoTitle: on })
											}
										/>
									</SettingsRow>
									<SettingsRow
										label="Show teacher's thought process"
										hint="Keep a quiet collapsed “Thought it through” fold on settled turns (never reveals spoilers)"
										testid="row-show-teacher-thinking"
									>
										<Toggle
											checked={record.general?.showTeacherThinking ?? true}
											label="Show teacher's thought process"
											onChange={(on) =>
												void write("general", { ...record.general, showTeacherThinking: on })
											}
										/>
									</SettingsRow>
									<SettingsRow
										label="Developer mode"
										hint="Show turn traces, model reasoning, experimental rooms, community plugins, and power-user shortcuts"
										testid="row-show-dev-stands"
									>
										<Toggle
											checked={record.general?.developerMode ?? false}
											label="Enable developer mode"
											onChange={(on) =>
												void write("general", { ...record.general, developerMode: on })
											}
										/>
									</SettingsRow>
								</SettingsSection>
							)}
							{selectedTab === "keys" && (
								<SettingsSection title="Providers" hideTitle testid="section-keys">
									<KeysSection initialRow={initialRow ?? undefined} />
								</SettingsSection>
							)}
							{selectedTab === "agent" && (
								<SettingsSection title="Teacher" hideTitle testid="section-agent">
									<AgentSection
										agent={record.agent}
										fileAccessError={fileAccessError}
										models={record.models}
										graph={record.graph}
										compaction={record.compaction}
										developerMode={effectiveDeveloperMode}
										navigationIntent={intentState.intent}
										navigationTick={intentState.tick}
										onModelsChange={(next: ModelsSettings) => void write("models", next)}
										onSectionChange={(next: AgentSettings) => write("agent", next)}
										onGraphChange={(next: GraphSettings) => write("graph", next)}
										onCompactionChange={(next: CompactionSettings) => write("compaction", next)}
									/>
								</SettingsSection>
							)}
							{selectedTab === "appearance" && (
								<SettingsSection title="Appearance" hideTitle testid="section-appearance">
									<AppearanceSection
										appearance={record.appearance}
										onSectionChange={(next: AppearanceSettings) => write("appearance", next)}
									/>
								</SettingsSection>
							)}
							{selectedTab === "curricula" && (
								<SettingsSection title="Curricula" hideTitle testid="section-curricula">
									<CurriculaSection
										curricula={record.curricula}
										models={record.models}
										onSectionChange={(next: CurriculaSettings) => write("curricula", next)}
										onOpenTeacherPrompts={() =>
											navigateInDialog("agent", {
												openDrawer: "prompts",
												focusAgent: "curriculum-architect",
											})
										}
										onOpenSemanticSearch={() =>
											navigateInDialog("graph", { scrollTo: "embeddings-section" })
										}
									/>
								</SettingsSection>
							)}
							{selectedTab === "graph" && (
								<SettingsSection title="Your Sky" hideTitle testid="section-graph">
									<GraphSection
										graph={record.graph}
										agent={record.agent}
										embeddings={record.embeddings}
										scrollTo={intentState.intent.scrollTo}
										scrollTick={intentState.tick}
										onSectionChange={(next: GraphSettings) => write("graph", next)}
										onAgentChange={(next: AgentSettings) => write("agent", next)}
										onEmbeddingsChange={(next: EmbeddingSettings) => write("embeddings", next)}
									/>
								</SettingsSection>
							)}
							{selectedTab === "keyboard" && (
								<SettingsSection title="Keyboard" hideTitle testid="section-keyboard">
									<KeyboardSection
										developerMode={effectiveDeveloperMode}
										onOpenGeneral={() => navigateInDialog("general")}
									/>
								</SettingsSection>
							)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
	return renderFrame ? renderFrame(frame) : frame;
}
