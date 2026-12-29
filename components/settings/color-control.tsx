"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { PluginSettingsColorPreset } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { CommitInput, type SettingsCommitResult } from "@/components/settings/controls";
import { cn } from "@/lib/utils";

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const DEFAULT_PICKER_HEX = "#5b6cf0";

function normalizeValue(value: string): string {
	return value.trim().toLowerCase();
}

/**
 * Shared classroom color control composing `<MenuShell>`, curated presets,
 * native `<input type="color">` fine-tuning, and `<CommitInput>` exact hex entry.
 */
export function SettingsColorControl({
	value,
	presets,
	ariaLabel,
	disabled,
	busy,
	error,
	testid,
	onCommit,
}: {
	value: string;
	presets?: readonly PluginSettingsColorPreset[];
	ariaLabel: string;
	disabled?: boolean;
	busy?: boolean;
	error?: string;
	testid?: string;
	onCommit: (next: string) => SettingsCommitResult;
}) {
	const [open, setOpen] = useState(false);
	const [pickerDraft, setPickerDraft] = useState<string | null>(null);
	const interactions = useOptionalInteractionLayers();
	const listboxId = useId();
	const anchorRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pendingHexRef = useRef<string | null>(null);
	const latestOnCommitRef = useRef(onCommit);
	latestOnCommitRef.current = onCommit;
	const menuTestId = testid ? `${testid}-menu` : "color-control-menu";

	const flushPendingHex = () => {
		if (commitTimerRef.current !== null) {
			clearTimeout(commitTimerRef.current);
			commitTimerRef.current = null;
		}
		const pending = pendingHexRef.current;
		pendingHexRef.current = null;
		if (pending !== null) {
			void latestOnCommitRef.current(pending);
		}
	};
	const flushRef = useRef(flushPendingHex);
	flushRef.current = flushPendingHex;

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (
				interactions &&
				!interactions.isElementEligible(document.querySelector<HTMLElement>(`[data-testid="${menuTestId}"]`))
			) {
				return;
			}
			const target = e.target as Element | null;
			if (target?.closest("[data-lh-menu]") || anchorRef.current?.contains(target)) return;
			flushRef.current();
			setPickerDraft(null);
			setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [open, interactions, menuTestId]);

	useEffect(() => () => {
		if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
	}, []);

	const normalized = normalizeValue(value);
	const matchedPreset = presets?.find((preset) => normalizeValue(preset.value) === normalized);
	const isHex = HEX_COLOR_RE.test(normalized);
	const swatchColor =
		pickerDraft ??
		matchedPreset?.color ??
		(isHex ? normalized : "var(--ink)");
	const triggerLabel = matchedPreset ? matchedPreset.label : isHex ? normalized : value;
	const nativePickerValue = pickerDraft ?? (isHex ? normalized : DEFAULT_PICKER_HEX);

	const handlePickerChange = (nextHex: string) => {
		const clean = normalizeValue(nextHex);
		setPickerDraft(clean);
		pendingHexRef.current = clean;
		if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
		commitTimerRef.current = setTimeout(() => {
			commitTimerRef.current = null;
			const target = pendingHexRef.current;
			pendingHexRef.current = null;
			if (target !== null) {
				void Promise.resolve(latestOnCommitRef.current(target)).finally(() => {
					setPickerDraft(null);
				});
			}
		}, 120);
	};

	const openAndFocus = (direction: "selected" | "first" | "last") => {
		setOpen(true);
		const list = presets ?? [];
		if (list.length === 0) return;
		requestAnimationFrame(() => {
			const idx =
				direction === "first"
					? 0
					: direction === "last"
						? list.length - 1
						: Math.max(0, list.findIndex((p) => normalizeValue(p.value) === normalized));
			optionRefs.current[idx]?.focus();
		});
	};

	const closeAndFocusTrigger = () => {
		flushPendingHex();
		setPickerDraft(null);
		setOpen(false);
		triggerRef.current?.focus();
	};

	return (
		<div ref={anchorRef} className="relative inline-block max-w-full shrink-0">
			<button
				ref={triggerRef}
				type="button"
				role="combobox"
				aria-label={ariaLabel}
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? listboxId : undefined}
				aria-busy={busy || undefined}
				data-testid={testid}
				data-value={value}
				disabled={disabled}
				onClick={() => {
					if (interactions && !interactions.isElementEligible(triggerRef.current)) return;
					if (open) {
						flushPendingHex();
						setPickerDraft(null);
						setOpen(false);
					} else {
						setOpen(true);
					}
				}}
				onKeyDown={(e) => {
					if (disabled) return;
					if (interactions && !interactions.isElementEligible(triggerRef.current)) return;
					if (e.key === "ArrowDown") {
						e.preventDefault();
						openAndFocus(open ? "first" : "selected");
					} else if (e.key === "ArrowUp") {
						e.preventDefault();
						openAndFocus(open ? "last" : "selected");
					}
				}}
				className={cn(
					"inline-flex h-8 w-48 max-w-full shrink-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--chalk)] outline-none transition-colors hover:border-[var(--line-strong)] focus-visible:border-[var(--ink)]",
					open && "border-[var(--ink)]",
					disabled && "cursor-not-allowed opacity-50",
				)}
			>
				<span className="flex min-w-0 items-center gap-2">
					<span
						aria-hidden="true"
						data-testid={testid ? `${testid}-swatch` : undefined}
						className="size-3.5 shrink-0 rounded-full border border-[var(--line-strong)]"
						style={{ backgroundColor: swatchColor }}
					/>
					<span className={cn("truncate", !matchedPreset && isHex && "font-code tabular-nums")}>
						{triggerLabel}
					</span>
				</span>
				<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
			</button>
			{open && !disabled ? (
				<MenuShell
					anchorRef={anchorRef}
					testid={menuTestId}
					onClose={() => {
						closeAndFocusTrigger();
						return "closed";
					}}
					preferredSide="down"
					align="right"
					menuClass="flex w-64 max-w-[calc(100vw-1rem)] flex-col gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 font-ui text-xs shadow-xl"
				>
					{presets && presets.length > 0 ? (
						<div id={listboxId} role="listbox" aria-label={ariaLabel} className="flex flex-col gap-0.5">
							{presets.map((preset, idx) => {
								const selected = normalizeValue(preset.value) === normalized;
								const preview = preset.color ?? preset.value;
								return (
									<button
										key={preset.value}
										ref={(el) => { optionRefs.current[idx] = el; }}
										type="button"
										role="option"
										aria-selected={selected}
										data-value={preset.value}
										onClick={() => {
											if (commitTimerRef.current !== null) {
												clearTimeout(commitTimerRef.current);
												commitTimerRef.current = null;
											}
											pendingHexRef.current = null;
											setPickerDraft(null);
											void onCommit(preset.value);
											setOpen(false);
											triggerRef.current?.focus();
										}}
										className={cn(
											"flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left outline-none transition-colors",
											selected
												? "bg-[var(--ink-wash)] font-medium text-[var(--ink)] focus-visible:ring-1 focus-visible:ring-[var(--ink)]"
												: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] focus-visible:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]",
										)}
									>
										<span className="flex min-w-0 items-center gap-2">
											<span
												aria-hidden="true"
												className="size-3.5 shrink-0 rounded-full border border-[var(--line-strong)]"
												style={{ backgroundColor: preview }}
											/>
											<span className="truncate">{preset.label}</span>
										</span>
										{selected ? <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" /> : null}
									</button>
								);
							})}
						</div>
					) : null}

					<div
						data-menu-secondary=""
						className={cn("flex items-center gap-2", presets && presets.length > 0 && "border-t border-[var(--line)] pt-2")}
					>
						<label className="relative flex size-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--board)] transition-colors hover:border-[var(--line-strong)] focus-within:border-[var(--ink)]">
							<span
								aria-hidden="true"
								className="size-4 rounded-full border border-[var(--line-strong)]"
								style={{ backgroundColor: swatchColor }}
							/>
							<input
								type="color"
								aria-label={`Choose custom ${ariaLabel.toLowerCase()}`}
								value={nativePickerValue}
								onChange={(e) => handlePickerChange(e.target.value)}
								onBlur={flushPendingHex}
								className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
							/>
						</label>
						<CommitInput
							ariaLabel={`${ariaLabel} hex`}
							value={pickerDraft ?? value}
							placeholder="#5b6cf0"
							className="min-w-0 flex-1"
							onCommit={async (next) => {
								setPickerDraft(null);
								const accepted = await onCommit(next);
								if (accepted) {
									setOpen(false);
									triggerRef.current?.focus();
								}
								return accepted;
							}}
						/>
					</div>
					{error ? (
						<p role="alert" className="px-1 text-xs text-[var(--miss)]">
							{error}
						</p>
					) : null}
				</MenuShell>
			) : null}
		</div>
	);
}
