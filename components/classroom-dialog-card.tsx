"use client";

import type { AriaRole, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

/**
 * CENTRALIZED CLASSROOM DIALOG CARD.
 *
 * Single source of truth for every confirmation / destructive dialog in Chalk & Sky
 * (`AbortTurnDialog`, `DeleteSessionDialog`, `DeleteSourceDialog`, `DeleteNodeDialog`).
 *
 * Enforces standardized geometry, typography (`lh-chrome-title text-lg` heading,
 * `font-ui text-sm leading-relaxed` body, `font-ui text-xs` footnotes), and footer
 * actions so no dialog drifts into ad-hoc local font sizes or spacing.
 *
 * Accepts React 19 native `ref` plus optional `role` / `aria-modal` so `<HostDialog frame={...}>`
 * can strip redundant inner dialog landmarks and bind `visualRef` directly without
 * producing nested `role="dialog"` elements.
 */
export function ClassroomDialogCard(props: {
	ref?: Ref<HTMLDivElement>;
	role?: AriaRole;
	"aria-modal"?: boolean | "true" | "false";
	title: string;
	titleTone?: "default" | "destructive";
	titleTestId?: string;
	dialogTestId: string;
	ariaLabel?: string;
	size?: "compact" | "default";
	children: ReactNode;
	footer: ReactNode;
}) {
	const {
		ref,
		title,
		titleTone = "default",
		titleTestId,
		dialogTestId,
		ariaLabel,
		size = "default",
		children,
		footer,
	} = props;
	// Honor explicit `role: undefined` injected by `<HostDialog frame={...}>` via cloneElement
	// without falling back to the standalone `"dialog"` default (avoids nested role="dialog").
	const role = "role" in props ? props.role : "dialog";
	const ariaModal = "aria-modal" in props ? props["aria-modal"] : "true";
	const isDialogRole = role === "dialog" || role === "alertdialog";
	return (
		<div
			ref={ref}
			role={role}
			aria-modal={isDialogRole ? ariaModal : undefined}
			aria-label={isDialogRole ? (ariaLabel ?? title.replace(/\?$/, "")) : undefined}
			data-testid={dialogTestId}
			onClick={(e) => e.stopPropagation()}
			className={cn(
				"settings-dialog-pop max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] p-5 text-[var(--chalk)] shadow-2xl",
				size === "compact" ? "mx-4 w-[26rem]" : "w-[30rem]",
			)}
		>
			<h2
				data-testid={titleTestId}
				className={cn(
					"lh-chrome-title text-lg leading-snug",
					titleTone === "destructive" ? "text-[var(--miss)]" : "text-[var(--chalk)]",
				)}
			>
				{title}
			</h2>
			<div className="mt-2 font-ui text-sm leading-relaxed text-[var(--dust)]">
				{children}
			</div>
			<div className="mt-5 flex items-center justify-end gap-2">
				{footer}
			</div>
		</div>
	);
}

/** Shared secondary cancel button for ClassroomDialogCard footers. */
export function DialogCancelButton({
	label = "Cancel",
	testId,
	disabled,
	onClick,
}: {
	label?: string;
	testId: string;
	disabled?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			data-testid={testId}
			onClick={onClick}
			disabled={disabled}
			className="h-9 cursor-pointer rounded-lg px-3.5 font-ui text-xs font-medium text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)] disabled:pointer-events-none disabled:opacity-40"
		>
			{label}
		</button>
	);
}

/** Shared primary confirm button for ClassroomDialogCard footers. */
export function DialogConfirmButton({
	label,
	tone = "destructive",
	testId,
	disabled,
	onClick,
}: {
	label: string;
	tone?: "destructive" | "classroom";
	testId: string;
	disabled?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			data-testid={testId}
			onClick={onClick}
			disabled={disabled}
			className={cn(
				"h-9 cursor-pointer rounded-lg px-4 font-ui text-xs font-semibold transition-colors disabled:pointer-events-none disabled:opacity-40",
				tone === "destructive"
					? "border border-[color-mix(in_oklab,var(--miss)_45%,transparent)] bg-[color-mix(in_oklab,var(--miss)_12%,transparent)] text-[var(--miss)] hover:bg-[color-mix(in_oklab,var(--miss)_20%,transparent)]"
					: "border border-[color-mix(in_oklab,var(--caution)_55%,var(--line))] bg-[color-mix(in_oklab,var(--caution)_14%,transparent)] text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--caution)_22%,transparent)]",
			)}
		>
			{label}
		</button>
	);
}

/** Shared destructive-dialog opt-in checkbox card (`size-4` checkbox + `text-sm` title + `text-xs` body). */
export function DialogCheckboxRow({
	checked,
	disabled,
	onChange,
	title,
	description,
	testId,
	checkboxTestId,
	className,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: (next: boolean) => void;
	title: ReactNode;
	description: ReactNode;
	testId?: string;
	checkboxTestId?: string;
	className?: string;
}) {
	return (
		<label
			data-testid={testId}
			className={cn(
				"flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3",
				className,
			)}
		>
			<input
				type="checkbox"
				data-testid={checkboxTestId}
				checked={checked}
				disabled={disabled}
				onChange={(e) => onChange(e.target.checked)}
				className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]"
			/>
			<span className="min-w-0 flex-1">
				<span className="block font-ui text-sm font-medium text-[var(--chalk)]">{title}</span>
				<span className="mt-1 block font-ui text-xs leading-relaxed text-[var(--dust)]">
					{description}
				</span>
			</span>
		</label>
	);
}

/** Shared inline error alert with optional retry button for CRUD confirmation dialogs. */
export function DialogInlineError({
	message,
	onRetry,
	busy,
	testId,
	retryTestId,
}: {
	message: string;
	onRetry?: () => void;
	busy?: boolean;
	testId?: string;
	retryTestId?: string;
}) {
	return (
		<div
			role="alert"
			data-testid={testId}
			className="mt-3 rounded-xl border border-[color-mix(in_oklab,var(--miss)_40%,transparent)] bg-[var(--board)] px-3 py-2 font-ui text-xs"
		>
			<span className="text-[var(--chalk)]">{message}</span>
			{onRetry && (
				<button
					type="button"
					data-testid={retryTestId}
					onClick={onRetry}
					disabled={busy}
					className="ml-3 cursor-pointer text-xs font-medium text-[var(--ink)] underline-offset-2 hover:underline disabled:cursor-default disabled:opacity-40"
				>
					Try again
				</button>
			)}
		</div>
	);
}
