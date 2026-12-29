"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SettingsIcon } from "lucide-react";
import { SurfaceRegion, usePageSurfaceBoundary } from "./plugin-surfaces";
import { PluginMountPoint, usePlugins } from "@/components/plugins";
import { BrailleSpinner } from "@/components/braille-spinner";
import { TopBar } from "@/components/top-bar";
import { PluginTopBarActions } from "@/components/plugin-chrome";
import { usePluginShortcutPage } from "@/components/plugin-shortcuts";
import { Hint } from "@/components/ui/hint";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host";
import { Button } from "@/components/ui/button";
import { SidebarToggle } from "@/components/sidebar";
import { SideWorkPill } from "@/components/session-controls-popover";
import { BOARD_TITLE, BoardTitleBlock } from "@/components/board/board-header";
import { BOARD_DOCK_FLOOR, DOCK } from "@/components/board/layout";
import { COMPOSER_SHELL, Composer } from "@/components/composer";
import { DictationMicButton, DictationStatusPill, dictationFieldState, dictationSurfaceClass, joinDictation, useDictation } from "@/components/dictation";
import { cn } from "@/lib/utils";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useFileDropTarget } from "@/components/file-drop-context";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { normalizeSessionModeSpec, type SessionModeSpec } from "@/src/core";

interface PluginViewHeaderEventDetail {
	title: string;
	subtitle?: string;
	hideComposer?: boolean;
}

function SessionModeComposerLedge({ mode }: { mode: SessionModeSpec }) {
	const router = useRouter();
	const controller = useOptionalInteractionLayers();
	const inputRef = useRef<HTMLDivElement>(null);
	const [draft, setDraft] = useState("");
	const draftRef = useRef("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const updateDraft = useCallback((next: string) => {
		draftRef.current = next;
		setDraft(next);
	}, []);
	const dictation = useDictation({
		append: (t) => updateDraft(joinDictation(draftRef.current, t)),
	});
	const wasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			wasActiveRef.current = true;
		} else if (wasActiveRef.current) {
			wasActiveRef.current = false;
			if (isInteractionScopeEligible(inputRef.current, controller)) inputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	const submitPrompt = useCallback(async () => {
		const raw = draftRef.current.trim();
		if (!raw || busy) return;
		setBusy(true);
		setError("");
		try {
			const isUrl = /^https?:\/\//i.test(raw);
			const openingPrompt = isUrl && mode.urlLaunchPrompt
				? mode.urlLaunchPrompt.replace("{url}", raw)
				: raw;
			const title = isUrl
				? (mode.urlLaunchTitle ?? `${mode.label} Problem`)
				: (mode.textLaunchTitle ?? `${mode.label} ${mode.sessionNoun}`);
			const res = await fetch("/api/chats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title,
					kind: mode.id,
				}),
			});
			const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
			if (!res.ok || typeof data.id !== "string" || !data.id) {
				throw new Error(data.error || `Failed to create ${mode.label} session (HTTP ${res.status})`);
			}
			stashOpeningPrompt(data.id, openingPrompt);
			updateDraft("");
			const target = `/chat/${data.id}`;
			notifyNavigationPending(target);
			router.push(target);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}, [busy, mode, router, updateDraft]);

	const handleSend = useCallback(() => {
		if (dictation.active) {
			void dictation.finish().then(submitPrompt);
			return;
		}
		void submitPrompt();
	}, [dictation, submitPrompt]);

	const canSend = draft.trim().length > 0 || dictation.active;
	return (
		<div className={cn("shrink-0 bg-[var(--board)] pt-3", BOARD_DOCK_FLOOR)}>
			<div className={DOCK}>
				<div className="mb-2 flex justify-center empty:hidden">
					<DictationStatusPill dictation={dictation} />
				</div>
				{error && (
					<p role="alert" className="mb-2 text-sm text-[var(--miss)]">
						{error}
					</p>
				)}
				<div
					data-attachment-composer=""
					data-dictation-state={dictationFieldState(dictation)}
					className={cn(COMPOSER_SHELL, dictationSurfaceClass(dictation))}
				>
					<Composer
						busy={busy}
						value={draft}
						onChange={(next) => {
							dictation.clearOutcome?.();
							updateDraft(next);
						}}
						onSend={handleSend}
						onStop={() => {}}
						canSend={canSend}
						inputRef={inputRef}
						onEscape={dictation.active ? dictation.cancel : undefined}
						fileInsertion={false}
						attachmentDisabledReason={mode.attachmentDisabledReason ?? `${mode.label} sessions don't accept file attachments.`}
						dictationSlot={<DictationMicButton dictation={dictation} />}
						showHolder
						placeholder={mode.placeholder ?? `Start a ${mode.label} ${mode.sessionNoun}…`}
					/>
				</div>
			</div>
		</div>
	);
}

