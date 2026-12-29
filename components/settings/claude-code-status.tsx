"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLinkIcon } from "lucide-react";
import { CLAUDE_CODE_MINIMUM_VERSION, type ClaudeCodeStatus, type UserSettings } from "@/src/core";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { RefreshActionButton } from "./refresh-models-button";
import { Toggle } from "./controls";

export function claudeCodeStatusLabel(status: ClaudeCodeStatus | null): string {
	switch (status?.state) {
		case "not-found": return "Not found";
		case "meets-minimum": return `Version ${status.version} (meets minimum)`;
		case "update-required": return `Version ${status.version} — update required`;
		default: return "Version could not be checked";
	}
}

export function ClaudeCodeInstallationStatus() {
	const [enabled, setEnabled] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<ClaudeCodeStatus | null>(null);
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
				setEnabled(body.settings?.claudeCode?.enabled === true);
				setLoaded(true);
				setError(null);
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not load Claude Code settings.");
		}
	}, []);
	useEffect(() => {
		void read();
		return () => { settingsRead.current?.abort(); settingsWrite.current?.abort(); };
	}, [read]);
	useSettingsSaved((section) => { if (section === "claudeCode") void read(); });

	const save = async (next: boolean) => {
		const controller = new AbortController();
		settingsWrite.current = controller;
		settingsRead.current?.abort();
		setSaving(true);
		setError(null);
		try {
			const response = await fetch("/api/settings/claudeCode", { method: "PUT", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ enabled: next }), signal: controller.signal });
			if (!response.ok) throw new Error("settings write failed");
			const body = await response.json() as { settings: UserSettings };
			if (typeof body.settings?.claudeCode?.enabled !== "boolean") throw new Error("invalid settings response");
			if (!controller.signal.aborted) {
				setEnabled(body.settings.claudeCode.enabled);
				notifySettingsSaved("claudeCode");
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not save Claude Code settings.");
		} finally {
			if (!controller.signal.aborted) setSaving(false);
		}
	};

	const refresh = useCallback(async (manual = false) => {
		if (!enabled) return;
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		if (manual) setManualBusy(true);
		try {
			const response = await fetch("/api/claude-code", { cache: "no-store", signal: controller.signal, headers: { "x-learnharness-claude-code": "1" } });
			if (!response.ok) throw new Error("status unavailable");
			const value = await response.json() as ClaudeCodeStatus;
			if (!["not-found", "meets-minimum", "update-required", "version-unchecked"].includes(value.state)
				|| value.minimumVersion !== CLAUDE_CODE_MINIMUM_VERSION
				|| (value.version !== null && (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)))) throw new Error("invalid status");
			if (!controller.signal.aborted) setStatus(value);
		} catch {
			if (!controller.signal.aborted) setStatus(null);
		} finally {
			if (!controller.signal.aborted) {
				setBusy(false);
				if (manual) setManualBusy(false);
			}
		}
	}, [enabled]);
	useEffect(() => {
		if (enabled) void refresh(false);
		else { request.current?.abort(); setStatus(null); setBusy(false); setManualBusy(false); }
		return () => request.current?.abort();
	}, [enabled, refresh]);

	const isReady = status?.state === "meets-minimum";
	const statusTone = isReady
		? "text-[var(--tick)]"
		: status?.state === "not-found" || status?.state === "update-required"
			? "text-[var(--miss)]"
			: "text-[var(--dust)]";

	return <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3.5" data-testid="claude-code-installation">
		<div className="flex items-center justify-between gap-4">
			<span className="font-ui text-sm font-medium text-foreground">Claude Code</span>
			<Toggle label="Claude Code" checked={enabled} disabled={!loaded || saving} onChange={(next) => void save(next)} />
		</div>
		{error && <p role="alert" className="text-xs text-error">{error}</p>}
		{enabled && <div className="space-y-2.5 border-t border-[var(--line)] pt-3">
			<div className="flex items-center justify-between gap-3">
				<span
					role="status"
					className={`min-w-0 flex-1 truncate font-ui text-xs transition-opacity duration-150 ${statusTone} ${busy && status ? "opacity-60" : ""}`}
				>
					{status ? claudeCodeStatusLabel(status) : busy ? "Checking installation…" : "Version could not be checked"}
				</span>
				<RefreshActionButton
					refreshing={manualBusy}
					disabled={busy && !manualBusy}
					failed={!isReady}
					idleLabel="Check again"
					busyLabel="Checking…"
					doneLabel="Verified"
					onRefresh={() => void refresh(true)}
					testId="claude-code-check-again"
				/>
			</div>
			<p className="text-xs leading-relaxed text-[var(--dust)]"><strong className="font-medium text-[var(--chalk-soft)]">Install and authenticate Claude Code in your terminal, then select a Claude Code model here.</strong> Chalk &amp; Sky starts it when needed—no background process required.</p>
			<p className="text-xs leading-relaxed text-[var(--dust)]">Checks installation/version only—not authentication, model access, or quota. Claude Code controls billing. Requires v{CLAUDE_CODE_MINIMUM_VERSION}+. <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground">Setup<ExternalLinkIcon aria-hidden="true" className="size-3" /></a></p>
			<p className="text-xs leading-relaxed text-[var(--dust)]">Verify AI claims independently—they may be inaccurate, incomplete, misleading, or outdated.</p>
		</div>}
	</div>;
}
