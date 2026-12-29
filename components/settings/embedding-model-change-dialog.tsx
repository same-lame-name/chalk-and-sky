"use client";

import { HostDialog } from "@/components/host-dialog";

export interface EmbeddingModelChangeDialogProps {
	open: boolean;
	currentModelLabel: string;
	nextModelLabel: string;
	indexedCount: number;
	busy?: boolean;
	onCancel: () => void;
	onChangeOnly: () => void;
	onChangeAndRebuild: () => void;
}

/**
 * 3-way confirmation dialog shown when switching embedding provider/model
 * while existing vectors are indexed in `vector_embeddings`.
 * Hosted on `<HostDialog>` so nested inside `SettingsDialog`, `Esc` closes
 * strictly this child confirmation dialog.
 */
export function EmbeddingModelChangeDialog({
	open,
	currentModelLabel,
	nextModelLabel,
	indexedCount,
	busy = false,
	onCancel,
	onChangeOnly,
	onChangeAndRebuild,
}: EmbeddingModelChangeDialogProps) {
	return (
		<HostDialog
			open={open}
			onClose={() => {
				if (busy) return "blocked";
				onCancel();
				return "closed";
			}}
			aria-labelledby="embedding-model-change-title"
			backdropProps={{ "data-testid": "embedding-model-change-dialog" }}
			frame={
				<div className="lh-no-drag w-full max-w-md rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] p-5 text-[var(--chalk)] shadow-2xl" />
			}
		>
			<h3
				id="embedding-model-change-title"
				className="font-ui text-base font-medium text-[var(--chalk)]"
			>
				Switch embedding model?
			</h3>
			<p className="mt-2 font-ui text-xs leading-relaxed text-[var(--chalk-soft)]">
				You have{" "}
				<span className="font-medium tabular-nums text-[var(--chalk)]">
					{indexedCount} indexed {indexedCount === 1 ? "star" : "stars"}
				</span>{" "}
				built with{" "}
				<span className="font-code text-[length:var(--lh-ui-micro)] text-[var(--chalk)]">{currentModelLabel}</span>.
				Switching to{" "}
				<span className="font-code text-[length:var(--lh-ui-micro)] text-[var(--chalk)]">{nextModelLabel}</span>{" "}
				needs a quick index sync so meaning-based matches stay accurate.
			</p>
			<div className="mt-4 flex flex-wrap justify-end gap-2">
				<button
					type="button"
					disabled={busy}
					onClick={onCancel}
					data-testid="embedding-change-cancel"
					className="cursor-pointer rounded-lg border border-[var(--line)] px-3 py-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)] disabled:cursor-not-allowed disabled:opacity-50"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={onChangeOnly}
					data-testid="embedding-change-only"
					className="cursor-pointer rounded-lg border border-[var(--line-strong)] bg-[var(--board)] px-3 py-1.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] disabled:cursor-not-allowed disabled:opacity-50"
				>
					Change Model Only
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={onChangeAndRebuild}
					data-testid="embedding-change-rebuild"
					className="cursor-pointer rounded-lg bg-[var(--ink)] px-3.5 py-1.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
				>
					Change &amp; Rebuild Now
				</button>
			</div>
		</HostDialog>
	);
}
