"use client";
/**
 * Thin settings primitives (settings-app wave): the control kit the
 * settings dialog needs. Sections → groups → rows; everything SSRs clean
 * (render tests pin the sections' markup).
 *
 * The dependency graying (owner, 2026-09-20) follows the graph viewer's
 * render-panel convention: the WHOLE row dims (opacity-40, label and
 * control together) and the control itself locks — the row owns the dim.
 */

import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { MenuShell } from "@/components/menu-shell";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { cn } from "@/lib/utils";

/** Canonical fixed control widths so dropdowns never resize when selections change
 *  and degrade cleanly on narrow viewports via `max-w-full`. */
export const SETTINGS_CONTROL_WIDTH_SM = "w-36 max-w-full shrink-0";
export const SETTINGS_CONTROL_WIDTH = "w-48 max-w-full shrink-0";
export const SETTINGS_CONTROL_WIDTH_LG = "w-[210px] max-w-full shrink-0 sm:w-[240px]";
export const MODEL_SLOT_TRIGGER_WIDTH = "w-[172px] max-w-full shrink-0 sm:w-[210px]";
export const THINKING_SLOT_TRIGGER_WIDTH = "w-24 shrink-0";

/** A section block: pronounced mono heading + content. */
export function SettingsSection({
	title,
	hint,
	hideTitle = false,
	children,
	testid,
}: {
	title: string;
	/** One quiet line under the header — only where it earns its place. */
	hint?: string;
	/** Omit the redundant top h2 when SettingsDialog already shows it in its header bar. */
	hideTitle?: boolean;
	children: React.ReactNode;
	testid?: string;
}) {
	return (
		<section data-testid={testid} className="px-6 py-5">
			{!hideTitle && (
				<h2 className="font-title text-[length:var(--lh-ui-group)] font-semibold tracking-tight text-[var(--chalk)]">
					{title}
				</h2>
			)}
			{hint && (
				<p
					className={cn(
						"font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]",
						!hideTitle && "mt-1",
					)}
				>
					{hint}
				</p>
			)}
			<div className={cn("flex flex-col gap-3", (!hideTitle || hint) && "mt-4")}>{children}</div>
		</section>
	);
}

/** A labeled sub-group inside a section (owner, 2026-09-20: clear
 *  separation — Models / Tools / Prompts read as distinct blocks with
 *  obvious typographic hierarchy above their child rows). */
export function SettingsGroup({
	label,
	trailing,
	children,
	testid,
	id,
}: {
	label: ReactNode;
	trailing?: ReactNode;
	children: React.ReactNode;
	testid?: string;
	id?: string;
}) {
	return (
		<section
			id={id}
			data-testid={testid}
			className="mt-8 border-t border-[var(--line)]/65 pt-6 first:mt-0 first:border-t-0 first:pt-0"
		>
			<div className="mb-3 flex min-h-7 items-center justify-between gap-3">
				<h3 className="font-title text-[length:var(--lh-ui-group)] font-semibold tracking-tight text-[var(--chalk)]">
					{label}
				</h3>
				{trailing}
			</div>
			<div className="flex flex-col gap-2.5">{children}</div>
		</section>
	);
}

/**
 * Standardized smooth settings disclosure built on `<DisclosureMotion />` +
 * `DISCLOSURE_CHEVRON_CLASS` so every collapsible card in Settings obeys the
 * central 0fr <-> 1fr Motion Intuition Contract.
 */
