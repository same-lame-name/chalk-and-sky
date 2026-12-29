"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, FolderIcon, FolderPlusIcon, PlusIcon, XIcon } from "lucide-react";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import type { SourceFolder } from "@/src/core";

/** Flatten nested Notebooks into display order with tree depth (alphabetical per level). */
export function flattenNotebookOptions(
	folders: readonly SourceFolder[],
	parentId: string | null = null,
	depth = 0,
	seen = new Set<string>(),
): Array<{ folder: SourceFolder; depth: number }> {
	const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	const children = folders
		.filter((f) => f.parentId === parentId && !seen.has(f.id))
		.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
	const out: Array<{ folder: SourceFolder; depth: number }> = [];
	for (const child of children) {
		seen.add(child.id);
		out.push({ folder: child, depth });
		out.push(...flattenNotebookOptions(folders, child.id, depth + 1, seen));
	}
	return out;
}

/** Shared inline bordered Notebook creation/rename input with Enter/Esc hints. */
export function NotebookInlineInput({
	initialValue = "",
	placeholder = VOICE.notebooks.newPlaceholder,
	ariaLabel,
	testId,
	onSubmit,
	onCancel,
	className,
}: {
	initialValue?: string;
	placeholder?: string;
	ariaLabel: string;
	testId: string;
	onSubmit: (name: string) => void;
	onCancel: () => void;
	className?: string;
}) {
	const [draft, setDraft] = useState(initialValue);
	const interactions = useOptionalInteractionLayers();
	const inputRef = useRef<HTMLInputElement>(null);
	const doneRef = useRef(false);
	useEffect(() => {
		const el = inputRef.current;
		if (el) {
			el.focus();
			if (initialValue) el.select();
		}
	}, [initialValue]);
	const confirm = () => {
		if (doneRef.current) return;
		const trimmed = draft.trim();
		if (!trimmed) {
			doneRef.current = true;
			onCancel();
			return;
		}
		doneRef.current = true;
		onSubmit(trimmed);
	};
	return (
		<div
			className={cn(
				"mb-2 rounded-xl border border-[color-mix(in_oklab,var(--ink)_55%,var(--line))] bg-[var(--board)] p-2",
				className,
			)}
		>
			<div className="flex items-center gap-1.5">
				<FolderPlusIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />
				<input
					ref={inputRef}
					value={draft}
					placeholder={placeholder}
					aria-label={ariaLabel}
					data-testid={testId}
					spellCheck={false}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => {
						if (initialValue.trim().length > 0) confirm();
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							e.stopPropagation();
							confirm();
						} else if (e.key === "Escape") {
							if (interactions && !interactions.isElementEligible(e.currentTarget)) return;
							interactions?.claimEscape(e);
							e.preventDefault();
							e.stopPropagation();
							doneRef.current = true;
							onCancel();
						}
					}}
					className="min-w-0 flex-1 bg-transparent font-ui text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)]"
				/>
				<button
					type="button"
					aria-label="Save notebook"
					onMouseDown={(e) => e.preventDefault()}
					onClick={confirm}
					className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-[var(--ink-wash)] text-[var(--ink)] transition-colors hover:bg-[var(--ink)] hover:text-[var(--on-ink)]"
				>
					<CheckIcon aria-hidden="true" className="size-3.5" />
				</button>
				<button
					type="button"
					aria-label="Cancel notebook"
					onMouseDown={(e) => e.preventDefault()}
					onClick={() => {
						doneRef.current = true;
						onCancel();
					}}
					className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
				>
					<XIcon aria-hidden="true" className="size-3.5" />
				</button>
			</div>
			<div className="mt-1 pl-5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust-faint)]">Enter to save · Esc to cancel</div>
		</div>
	);
}

/** Shared Notebook picker list used identically across Lessons/Practice menus
 *  and Sky import staging — always offering `+ New notebook…` inline. */
export function NotebookPicker({
	folders,
	selectedFolderId,
	onSelect,
	showLooseOption = false,
	looseLabel = VOICE.notebooks.looseLessons,
	checkLooseWhenSelected = true,
	onRequestCreate,
	onCreateNotebook,
	itemTestIdPrefix = "notebook-pick-",
	looseTestId = "notebook-pick-loose",
	newTestId = "notebook-pick-new",
	className,
}: {
	folders: readonly SourceFolder[];
	selectedFolderId: string | null;
	onSelect: (folderId: string | null) => void;
	showLooseOption?: boolean;
	looseLabel?: string;
	checkLooseWhenSelected?: boolean;
	onRequestCreate?: () => void;
	onCreateNotebook?: (name: string) => Promise<string | void>;
	itemTestIdPrefix?: string;
	looseTestId?: string;
	newTestId?: string;
	className?: string;
}) {
	const [creating, setCreating] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const folderOptions = useMemo(() => flattenNotebookOptions(folders), [folders]);

	const handleInlineSubmit = async (name: string) => {
		if (!onCreateNotebook || busy) return;
		setBusy(true);
		setError(null);
		try {
			const createdId = await onCreateNotebook(name);
			setCreating(false);
			if (typeof createdId === "string" && createdId) onSelect(createdId);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not create notebook.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div
			className={cn(
				"my-0.5 max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-[var(--line)]/70 bg-[var(--board)] p-1 font-ui text-xs",
				className,
			)}
		>
			{showLooseOption && (
				<button
					type="button"
					data-testid={looseTestId}
					onClick={() => onSelect(null)}
					className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
				>
					<span className="min-w-0 flex-1 truncate">{looseLabel}</span>
					{checkLooseWhenSelected && selectedFolderId === null && (
						<CheckIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--ink)]" />
					)}
				</button>
			)}

			{folderOptions.map(({ folder, depth }) => {
				const isCurrent = selectedFolderId === folder.id;
				return (
					<button
						key={folder.id}
						type="button"
						data-testid={`${itemTestIdPrefix}${folder.id}`}
						style={{ paddingLeft: `${8 + depth * 12}px` }}
						onClick={() => onSelect(folder.id)}
						className="flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)]"
					>
						<FolderIcon
							aria-hidden="true"
							className={cn("size-3 shrink-0", isCurrent ? "text-[var(--ink)]" : "text-[var(--dust)]")}
						/>
						<span className="min-w-0 flex-1 truncate">{folder.name}</span>
						{isCurrent && <CheckIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--ink)]" />}
					</button>
				);
			})}

			{creating ? (
				<div className="pt-1">
					<NotebookInlineInput
						ariaLabel={VOICE.notebooks.newAction}
						testId="notebook-picker-create-input"
						className="mb-0"
						onSubmit={(name) => {
							void handleInlineSubmit(name);
						}}
						onCancel={() => {
							setCreating(false);
							setError(null);
						}}
					/>
					{error && (
						<p role="alert" className="px-1 pt-1 text-[length:var(--lh-ui-micro)] text-[var(--miss)]">
							{error}
						</p>
					)}
				</div>
			) : (
				(onRequestCreate || onCreateNotebook) && (
					<button
						type="button"
						data-testid={newTestId}
						onClick={() => {
							if (onRequestCreate) {
								onRequestCreate();
								return;
							}
							setError(null);
							setCreating(true);
						}}
						className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left font-medium text-[var(--ink)] transition-colors hover:bg-[var(--ink-wash)]"
					>
						<PlusIcon aria-hidden="true" className="size-3 shrink-0" />
						<span>{VOICE.notebooks.newAction}…</span>
					</button>
				)
			)}
		</div>
	);
}