export function PluginViewScreen({ pluginId, viewId }: { pluginId: string; viewId: string }) {
	const { snapshot } = usePlugins();
	const { open } = useSettingsDialog();
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const viewPath = `/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(viewId)}`;
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === viewPath, viewKey: viewPath, bodyRef });
	const plugin = snapshot.plugins.find(item => item.info.id === pluginId);
	const view = plugin?.views.find(item => item.id === viewId);
	const loading = snapshot.loading || plugin?.phase === "loading";
	usePluginShortcutPage(viewPath, () => view && plugin?.info.enabled && pathname === viewPath
		? { surface: "plugin-view", pluginId, viewId } : undefined);
	const unavailable = !plugin ? "Plugin is not installed." : !plugin.info.enabled ? "This plugin is disabled." : "This plugin view is not available.";

	const sessionMode = useMemo(() => {
		const decl = plugin?.info.manifest?.sessionMode;
		if (!decl || !plugin?.info.enabled) return null;
		return normalizeSessionModeSpec(plugin.info.id, plugin.info.manifest?.name ?? plugin.info.id, decl);
	}, [plugin]);
	const selfChrome = Boolean(
		sessionMode?.hostBoardChrome &&
		sessionMode.dashboardViewId === viewId &&
		view &&
		plugin?.info.enabled,
	);
	useFileDropTarget({
		active: pathname === viewPath,
		priority: 100,
		policy: "none",
		label: selfChrome && sessionMode ? `${sessionMode.label} sessions don't accept file attachments` : "Files can't be attached on this screen",
		rejectReason: selfChrome && sessionMode ? (sessionMode.attachmentDisabledReason ?? `${sessionMode.label} sessions don't accept file attachments.`) : "Files can't be attached on this screen.",
	});
	const defaultTitle = sessionMode?.label ?? view?.name ?? plugin?.info.manifest?.name ?? "Plugin";
	const [boardHeader, setBoardHeader] = useState<PluginViewHeaderEventDetail>({
		title: defaultTitle,
		subtitle: "",
		hideComposer: false,
	});
	useEffect(() => {
		setBoardHeader({ title: defaultTitle, subtitle: "", hideComposer: false });
	}, [defaultTitle, pluginId, viewId]);
	useEffect(() => {
		if (!selfChrome) return;
		const onHeader = (event: Event) => {
			const detail = (event as CustomEvent<PluginViewHeaderEventDetail>).detail;
			if (detail && typeof detail.title === "string") setBoardHeader(detail);
		};
		window.addEventListener("lh:plugin-view-header", onHeader);
		return () => window.removeEventListener("lh:plugin-view-header", onHeader);
	}, [selfChrome]);

	return <div className="relative flex h-dvh min-w-0 flex-col">
		<RoomArrivalCurtain label="Opening the room…" />
		{selfChrome ? (
			<>
				<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />
				<header className="relative z-10 flex shrink-0 items-start justify-between gap-4 border-b border-[var(--line)]/60 pb-3.5 pl-[var(--lh-nav-clearance)] pr-6 pt-4 max-[759px]:pl-4 lg:pr-10">
					<div className="flex min-w-0 items-start gap-3">
						<div className="lh-no-drag flex shrink-0 items-center pt-1 min-[760px]:hidden">
							<SidebarToggle />
							<span aria-hidden="true" className="w-[3.75rem] shrink-0" />
						</div>
						<BoardTitleBlock
							title={<h1 className={BOARD_TITLE}>{boardHeader.title}</h1>}
							phase={boardHeader.subtitle || undefined}
						/>
					</div>
					<div className="flex shrink-0 items-center gap-2 pt-0.5">
						<SideWorkPill />
					</div>
				</header>
			</>
		) : (
			<TopBar>
				<h1 data-plugin-chrome-title className="min-w-0 truncate font-title text-2xl tracking-tight">{view?.name ?? plugin?.info.manifest?.name ?? "Plugin"}</h1>
				<div className="min-w-4 flex-1" aria-hidden="true" />
				<PluginTopBarActions context={{ placement: "top-bar", surface: "plugin-view", pluginId, viewId }} />
				<Hint label="Plugin settings" side="bottom">
					<Button variant="ghost" size="icon" aria-label="Plugin settings" className="shrink-0" onClick={() => open(`plugin:${pluginId}`)}><SettingsIcon className="size-4" /></Button>
				</Hint>
			</TopBar>
		)}
		<div ref={bodyRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
			<div
				data-host-chrome={selfChrome ? "true" : undefined}
				data-plugin-view-scroll=""
				className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${selfChrome ? "overflow-hidden bg-[var(--board)]" : "overflow-y-auto"}`}
			>
				{snapshot.error && <p role="alert" className="px-5 py-3 text-xs text-destructive">{snapshot.error}</p>}
				{plugin?.error && <p role="alert" className="px-5 py-3 text-xs text-destructive">{plugin.error}</p>}
				{loading ? (
					<div role="status" className="flex items-center gap-2 px-5 py-4 text-xs text-muted-foreground">
						<BrailleSpinner decorative className="text-[var(--ink)]" />
						<span>Loading plugin…</span>
					</div>
				)
					: view && plugin?.info.enabled ? <PluginMountPoint key={`${pluginId}/${viewId}/${plugin.info.revision}`} pluginId={pluginId} mount={view.mount} label={view.name} />
						: <div className="px-5 py-4 text-sm text-muted-foreground"><p>{unavailable}</p><Link href="/" className="mt-3 inline-block underline">Back to home</Link></div>}
			</div>
			{selfChrome && sessionMode && !boardHeader.hideComposer && <SessionModeComposerLedge mode={sessionMode} />}
			<SurfaceRegion target={surfaceTarget} />
		</div>
	</div>;
}
