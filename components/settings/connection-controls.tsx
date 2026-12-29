"use client";
import { HostDialog } from "@/components/host-dialog";
import type { CloseOutcome } from "@/components/interaction-layers";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ConnectionStatusBadge {
	readonly tone: "connected" | "idle" | "error" | "pending";
	readonly label: string;
	readonly testid?: string;
}

export function ConnectionRow({
	label,
	action,
	actionVariant,
	disabled,
	onAction,
	children,
	testid,
	actionTestid,
	labelClassName,
	statusBadge,
}: {
	label: string;
	action: string;
	actionVariant?: "outline" | "ghost";
	disabled: boolean;
	onAction: () => void;
	children?: React.ReactNode;
	testid?: string;
	actionTestid?: string;
	labelClassName?: string;
	statusBadge?: ConnectionStatusBadge;
}) {
	const variant = actionVariant ?? (action === "Connect" ? "outline" : "ghost");
	return (
		<div
			className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3 [&>*:first-child]:mr-auto"
			data-testid={testid}
		>
			<span className="flex min-w-0 items-center gap-2.5">
				{statusBadge && (
					<span
						aria-hidden="true"
						className={cn(
							"size-2 shrink-0 rounded-full",
							statusBadge.tone === "connected"
								? "bg-[var(--tick)]"
								: statusBadge.tone === "error"
									? "bg-[var(--caution)]"
									: statusBadge.tone === "pending"
										? "bg-[var(--ink)]"
										: "border border-[var(--line-strong)] bg-transparent",
						)}
					/>
				)}
				<span className={labelClassName ?? "font-ui text-xs text-foreground"}>{label}</span>
			</span>
			{children}
			{statusBadge && (
				<span
					data-testid={statusBadge.testid}
					data-status-tone={statusBadge.tone}
					className={cn(
						"rounded-full px-2.5 py-0.5 font-ui text-xs",
						statusBadge.tone === "connected"
							? "bg-[color-mix(in_oklab,var(--tick)_12%,transparent)] text-[var(--tick)]"
							: statusBadge.tone === "error"
								? "bg-[color-mix(in_oklab,var(--caution)_14%,transparent)] text-[var(--caution)]"
								: statusBadge.tone === "pending"
									? "bg-[var(--ink-wash)] text-[var(--ink)]"
									: "bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] text-[var(--dust)]",
					)}
				>
					{statusBadge.label}
				</span>
			)}
			<Button
				type="button"
				size="xs"
				variant={variant}
				className={`cursor-pointer disabled:cursor-not-allowed ${variant === "outline" ? "" : "text-muted-foreground hover:text-foreground"}`}
				data-testid={actionTestid}
				disabled={disabled}
				onClick={onAction}
			>
				{action}
			</Button>
		</div>
	);
}

export function ConnectionFooter({ leading, children, testid }: { leading?: React.ReactNode; children: React.ReactNode; testid?: string }) {
	return <div className="mt-4 flex flex-wrap items-center justify-between gap-3" data-testid={testid}>
		{leading}
		<div className="ml-auto flex flex-wrap items-center justify-end gap-2">{children}</div>
	</div>;
}

export function ConnectionDialog({ children, onClose, busy, label, testid, backdropTestid }: { children: React.ReactNode; onClose: () => CloseOutcome; busy: boolean; label: string; testid: string; backdropTestid: string }) {
	return <HostDialog open onClose={onClose} aria-label={label}
		backdropProps={{ "data-testid": backdropTestid }}
		frame={<div aria-busy={busy} data-testid={testid} onClick={(event) => event.stopPropagation()} className="settings-dialog-pop mx-4 max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] p-5 text-[var(--chalk)] shadow-2xl" />}>
		{children}
	</HostDialog>;
}
