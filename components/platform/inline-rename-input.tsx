"use client";

import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { CheckIcon, XIcon } from "lucide-react";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { cn } from "@/lib/utils";

export interface InlineRenameInputProps {
	initialValue: string;
	ariaLabel: string;
	placeholder?: string;
	testId?: string;
	/** Optional explicit save/cancel icon buttons (e.g., new-notebook creation); when false, Enter & blur commit cleanly. */
	showActionButtons?: boolean;
	error?: string | null;
	className?: string;
	inputClassName?: string;
	onCommit: (trimmedValue: string) => void | Promise<void>;
	onCancel: () => void;
}

/**
 * Unified inline rename primitive (`UI-WS1`).
 *
 * - Auto-focuses and selects all text on mount (`useLayoutEffect`).
 * - `Enter` and `blur` commit once (guarded by `inFlightRef` against double-submit).
 * - `Escape` claims `InteractionLayers.claimEscape(e)` so parent drawers/dialogs stay open.
 * - Empty trimmed values cancel cleanly instead of persisting blank titles.
 * - Cancel button uses `onMouseDown={(e) => e.preventDefault()}` so blur never races Cancel.
 */
export function InlineRenameInput({
	initialValue,
	ariaLabel,
	placeholder,
	testId,
	showActionButtons = false,
	error,
	className,
	inputClassName,
	onCommit,
	onCancel,
}: InlineRenameInputProps): ReactElement {
	const [draft, setDraft] = useState(initialValue);
	const interactions = useOptionalInteractionLayers();
	const inputRef = useRef<HTMLInputElement | null>(null);
	const cancelledRef = useRef(false);
	const inFlightRef = useRef(false);

	useLayoutEffect(() => {
		const el = inputRef.current;
		if (el) {
			el.focus();
			if (initialValue && typeof el.select === "function") el.select();
		}
	}, [initialValue]);

	const cancel = () => {
		if (cancelledRef.current || inFlightRef.current) return;
		cancelledRef.current = true;
		onCancel();
	};

	const commit = () => {
		if (cancelledRef.current || inFlightRef.current) return;
		const trimmed = draft.trim();
		if (!trimmed) {
			cancelledRef.current = true;
			onCancel();
			return;
		}
		inFlightRef.current = true;
		try {
			const result = onCommit(trimmed);
			if (result && typeof (result as Promise<void>).finally === "function") {
				void (result as Promise<void>).finally(() => {
					inFlightRef.current = false;
				});
			}
		} catch {
			inFlightRef.current = false;
		}
	};

	return (
		<div className={cn("min-w-0 w-full", className)}>
			<div className="flex min-w-0 items-center gap-1.5">
				<input
					ref={inputRef}
					value={draft}
					placeholder={placeholder}
					aria-label={ariaLabel}
					data-testid={testId}
					spellCheck={false}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => {
						if (!showActionButtons || initialValue.trim().length > 0) {
							commit();
						}
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							e.stopPropagation();
							commit();
						} else if (e.key === "Escape") {
							if (interactions && !interactions.isElementEligible(e.currentTarget)) return;
							interactions?.claimEscape(e);
							e.preventDefault();
							e.stopPropagation();
							cancel();
						}
					}}
					className={cn(
						"w-full min-w-0 truncate border-0 border-b border-[var(--line)] bg-transparent px-0 font-ui text-[length:var(--lh-ui-group)] leading-snug text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)]",
						inputClassName,
					)}
				/>
				{showActionButtons && (
					<>
						<button
							type="button"
							aria-label="Save"
							onMouseDown={(e) => e.preventDefault()}
							onClick={commit}
							className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-[var(--ink-wash)] text-[var(--ink)] transition-colors hover:bg-[var(--ink)] hover:text-[var(--on-ink)]"
						>
							<CheckIcon aria-hidden="true" className="size-3.5" />
						</button>
						<button
							type="button"
							aria-label="Cancel"
							onMouseDown={(e) => e.preventDefault()}
							onClick={cancel}
							className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
						>
							<XIcon aria-hidden="true" className="size-3.5" />
						</button>
					</>
				)}
			</div>
			{error && (
				<p role="alert" className="mt-1 font-ui text-xs text-[var(--miss)]">
					{error}
				</p>
			)}
		</div>
	);
}
