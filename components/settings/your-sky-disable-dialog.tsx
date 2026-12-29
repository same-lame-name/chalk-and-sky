"use client";

import { AlertTriangleIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";

export interface YourSkyDisableDialogProps {
	open: boolean;
	busy?: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}

/**
 * Warning confirmation dialog shown when switching `Your Sky` from ON -> OFF.
 * Hosted on `<HostDialog>` so nested inside `SettingsDialog`, `Esc` closes
 * strictly this child confirmation dialog without closing Settings.
 */
export function YourSkyDisableDialog({
	open,
	busy = false,
	onCancel,
	onConfirm,
}: YourSkyDisableDialogProps) {
	return (
		<HostDialog
			open={open}
			onClose={() => {
				if (busy) return "blocked";
				onCancel();
				return "closed";
			}}
			aria-labelledby="sky-disable-title"
			backdropProps={{ "data-testid": "sky-disable-dialog" }}
			frame={
				<div className="lh-no-drag w-full max-w-md rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] p-5 text-[var(--chalk)] shadow-2xl" />
			}
		>
			<div className="flex items-start gap-3">
				<span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-[var(--caution)]/35 bg-[color-mix(in_oklab,var(--caution)_14%,var(--board))] text-[var(--caution)]">
					<AlertTriangleIcon aria-hidden="true" className="size-4" />
				</span>
				<div className="min-w-0 flex-1">
					<h3
						id="sky-disable-title"
						className="font-ui text-base font-medium text-[var(--chalk)]"
					>
						Turn off Your Sky?
					</h3>
					<p className="mt-1.5 font-ui text-xs leading-relaxed text-[var(--chalk-soft)]">
						Your teacher will stop charting new ideas from lessons and won&apos;t recall what you&apos;ve already learned across sessions or curricula.
					</p>
					<p className="mt-2 font-ui text-xs leading-relaxed text-[var(--dust)]">
						Your existing stars stay safely saved — you can turn Your Sky back on anytime, or edit and remove individual stars individually.
					</p>
				</div>
			</div>
			<div className="mt-5 flex flex-wrap justify-end gap-2">
				<button
					type="button"
					disabled={busy}
					onClick={onCancel}
					data-testid="sky-disable-cancel"
					className="cursor-pointer rounded-lg border border-[var(--line-strong)] bg-[var(--board)] px-3.5 py-1.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] disabled:cursor-not-allowed disabled:opacity-50"
				>
					Keep Your Sky on
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={onConfirm}
					data-testid="sky-disable-confirm"
					className="cursor-pointer rounded-lg border border-[var(--caution)]/45 bg-[color-mix(in_oklab,var(--caution)_18%,var(--board))] px-3.5 py-1.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--caution)_28%,var(--board))] disabled:cursor-not-allowed disabled:opacity-50"
				>
					{busy ? "Turning off…" : "Turn off Your Sky"}
				</button>
			</div>
		</HostDialog>
	);
}
