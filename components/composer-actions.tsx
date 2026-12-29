"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { XIcon } from "lucide-react";
import { KnowledgeConstellationIcon } from "@/components/room-rail";
import { ClassroomText } from "@/components/classroom-text";
import { cn } from "@/lib/utils";

export interface SelectedSkyPick {
	id: string;
	name: string;
	statement?: string;
}

/**
 * Removable upfront chips for propositions picked from the Sky.
 * Shared across Practice/Lesson drafts (centered under the threshold heading)
 * and Home (left-aligned above the composer ledge).
 */
export function SelectedSkyPicks({
	picks,
	onRemove,
	align = "start",
	maxVisible = 8,
	disabled = false,
	className,
}: {
	picks: readonly SelectedSkyPick[];
	onRemove?: (id: string) => void;
	align?: "center" | "start";
	maxVisible?: number;
	disabled?: boolean;
	className?: string;
}) {
	const [expanded, setExpanded] = useState(false);
	const listRef = useRef<HTMLUListElement>(null);

	useEffect(() => {
		if (picks.length <= maxVisible && expanded) {
			setExpanded(false);
		}
	}, [picks.length, maxVisible, expanded]);

	if (picks.length === 0) return null;

	const visible = expanded ? picks : picks.slice(0, maxVisible);
	const hiddenCount = picks.length - visible.length;

	const handleRemove = (id: string, index: number) => {
		if (disabled || !onRemove) return;
		const remaining = picks.length - 1;
		onRemove(id);
		if (typeof requestAnimationFrame !== "function") return;
		requestAnimationFrame(() => {
			if (remaining > 0 && listRef.current) {
				const buttons = listRef.current.querySelectorAll<HTMLButtonElement>('button[data-testid^="remove-sky-pick-"]');
				const target = buttons[Math.min(index, buttons.length - 1)];
				if (target) {
					target.focus();
					return;
				}
			}
			const pickerChip = document.querySelector<HTMLElement>('[data-testid="practice-props-chip"]');
			pickerChip?.focus();
		});
	};

	return (
		<ul
			ref={listRef}
			data-testid="selected-sky-picks"
			aria-label="Selected ideas from your sky"
			className={cn(
				"m-0 flex list-none flex-wrap items-center p-0",
				align === "center" ? "max-w-[42rem] justify-center gap-2" : "justify-start gap-1.5",
				className,
			)}
		>
			{visible.map((pick, index) => (
				<li key={pick.id} data-testid={`sky-pick-${pick.id}`} className="min-w-0 max-w-full">
					<span
						title={pick.statement || pick.name}
						className="inline-flex max-w-[22rem] items-center gap-1 rounded-full border border-[var(--ink)]/40 bg-[var(--ink-wash)] py-1 pl-3 pr-1.5 font-ui text-xs font-medium text-[var(--ink)]"
					>
						<span className="min-w-0 truncate"><ClassroomText variant="inline">{pick.name}</ClassroomText></span>
						{onRemove && (
							<button
								type="button"
								disabled={disabled}
								data-testid={`remove-sky-pick-${pick.id}`}
								aria-label={`Remove ${pick.name}`}
								onClick={() => handleRemove(pick.id, index)}
								className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--ink)] transition-colors hover:bg-[var(--ink)]/15 disabled:cursor-not-allowed disabled:opacity-40"
							>
								<XIcon aria-hidden="true" className="size-3" />
							</button>
						)}
					</span>
				</li>
			))}
			{hiddenCount > 0 && (
				<li>
					<button
						type="button"
						data-testid="sky-picks-toggle"
						onClick={() => setExpanded(true)}
						className="cursor-pointer rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2.5 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
					>
						+{hiddenCount} more
					</button>
				</li>
			)}
			{expanded && picks.length > maxVisible && (
				<li>
					<button
						type="button"
						data-testid="sky-picks-toggle"
						onClick={() => setExpanded(false)}
						className="cursor-pointer rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2.5 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
					>
						Show less
					</button>
				</li>
			)}
		</ul>
	);
}

/** Home and the draft share one wrapping action row. Picker controls lead;
 * setup is centered only when it is the sole action. */
export function ComposerActions({ picker, setup, dictation }: { picker?: ReactNode; setup?: ReactNode; dictation?: ReactNode }) {
	if (!picker && !setup && !dictation) return null;
	const leftAligned = Boolean(picker || dictation);
	return (
		<div
			data-testid="composer-actions"
			className={`pointer-events-auto mb-2 flex flex-wrap items-center gap-2 ${leftAligned ? "justify-start" : "justify-center"}`}
		>
			{picker}
			{dictation}
			{setup}
		</div>
	);
}

/** Count and Clear stay together if the setup action wraps onto another line.
 * These are node counts, even when a whole chain supplied the selection. */
export function NodePickerControl({ count, onOpen, onClear, disabled, triggerRef }: {
	count: number;
	onOpen?: () => void;
	onClear?: () => void;
	disabled?: boolean;
	triggerRef?: Ref<HTMLButtonElement>;
}) {
	return (
		<div className="flex items-center gap-1.5">
			<button
				type="button"
				data-testid="practice-props-chip"
				ref={triggerRef}
				disabled={disabled}
				onClick={onOpen}
				className={
					"inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 font-ui text-xs transition-colors " +
					(count > 0
						? "border-[var(--ink)]/50 bg-[var(--ink-wash)] font-medium text-[var(--ink)]"
						: "border-dashed border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--board)_80%,transparent)] text-[var(--dust)] hover:border-[var(--ink)] hover:text-[var(--chalk)]")
				}
			>
				<KnowledgeConstellationIcon className="size-3.5" />
				{count > 0 ? `${count} ${count === 1 ? "idea" : "ideas"} from your sky` : "Pick ideas from your sky"}
			</button>
			{count > 0 && (
				<button
					type="button"
					data-testid="practice-props-clear"
					disabled={disabled}
					onClick={onClear}
					className="cursor-pointer rounded-full px-2 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
				>
					Clear
				</button>
			)}
		</div>
	);
}
