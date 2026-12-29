"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	ANTIGRAVITY_PERMISSION_MODES,
	DEFAULT_ANTIGRAVITY_PERMISSION_MODE,
	type AntigravityPermissionMode,
	type AntigravityStatus,
	type UserSettings,
} from "@/src/core";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { RefreshActionButton } from "./refresh-models-button";
import { SETTINGS_CONTROL_WIDTH_LG, ThinSelect, Toggle } from "./controls";

const PERMISSION_MODE_LABELS: Record<AntigravityPermissionMode, string> = {
	safe_prompt: "Safe + Prompt (default)",
	prompt_native: "Prompt on Native",
	turbo: "Turbo (Skip Permissions)",
};

const PERMISSION_MODE_HINTS: Record<AntigravityPermissionMode, string> = {
	safe_prompt: "Auto-allows Chalk & Sky MCP tools and safe read-only file/dir checks; asks before shell commands or writes.",
	prompt_native: "Auto-allows Chalk & Sky MCP tools only; asks before every native file, search, or shell tool.",
	turbo: "Auto-allows all ACP native tools without confirmation prompts.",
};

export function antigravityStatusLabel(status: AntigravityStatus | null): string {
	switch (status?.state) {
		case "not-found": return "agy binary not found";
		case "ready": {
			const lead = status.version ? `Version ${status.version}` : "Connected";
			const withTier = status.tier ? `${lead} (${status.tier})` : lead;
			return `${withTier}, ${status.modelCount} model${status.modelCount === 1 ? "" : "s"} discovered`;
		}
		case "error": return status.error ? `Error: ${status.error}` : "ACP handshake failed";
		default: return "Status unavailable";
	}
}

