"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { HostDialog } from "@/components/host-dialog";
import type { CloseOutcome } from "@/components/interaction-layers";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PromptText } from "./prompt-text";

export type PromptSaveOutcome = "saved" | "save-failed" | "activation-failed";
export type PromptDeleteOutcome = "deleted" | "delete-failed" | "settings-busy";

export function PromptSegmentDialog({ name, source, override, mode, returnFocusFallback, onSave, onDelete, onClose }: {
	name: string;
	returnFocusFallback: HTMLElement | null;
	source: string;
	override: string | null;
	mode: "view" | "edit";
	onSave: (text: string, writeText: boolean) => Promise<PromptSaveOutcome>;
	onDelete: () => Promise<PromptDeleteOutcome>;
	onClose: () => void;
}) {
	const editing = mode === "edit";
	const [savedText, setSavedText] = useState(override);
	const [text, setText] = useState(editing ? override ?? source : source);
	const [preview, setPreview] = useState(!editing);
	const [busy, setBusy] = useState<"save" | "delete" | null>(null);
	const pending = useRef(false);
	const [activationFailed, setActivationFailed] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const keepEditing = useRef<HTMLButtonElement>(null);
	const returningToDraft = useRef(false);
	const closeButton = useRef<HTMLButtonElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const titleId = useId();
	const nameId = useId();
	const dirty = editing && text !== (savedText ?? source);
	const title = !editing ? "View default" : savedText === null ? "Add override" : "Edit override";

	useLayoutEffect(() => {
		if (confirmDiscard) keepEditing.current?.focus();
		else if (returningToDraft.current) {
			returningToDraft.current = false;
			(preview ? closeButton.current : field.current)?.focus();
		}
	}, [confirmDiscard, preview]);

	function resumeEditing() {
		returningToDraft.current = true;
		setConfirmDiscard(false);
	}

	const finishClose = () => {
		onClose();
		if (returnFocusFallback && typeof requestAnimationFrame !== "undefined") {
			requestAnimationFrame(() => {
				if (document.activeElement === document.body) {
					returnFocusFallback.focus({ preventScroll: true });
				}
			});
		}
	};

	function requestClose(): CloseOutcome {
		if (pending.current) return "blocked";
		if (confirmDiscard) {
			resumeEditing();
			return "handled-without-close";
		}
		if (dirty) {
			setConfirmDiscard(true);
			return "handled-without-close";
		}
		finishClose();
		return "closed";
	}

	async function save() {
		if (pending.current || (!dirty && !activationFailed)) return;
		pending.current = true;
		setBusy("save");
		setError(null);
		try {
			const result = await onSave(text, dirty);
			if (result === "saved") onClose();
			else if (result === "activation-failed") {
				setSavedText(text);
				setActivationFailed(true);
				setError("Override saved, but it couldn't be put in use. Retry activation below.");
			} else {
				setError("Couldn't save the override. Your edits are still here.");
			}
		} finally {
			pending.current = false;
			setBusy(null);
		}
	}

	async function remove() {
		if (pending.current || savedText === null || dirty) return;
		pending.current = true;
		setBusy("delete");
		setError(null);
		try {
			const result = await onDelete();
			if (result === "deleted") onClose();
			else if (result === "settings-busy") {
				setError("Settings is still saving. Try deleting the override again after the save finishes.");
			} else {
				setError("Couldn't delete the override.");
			}
		} finally {
			pending.current = false;
			setBusy(null);
		}
	}

	return (
		<HostDialog
			open
			onClose={requestClose}
			aria-labelledby={titleId}
			aria-describedby={nameId}
			backdropVariant="frosted"
			frame={
				<div
					aria-busy={busy !== null}
					data-testid="prompt-segment-dialog"
					className="settings-dialog-pop mx-4 flex h-[720px] max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] font-ui text-[var(--chalk)] shadow-2xl"
				/>
			}
		>
			<header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-3.5">
				<div className="min-w-0">
					<h2 id={titleId} className="lh-chrome-title text-sm text-[var(--chalk)]">{title}</h2>
					<p id={nameId} className="mt-0.5 text-xs text-[var(--dust)]">{name}</p>
				</div>
				<div
					role="radiogroup"
					aria-label="Prompt display"
					className="inline-flex rounded-full bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] p-0.5 text-xs"
				>
					{([
						{ value: "markdown", label: "Markdown" },
						{ value: "preview", label: "Preview" },
					] as const).map((opt) => {
						const active = (opt.value === "preview") === preview;
						return (
							<button
								key={opt.value}
								type="button"
								role="radio"
								aria-checked={active}
								disabled={confirmDiscard}
								onClick={() => setPreview(opt.value === "preview")}
								className={cn(
									"cursor-pointer rounded-full px-3 py-1 font-ui transition-colors disabled:opacity-40",
									active
										? "bg-[var(--board)] font-medium text-[var(--chalk)] shadow-xs"
										: "text-[var(--dust)] hover:text-[var(--chalk)]",
								)}
							>
								{opt.label}
							</button>
						);
					})}
				</div>
			</header>
			<div className="flex min-h-0 flex-1 flex-col px-5 pt-4" inert={confirmDiscard}>
				<PromptText text={text} preview={preview} fieldRef={field} onChange={editing ? setText : undefined} busy={busy !== null} />
			</div>
			<footer className="flex shrink-0 flex-col gap-2 px-5 py-3.5">
				{error && <p role="alert" className="text-xs text-[var(--miss)]">{error}</p>}
				{confirmDiscard ? (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p role="status" className="text-xs text-[var(--chalk)]">Discard unsaved changes?</p>
						<div className="ml-auto flex gap-2">
							<Button ref={keepEditing} type="button" variant="outline" size="sm" onClick={resumeEditing}>Keep editing</Button>
							<Button type="button" variant="destructive" size="sm" onClick={onClose}>Discard changes</Button>
						</div>
					</div>
				) : (
					<div className="flex flex-wrap items-center justify-between gap-2">
						{editing && savedText !== null && (
							<button
								type="button"
								className="cursor-pointer rounded-lg border border-[var(--miss)]/45 bg-[var(--miss)]/10 px-3 py-1.5 text-xs text-[var(--miss)] transition-colors hover:bg-[var(--miss)]/20 disabled:cursor-not-allowed disabled:opacity-40"
								disabled={busy !== null || dirty}
								onClick={() => void remove()}
							>
								{busy === "delete" ? "Deleting…" : "Delete override"}
							</button>
						)}
						<div className="ml-auto flex gap-2">
							<Button ref={closeButton} type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={requestClose}>Close</Button>
							{editing && (
								<Button type="button" size="sm" disabled={busy !== null || (!dirty && !activationFailed)} onClick={() => void save()}>
									{busy === "save" ? "Saving…" : activationFailed && !dirty ? "Retry activation" : "Save and activate"}
								</Button>
							)}
						</div>
					</div>
				)}
			</footer>
		</HostDialog>
	);
}