export function SettingsDisclosure({
	summary,
	trailing,
	defaultOpen = false,
	forceOpenTick,
	onOpenChange,
	testid,
	className,
	summaryClassName,
	bodyClassName,
	children,
}: {
	summary: ReactNode;
	trailing?: ReactNode;
	defaultOpen?: boolean;
	/** Incrementing this counter opens the disclosure programmatically (e.g. deep links). */
	forceOpenTick?: number;
	onOpenChange?: (open: boolean) => void;
	testid?: string;
	className?: string;
	summaryClassName?: string;
	bodyClassName?: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(defaultOpen || Boolean(forceOpenTick && forceOpenTick > 0));
	useEffect(() => {
		if (forceOpenTick && forceOpenTick > 0) setOpen(true);
	}, [forceOpenTick]);
	return (
		<div
			data-testid={testid}
			data-open={open ? "true" : "false"}
			className={cn("rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3", className)}
		>
			<div className="flex items-center justify-between gap-2">
				<button
					type="button"
					aria-expanded={open}
					onClick={() => {
						const next = !open;
						setOpen(next);
						onOpenChange?.(next);
					}}
					className={cn(
						"flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)] transition-colors hover:text-[var(--ink)]",
						summaryClassName,
					)}
				>
					<ChevronRightIcon
						aria-hidden="true"
						className={cn("size-3.5 shrink-0 text-[var(--dust)]", DISCLOSURE_CHEVRON_CLASS, open && "rotate-90")}
					/>
					<span className="inline-flex min-w-0 items-center gap-1.5">{summary}</span>
				</button>
				{trailing}
			</div>
			<DisclosureMotion open={open}>
				<div className={cn("pt-2.5", bodyClassName)}>{children}</div>
			</DisclosureMotion>
		</div>
	);
}

/** One label + one control. Label left (with optional muted hint), control
 *  right — the standardized classroom settings row card. */
export function SettingsRow({
	label,
	hint,
	children,
	testid,
	dimmed,
}: {
	label: string;
	hint?: ReactNode;
	children: React.ReactNode;
	testid?: string;
	/** Dependency graying, graph-view style: the whole row dims when the
	 *  control is inert (parent off, no file yet, …). */
	dimmed?: boolean;
}) {
	return (
		<div
			data-testid={testid}
			className={cn(
				"flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3 sm:flex-nowrap",
				dimmed && "opacity-40",
			)}
		>
			<span className="min-w-[160px] flex-1">
				<span className="block font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)]">{label}</span>
				{hint && (
					<span className="mt-0.5 block font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
						{hint}
					</span>
				)}
			</span>
			{children}
		</div>
	);
}

/** The existing Agent/Appearance collapsed-menu look, shared with dictation.
 * `unavailable` preserves callers that gate clicks without native disabling;
 * `disabled` retains native button semantics where the caller requires them. */
export function SettingsMenuTrigger({
	value, unavailable, disabled, className, ...props
}: Omit<ComponentPropsWithRef<"button">, "value" | "children"> & {
	value: string;
	unavailable?: boolean;
}) {
	return <button
		type="button"
		{...props}
		disabled={disabled}
		className={cn(
			"flex h-8 w-48 max-w-full shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--chalk)] transition-colors",
			disabled || unavailable ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:border-[var(--line-strong)]",
			className,
		)}
	>
		<span className="min-w-0 flex-1 truncate text-left">{value}</span>
		<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
	</button>;
}

/** The on/off switch — a plain button in the switch role. */
export function Toggle({
	checked,
	disabled,
	onChange,
	label,
	discIcon,
	title,
	touchTarget = "default",
	testId,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: (next: boolean) => void;
	/** Accessible name for the switch role. */
	label: string;
	/** Optional icon disc (owner round, 2026-10-07): the figure cards' invert
	 *  toggle renders the half-filled contrast circle AS the disc — the icon
	 *  carries the meaning; plain toggles keep the plain disc. */
	discIcon?: ReactNode;
	/** Optional native tooltip on the switch. */
	title?: string;
	/** `"rail"` wraps the visual track inside a real 44×44px coarse-pointer button
	 *  hit area (`min-h-11 min-w-11`) with inset focus ring so exhibit rail switches
	 *  meet Apple HIG & WCAG 2.5.8 AAA with zero overlap or clipping. */
	touchTarget?: "default" | "rail";
	/** Optional explicit data-testid override. */
	testId?: string;
}) {
	const resolvedTestId = testId ?? `toggle-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
	const trackClasses = cn(
		"relative block h-4.5 w-8 shrink-0 rounded-full border transition-colors",
		checked
			? "border-transparent bg-[var(--ink)]"
			: "border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--chalk)_14%,transparent)]",
	);
	const thumb = discIcon ? (
		// The icon IS the disc: same size, same slide, same state colors —
		// only the knob's face changes (the invert affordance).
		<span
			className={cn(
				"absolute left-0 top-0.5 flex size-3 items-center justify-center rounded-full transition-transform",
				checked ? "translate-x-4 text-[var(--on-ink)]" : "translate-x-0.5 text-[var(--dust)]",
			)}
		>
			{discIcon}
		</span>
	) : (
		<span
			className={cn(
				"absolute left-0 top-0.5 size-3 rounded-full transition-transform",
				// 2px inset from each inner edge, both states (owner round: the on
				// disc used to touch the pill's right edge).
				checked ? "translate-x-4 bg-[var(--on-ink)]" : "translate-x-0.5 bg-[var(--dust)]",
			)}
		/>
	);

	if (touchTarget === "rail") {
		return (
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				aria-label={label}
				{...(title ? { title } : {})}
				disabled={disabled}
				data-testid={resolvedTestId}
				onClick={() => onChange(!checked)}
				className={cn(
					"inline-flex min-h-7 shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-md px-1 outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--ink)] [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11",
					disabled && "cursor-not-allowed opacity-50",
				)}
			>
				<span className={trackClasses}>{thumb}</span>
			</button>
		);
	}

	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			{...(title ? { title } : {})}
			disabled={disabled}
			data-testid={resolvedTestId}
			onClick={() => onChange(!checked)}
			className={cn(
				"inline-flex min-h-6 min-w-8 shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-full [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11",
				disabled && "cursor-not-allowed opacity-50",
			)}
		>
			<span className={trackClasses}>{thumb}</span>
		</button>
	);
}

interface ThinSelectOption {
	value: string;
	label: ReactNode;
	disabled?: boolean;
}

function extractSelectOptions(children: ReactNode): ThinSelectOption[] {
	const out: ThinSelectOption[] = [];
	const walk = (node: ReactNode) => {
		for (const child of Children.toArray(node)) {
			if (!isValidElement(child)) continue;
			const props = child.props as { value?: string | number; children?: ReactNode; disabled?: boolean };
			if (child.type === "option") {
				const rawVal = props.value ?? (typeof props.children === "string" ? props.children : "");
				out.push({ value: String(rawVal), label: props.children, disabled: Boolean(props.disabled) });
			} else if (props.children) {
				walk(props.children);
			}
		}
	};
	walk(children);
	return out;
}

const WRAPPER_LAYOUT_TOKEN_RE =
	/^(?:(?:sm|md|lg|xl|2xl):)?(?:w-.+|min-w-.+|max-w-.+|shrink(?:-\d+)?|flex-1|grow|block|inline-block)$/;

function splitThinSelectClasses(className?: string): { wrapper: string; button: string } {
	if (!className) return { wrapper: "", button: "" };
	const wrapper: string[] = [];
	const button: string[] = [];
	for (const token of className.trim().split(/\s+/)) {
		if (WRAPPER_LAYOUT_TOKEN_RE.test(token)) wrapper.push(token);
		else button.push(token);
	}
	return { wrapper: wrapper.join(" "), button: button.join(" ") };
}

/** A thin inked dropdown (replaces OS-blue native `<select>` popups with our
 *  shared MenuShell + `--ink` active state while preserving `<option>` JSX). */
export function ThinSelect({
	value,
	onChange,
	children,
	ariaLabel,
	id,
	testid,
	disabled,
	className,
	wrapperClassName,
	matchAnchorWidth = true,
}: {
	value: string;
	onChange: (next: string) => void;
	children: React.ReactNode;
	ariaLabel: string;
	id?: string;
	testid?: string;
	disabled?: boolean;
	className?: string;
	wrapperClassName?: string;
	matchAnchorWidth?: boolean;
}) {
	const split = splitThinSelectClasses(className);
	const [open, setOpen] = useState(false);
	const interactions = useOptionalInteractionLayers();
	const listboxId = useId();
	const anchorRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const options = extractSelectOptions(children);
	const active = options.find((o) => o.value === value) ?? options[0];

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (t?.closest("[data-lh-menu]") || anchorRef.current?.contains(t)) return;
			setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open]);

	const focusOptionAt = (index: number) => {
		const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
		if (enabled.length === 0) return;
		const clamped = ((index % enabled.length) + enabled.length) % enabled.length;
		optionRefs.current[enabled[clamped]!.i]?.focus();
	};

	const openAndFocus = (direction: "selected" | "first" | "last") => {
		setOpen(true);
		requestAnimationFrame(() => {
			const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
			if (enabled.length === 0) return;
			const target =
				direction === "first"
					? enabled[0]!
					: direction === "last"
						? enabled[enabled.length - 1]!
						: enabled.find(({ o }) => o.value === value) ?? enabled[0]!;
			optionRefs.current[target.i]?.focus();
		});
	};

	return (
		<div ref={anchorRef} className={cn("relative inline-block w-48 max-w-full shrink-0", split.wrapper, wrapperClassName)}>
			<button
				ref={triggerRef}
				id={id}
				type="button"
				role="combobox"
				aria-label={ariaLabel}
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? listboxId : undefined}
				data-testid={testid}
				data-value={value}
				disabled={disabled}
				onClick={() => {
					if (interactions && !interactions.isElementEligible(triggerRef.current)) return;
					setOpen((v) => !v);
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
					"inline-flex h-8 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--chalk)] outline-none transition-colors hover:border-[var(--line-strong)] focus-visible:border-[var(--ink)]",
					open && "border-[var(--ink)]",
					disabled && "cursor-not-allowed opacity-50",
					split.button,
				)}
			>
				<span className="min-w-0 truncate">{active?.label ?? value}</span>
				<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
			</button>
			{open && !disabled && (
				<MenuShell
					anchorRef={anchorRef}
					testid={testid ? `${testid}-menu` : "thin-select-menu"}
					onClose={() => { setOpen(false); triggerRef.current?.focus(); return "closed"; }}
					preferredSide="down"
					align="right"
					matchAnchorWidth={matchAnchorWidth}
					menuClass="flex max-h-[calc(100dvh-5rem)] max-w-[calc(100vw-1rem)] min-w-36 flex-col gap-0.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs shadow-xl"
				>
					<div
						id={listboxId}
						role="listbox"
						aria-label={ariaLabel}
						onKeyDown={(e) => {
							const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
							if (enabled.length === 0) return;
							const currentIdx = enabled.findIndex(({ i }) => optionRefs.current[i] === document.activeElement);
							if (e.key === "ArrowDown") {
								e.preventDefault();
								focusOptionAt(currentIdx < 0 ? 0 : currentIdx + 1);
							} else if (e.key === "ArrowUp") {
								e.preventDefault();
								focusOptionAt(currentIdx < 0 ? enabled.length - 1 : currentIdx - 1);
							} else if (e.key === "Home") {
								e.preventDefault();
								focusOptionAt(0);
							} else if (e.key === "End") {
								e.preventDefault();
								focusOptionAt(enabled.length - 1);
							} else if (e.key === "Escape") {
								e.preventDefault();
								setOpen(false);
								triggerRef.current?.focus();
							}
						}}
						className="flex flex-col gap-0.5"
					>
						{options.map((opt, idx) => {
							const selected = opt.value === value;
							return (
								<button
									key={opt.value}
									ref={(el) => { optionRefs.current[idx] = el; }}
									type="button"
									role="option"
									aria-selected={selected}
									data-value={opt.value}
									disabled={opt.disabled}
									onClick={() => {
										onChange(opt.value);
										setOpen(false);
										triggerRef.current?.focus();
									}}
									className={cn(
										"flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-40",
										selected
											? "bg-[var(--ink-wash)] font-medium text-[var(--ink)] focus-visible:ring-1 focus-visible:ring-[var(--ink)]"
											: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] focus-visible:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]",
									)}
								>
									<span className="truncate">{opt.label}</span>
									{selected && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />}
								</button>
							);
						})}
					</div>
				</MenuShell>
			)}
		</div>
	);
}

/** Shared graph/settings range control; the label and value stay paired. */
export function SettingsSlider({ label, min, max, step, value, display, onChange, disabled, showLabel = true }: {
	label: string;
	min?: number;
	max?: number;
	step?: number;
	value: number;
	display?: string;
	/** SettingsRow supplies the visible label when false. */
	showLabel?: boolean;
	onChange: (value: number) => void;
	disabled?: boolean;
}) {
	return <label className={`flex flex-col gap-1${disabled ? " opacity-40" : ""}`}>
		<span className="flex items-center justify-between text-xs text-[var(--dust)]">
			{showLabel && label}<span className="lh-data tabular-nums">{display ?? value}</span>
		</span>
		<input type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled}
			onChange={(e) => onChange(Number(e.target.value))} className="h-1.5 w-full accent-[var(--ink)]" />
	</label>;
}

/** Internal acknowledgement: false retains a rejected/unsaved draft. */
export type SettingsCommitResult = boolean | Promise<boolean>;

/** A thin hex/text input committing on blur + Enter (settings pace, not
 *  typing pace — every commit is a section PUT). */
export function CommitInput({
	value,
	placeholder,
	onCommit,
	ariaLabel,
	testid,
	type = "text",
	disabled,
	min,
	max,
	step,
	className,
}: {
	/** "" = unset (the factory default). Mirrors the STORED record —
	 *  after a clamped/normalized commit this flows back and the field
	 *  snaps to the stored truth (owner repro: a negative size kept
	 *  displaying "-5" while 12 was stored). */
	value: string;
	placeholder?: string;
	onCommit: (next: string) => SettingsCommitResult;
	ariaLabel: string;
	testid?: string;
	type?: "text" | "number";
	disabled?: boolean;
	min?: number;
	max?: number;
	step?: number;
	className?: string;
}) {
	// Keep the native editing buffer: number inputs can display an incomplete
	// token while exposing value="" and badInput=true. Writing a controlled
	// value back on blur/render would erase text we cannot reconstruct.
	const [initialValue] = useState(value);
	const [, renderAcknowledgement] = useState(0);
	const input = useRef<HTMLInputElement>(null);
	const dirty = useRef(false);
	const revision = useRef(0);
	const latestCommit = useRef(0);
	const pending = useRef(new Set<number>());
	useLayoutEffect(() => {
		if (!dirty.current && input.current && input.current.value !== value) {
			input.current.value = value;
		}
	});

	const commit = async (element: HTMLInputElement) => {
		if (disabled || !dirty.current || element.validity?.badInput) return;
		const version = revision.current;
		if (pending.current.has(version)) return;
		const next = element.value.trim();
		if (next === value && pending.current.size === 0) {
			dirty.current = false;
			renderAcknowledgement((n) => n + 1);
			return;
		}
		const ticket = ++latestCommit.current;
		pending.current.add(version);
		try {
			const accepted = await onCommit(next);
			if (accepted && input.current === element && revision.current === version && latestCommit.current === ticket) {
				dirty.current = false;
				// Reconcile even when normalization accepted the old canonical value.
				renderAcknowledgement((n) => n + 1);
			}
		} catch {
			// Domain adapters own error presentation; a rejected save keeps text.
		} finally {
			pending.current.delete(version);
		}
	};
	return (
		<input
			ref={input}
			type={type}
			defaultValue={initialValue}
			placeholder={placeholder}
			aria-label={ariaLabel}
			data-testid={testid}
			disabled={disabled}
			min={min}
			max={max}
			step={step}
			onInput={() => {
				dirty.current = true;
				revision.current++;
			}}
			onBlur={(e) => { void commit(e.currentTarget); }}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					e.currentTarget.blur();
				}
			}}
			className={cn(
				"h-8 w-40 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-code text-xs tabular-nums text-[var(--chalk)] outline-none transition-colors placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]",
				className,
			)}
		/>
	);
}

/** Shared bottom-of-tab container for cross-section navigation links in Settings. */
export function SettingsCrossLinks({
	children,
	className,
	testid,
}: {
	children: ReactNode;
	className?: string;
	testid?: string;
}) {
	return (
		<div
			data-testid={testid}
			className={cn("flex flex-col items-start gap-2 border-t border-[var(--line)]/75 pt-4", className)}
		>
			{children}
		</div>
	);
}

/** Standardized cross-section jump link used across Settings tabs. */
export function SettingsCrossLink({
	children,
	onClick,
	testid,
	className,
}: {
	children: ReactNode;
	onClick: () => void;
	testid?: string;
	className?: string;
}) {
	return (
		<button
			type="button"
			data-testid={testid}
			onClick={onClick}
			className={cn(
				"inline-flex cursor-pointer items-center gap-1.5 text-left font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)] focus-visible:text-[var(--chalk)] focus-visible:outline-none",
				className,
			)}
		>
			<span>{children}</span>
			<ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
		</button>
	);
}