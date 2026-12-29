"use client";

import { useState } from "react";
import { FileIcon, FolderOpenIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CommitInput, type SettingsCommitResult } from "./controls.tsx";

export interface PathPickerControlProps {
	kind: "folder" | "file";
	value: string;
	placeholder?: string;
	/** Optional path-list separator (e.g. ";" on Windows, ":" on POSIX).
	 *  When provided, OS-picked paths append cleanly without clobbering existing entries. */
	multiSeparator?: string;
	ariaLabel: string;
	testid?: string;
	disabled?: boolean;
	className?: string;
	onCommit: (next: string) => SettingsCommitResult;
}

/** Pure helper: append a newly picked path to a delimited path list without duplicates. */
export function mergePickedPath(
	existing: string,
	picked: string,
	multiSeparator?: string,
): string {
	const clean = picked.trim();
	if (!clean) return existing;
	if (!multiSeparator) return clean;
	const entries = existing
		.split(multiSeparator)
		.map((part) => part.trim())
		.filter(Boolean);
	if (!entries.includes(clean)) entries.push(clean);
	return entries.join(multiSeparator);
}

/**
 * Shared path setting control (`ST5`): pairs a wide readable `<CommitInput />`
 * with Electron's native OS folder/file picker when running on desktop, and
 * degrades cleanly to a guided text input in browser environments.
 */
export function PathPickerControl({
	kind,
	value,
	placeholder,
	multiSeparator,
	ariaLabel,
	testid,
	disabled,
	className,
	onCommit,
}: PathPickerControlProps) {
	const [picking, setPicking] = useState(false);
	const desktopPicker =
		typeof window !== "undefined"
			? kind === "folder"
				? window.lh?.chooseAttachmentFolder
				: window.lh?.chooseAttachmentFile
			: undefined;

	const fallbackPlaceholder =
		placeholder ??
		(kind === "folder" ? "Type or paste a full folder path…" : "Type or paste a full file path…");

	const handleBrowse = async () => {
		if (!desktopPicker || disabled || picking) return;
		setPicking(true);
		try {
			const picked = await desktopPicker();
			if (picked && picked.trim()) {
				const next = mergePickedPath(value, picked, multiSeparator);
				await onCommit(next);
			}
		} catch {
			// Picker cancellation or IPC error stays non-fatal; existing value stays untouched.
		} finally {
			setPicking(false);
		}
	};

	return (
		<div className={cn("flex min-w-0 max-w-full flex-1 items-center justify-end gap-1.5 sm:flex-initial", className)}>
			<CommitInput
				value={value}
				placeholder={fallbackPlaceholder}
				ariaLabel={ariaLabel}
				testid={testid}
				disabled={disabled || picking}
				onCommit={onCommit}
				className="min-w-[200px] flex-1 sm:w-64 sm:flex-initial"
			/>
			{desktopPicker && (
				<button
					type="button"
					disabled={disabled || picking}
					data-testid={testid ? `${testid}-browse` : undefined}
					aria-label={kind === "folder" ? `Browse folder for ${ariaLabel}` : `Browse file for ${ariaLabel}`}
					onClick={() => void handleBrowse()}
					className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] disabled:cursor-not-allowed disabled:opacity-45"
				>
					{kind === "folder" ? (
						<FolderOpenIcon aria-hidden="true" className="size-3.5 text-[var(--dust)]" />
					) : (
						<FileIcon aria-hidden="true" className="size-3.5 text-[var(--dust)]" />
					)}
					<span>Browse…</span>
				</button>
			)}
		</div>
	);
}
