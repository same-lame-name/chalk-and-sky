"use client";

/**
 * The auto-update banner (Wave C, owner 2026-10-10: silent download +
 * restart-banner UX). The shell pushes "lh:update-status" once a staged
 * update exists (electron/main.cjs update-downloaded). Snapshot retrieval
 * also covers a late load. The card offers Restart alongside Settings.
 * Browser builds have no window.lh and never see a push: renders null.
 *
 * Dismissing hides this version for the mounted window only; the update
 * still installs on quit (autoInstallOnAppQuit) or via Settings.
 */

import { useState } from "react";
import { XIcon } from "lucide-react";
import { useUpdateState } from "@/components/settings/update-settings.tsx";

export default function UpdateBanner() {
	const { state: ready } = useUpdateState();
	const [dismissedVersion, setDismissedVersion] = useState<string | null>();
	if (ready?.status !== "downloaded" || ready.version === dismissedVersion) return null;
	return (
		<div
			data-testid="update-banner"
			className="fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-[var(--chalk)] shadow-lg"
		>
			<div className="text-sm">
				<span className="font-medium">{ready.version ? `Version ${ready.version} is ready` : "An update is ready"}</span>
				<span className="text-[var(--dust)]"> — restart to finish installing.</span>
			</div>
			<button
				type="button"
				onClick={() => window.lh?.installUpdate?.()}
				className="cursor-pointer rounded-md bg-[var(--ink-wash)] px-3 py-1.5 text-sm font-medium text-[var(--ink)] transition-colors hover:opacity-90"
			>
				Restart
			</button>
			<button
				type="button"
				aria-label="Dismiss update notification"
				onClick={() => setDismissedVersion(ready.version)}
				className="cursor-pointer rounded-md p-1.5 text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
			>
				<XIcon className="size-4" aria-hidden="true" />
			</button>
		</div>
	);
}