export function AntigravityInstallationStatus() {
	const [enabled, setEnabled] = useState(false);
	const [permissionMode, setPermissionMode] = useState<AntigravityPermissionMode>(DEFAULT_ANTIGRAVITY_PERMISSION_MODE);
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<AntigravityStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [manualBusy, setManualBusy] = useState(false);
	const request = useRef<AbortController | null>(null);
	const settingsRead = useRef<AbortController | null>(null);
	const settingsWrite = useRef<AbortController | null>(null);

	const read = useCallback(async () => {
		settingsRead.current?.abort();
		const controller = new AbortController();
		settingsRead.current = controller;
		setLoaded(false);
		try {
			const response = await fetch("/api/settings", { cache: "no-store", signal: controller.signal });
			if (!response.ok) throw new Error("settings unavailable");
			const body = await response.json() as { settings: UserSettings | null };
			if (!controller.signal.aborted) {
				setEnabled(body.settings?.antigravity?.enabled === true);
				const rawMode = body.settings?.antigravity?.permissionMode;
				setPermissionMode(
					rawMode && (ANTIGRAVITY_PERMISSION_MODES as readonly string[]).includes(rawMode)
						? rawMode
						: DEFAULT_ANTIGRAVITY_PERMISSION_MODE,
				);
				setLoaded(true);
				setError(null);
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not load Antigravity settings.");
		}
	}, []);

	useEffect(() => {
		void read();
		return () => { settingsRead.current?.abort(); settingsWrite.current?.abort(); };
	}, [read]);

	useSettingsSaved((section) => {
		if (section === "antigravity") void read();
	});

	const save = async (nextEnabled: boolean, nextMode: AntigravityPermissionMode = permissionMode) => {
		const controller = new AbortController();
		settingsWrite.current = controller;
		settingsRead.current?.abort();
		setSaving(true);
		setError(null);
		try {
			const response = await fetch("/api/settings/antigravity", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ enabled: nextEnabled, permissionMode: nextMode }),
				signal: controller.signal,
			});
			if (!response.ok) throw new Error("settings write failed");
			const body = await response.json() as { settings: UserSettings };
			if (typeof body.settings?.antigravity?.enabled !== "boolean") throw new Error("invalid settings response");
			if (!controller.signal.aborted) {
				setEnabled(body.settings.antigravity.enabled);
				const savedMode = body.settings.antigravity.permissionMode;
				setPermissionMode(
					savedMode && (ANTIGRAVITY_PERMISSION_MODES as readonly string[]).includes(savedMode)
						? savedMode
						: DEFAULT_ANTIGRAVITY_PERMISSION_MODE,
				);
				notifySettingsSaved("antigravity");
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not save Antigravity settings.");
		} finally {
			if (!controller.signal.aborted) setSaving(false);
		}
	};

	const refresh = useCallback(async (forceRefresh = true) => {
		if (!enabled) return;
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		if (forceRefresh) setManualBusy(true);
		try {
			const response = await fetch(`/api/antigravity?refresh=${forceRefresh ? "1" : "0"}`, {
				cache: "no-store",
				signal: controller.signal,
				headers: { "x-learnharness-antigravity": "1" },
			});
			if (!response.ok) throw new Error("status unavailable");
			const value = await response.json() as AntigravityStatus;
			if (!["not-found", "ready", "error"].includes(value.state)) throw new Error("invalid status");
			if (!controller.signal.aborted) setStatus(value);
		} catch {
			if (!controller.signal.aborted && status === null) setStatus(null);
		} finally {
			if (!controller.signal.aborted) {
				setBusy(false);
				if (forceRefresh) setManualBusy(false);
			}
		}
	}, [enabled]);

	useEffect(() => {
		if (enabled) void refresh(false);
		else { request.current?.abort(); setStatus(null); setBusy(false); setManualBusy(false); }
		return () => request.current?.abort();
	}, [enabled, refresh]);

	const isReady = status?.state === "ready";
	const statusTone = isReady
		? "text-[var(--tick)]"
		: status?.state === "not-found" || status?.state === "error"
			? "text-[var(--miss)]"
			: "text-[var(--dust)]";

	return <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3.5" data-testid="antigravity-installation">
		<div className="flex items-center justify-between gap-4">
			<span className="font-ui text-sm font-medium text-foreground">Antigravity (ACP)</span>
			<Toggle label="Antigravity (ACP)" checked={enabled} disabled={!loaded || saving} onChange={(next) => void save(next, permissionMode)} />
		</div>
		{error && <p role="alert" className="text-xs text-error">{error}</p>}
		{enabled && <div className="space-y-3 border-t border-[var(--line)] pt-3">
			<div className="flex items-center justify-between gap-3">
				<span
					role="status"
					className={`min-w-0 flex-1 truncate font-ui text-xs transition-opacity duration-150 ${statusTone} ${busy && status ? "opacity-60" : ""}`}
				>
					{status ? antigravityStatusLabel(status) : busy ? "Checking installation…" : "Status unavailable"}
				</span>
				<RefreshActionButton
					refreshing={manualBusy}
					disabled={busy && !manualBusy}
					failed={!isReady}
					idleLabel={isReady ? "Refresh models" : "Check again"}
					busyLabel={isReady ? "Refreshing…" : "Checking…"}
					doneLabel={isReady ? "Models updated" : "Connected"}
					onRefresh={() => void refresh(true)}
					testId="antigravity-check-again"
				/>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
				<div className="min-w-0 flex-1">
					<div className="font-ui text-xs text-[var(--chalk)]">Native tool permissions</div>
					<p className="mt-0.5 text-xs leading-snug text-[var(--dust)]">{PERMISSION_MODE_HINTS[permissionMode]}</p>
				</div>
				<ThinSelect
					value={permissionMode}
					ariaLabel="Antigravity native tool permission mode"
					testid="antigravity-permission-mode"
					disabled={!loaded || saving}
					className={SETTINGS_CONTROL_WIDTH_LG}
					onChange={(next) => void save(enabled, next as AntigravityPermissionMode)}
				>
					{ANTIGRAVITY_PERMISSION_MODES.map((mode) => (
						<option key={mode} value={mode}>{PERMISSION_MODE_LABELS[mode]}</option>
					))}
				</ThinSelect>
			</div>
			<p className="text-xs leading-relaxed text-[var(--dust)]"><strong className="font-medium text-[var(--chalk-soft)]">Authenticate the agy CLI in your shell, then pick any discovered Antigravity model.</strong> Models and thinking levels are discovered dynamically from your local <code className="font-mono text-[var(--chalk-soft)]">agy acp</code> binary.</p>
		</div>}
	</div>;
}
