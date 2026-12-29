"use client";

import { useEffect, useRef } from "react";
import { ArrowRightIcon } from "lucide-react";
import type { ThemeColorKey } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { Hint } from "@/components/ui/hint";
import { FontMenuList, type FontSpecialOption } from "./model-menu";
import { CommitInput, SettingsMenuTrigger } from "./controls.tsx";
import { COLOR_LABELS, LEGACY_TESTIDS, type FontMenuId } from "./appearance-helpers.ts";

export function ColorOverrideRow({
	colorKey,
	value,
	themeColor,
	effective,
	onCommit,
}: {
	colorKey: ThemeColorKey;
	value: string;
	themeColor: string;
	effective: string;
	onCommit: (next: string) => boolean | Promise<boolean>;
}) {
	const { label, note } = COLOR_LABELS[colorKey];
	const empty = `Empty = ${themeColor}`;
	return (
		<div data-testid={`row-color-${colorKey}`} className="flex items-center justify-between gap-3 py-1">
			<span className="min-w-0">
				<span className="block font-ui text-sm font-medium text-[var(--chalk)]">{label}</span>
				<span className="block font-ui text-xs text-[var(--dust)]">{note ? `${note} (${empty})` : empty}</span>
			</span>
			<span className="flex shrink-0 items-center gap-2">
				<span
					aria-hidden
					data-testid={`swatch-${colorKey}`}
					className="size-4 shrink-0 rounded-md border border-[var(--line-strong)]"
					style={{ background: effective }}
				/>
				<CommitInput
					value={value}
					placeholder={themeColor}
					ariaLabel={`${label.toLowerCase()} hex`}
					testid={LEGACY_TESTIDS[colorKey] ?? `input-color-${colorKey}`}
					onCommit={onCommit}
				/>
			</span>
		</div>
	);
}

export function VoiceFontPicker({
	menuId,
	openMenu,
	onToggleMenu,
	onCloseMenu,
	triggerTestid,
	menuTestid,
	ariaLabel,
	displayValue,
	effectiveFamily,
	families,
	footer,
	defaultLabel,
	defaultSearchTerms,
	extraPresets,
	tooltip,
	onPick,
}: {
	menuId: FontMenuId;
	openMenu: FontMenuId | null;
	onToggleMenu: (id: FontMenuId) => void;
	onCloseMenu: () => void;
	triggerTestid: string;
	menuTestid: string;
	ariaLabel: string;
	displayValue: string;
	effectiveFamily: string | null;
	families: string[] | undefined;
	footer?: string;
	defaultLabel: string;
	defaultSearchTerms?: readonly string[];
	extraPresets?: readonly FontSpecialOption[];
	tooltip?: string;
	onPick: (family: string | null) => void;
}) {
	const isOpen = openMenu === menuId;
	const anchorRef = useRef<HTMLSpanElement>(null);
	const interactions = useInteractionLayers();

	useEffect(() => {
		if (!isOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>(`[data-testid="${menuTestid}"]`))) return;
			const target = e.target as Node;
			if (anchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) onCloseMenu();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [isOpen, interactions, menuTestid, onCloseMenu]);

	const triggerButton = (
		<SettingsMenuTrigger
			value={displayValue}
			aria-label={ariaLabel}
			aria-expanded={isOpen}
			data-testid={triggerTestid}
			onClick={() => onToggleMenu(menuId)}
		/>
	);
	const resolvedTooltip = tooltip ?? displayValue;

	return (
		<span ref={isOpen ? anchorRef : undefined} className="relative flex max-w-full shrink-0 items-center gap-2">
			{!isOpen && resolvedTooltip ? <Hint label={resolvedTooltip} side="left">{triggerButton}</Hint> : triggerButton}
			{isOpen && (
				<MenuShell
					preferredSide="down"
					anchorTestid={triggerTestid}
					testid={menuTestid}
					onClose={() => {
						onCloseMenu();
						return "closed";
					}}
					menuClass="flex w-[18rem] flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs text-[var(--chalk)] shadow-xl"
				>
					<FontMenuList
						families={families}
						effectiveFamily={effectiveFamily}
						defaultLabel={defaultLabel}
						defaultSearchTerms={defaultSearchTerms}
						extraPresets={extraPresets}
						onPick={(fam) => {
							onCloseMenu();
							onPick(fam);
						}}
						footer={footer}
					/>
				</MenuShell>
			)}
		</span>
	);
}

export function SegmentedPill<T extends string | number>({
	ariaLabel,
	value,
	options,
	testidPrefix,
	onChange,
}: {
	ariaLabel: string;
	value: T;
	options: ReadonlyArray<{ value: T; label: string }>;
	testidPrefix?: string;
	onChange: (next: T) => void;
}) {
	return (
		<div role="group" aria-label={ariaLabel} className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--board)] p-0.5">
			{options.map((opt) => {
				const active = value === opt.value;
				return (
					<button
						key={String(opt.value)}
						type="button"
						data-testid={testidPrefix ? `${testidPrefix}-${String(opt.value)}` : undefined}
						aria-pressed={active}
						onClick={() => onChange(opt.value)}
						className={
							"cursor-pointer rounded-md px-2.5 py-1 font-ui text-xs transition-colors " +
							(active
								? "bg-[var(--board-raised)] font-medium text-[var(--ink)] ring-1 ring-[var(--line-strong)]"
								: "text-[var(--dust)] hover:text-[var(--chalk)]")
						}
					>
						{opt.label}
					</button>
				);
			})}
		</div>
	);
}

export function ClassroomSpecimen({
	proseFontSize,
	readingWidth,
	codeLigatures,
	proseLigatures = true,
}: {
	proseFontSize: number;
	readingWidth: string;
	codeLigatures: boolean;
	proseLigatures?: boolean;
}) {
	const widthLabel = readingWidth.charAt(0).toUpperCase() + readingWidth.slice(1);
	return (
		<div
			data-testid="appearance-preview"
			data-prose-ligatures={proseLigatures ? "on" : "off"}
			className="mt-1 min-h-[16rem] space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] p-4"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="font-ui text-sm font-semibold text-[var(--chalk)]">Classroom specimen</span>
				<div className="flex flex-wrap items-center gap-1.5 font-ui text-xs text-[var(--dust)]">
					<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 tabular-nums">
						{proseFontSize}px
					</span>
					<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5">
						{widthLabel}
					</span>
					<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5">
						Code ligatures {codeLigatures ? "on" : "off"}
					</span>
					<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5">
						Prose ligatures {proseLigatures ? "on" : "off"}
					</span>
				</div>
			</div>
			<div
				className="lh-chrome-title text-[var(--chalk)]"
				style={{ fontSize: "clamp(18px, calc(var(--lh-prose-size) * 1.28), 26px)" }}
			>
				Bayesian knowledge tracing
			</div>
			<div className="lh-prose text-[var(--chalk)]">
				<p className="m-0">
					First, reflect on an efficient figure: start from what feels <strong>certain</strong> — an{" "}
					<em>unconditional</em> step like{" "}
					<code data-streamdown="inline-code">{"p_next != 0 -> update(p)"}</code> lands cleanly on the board.
				</p>
			</div>
			<p className="lh-aside m-0">(I looked back through your earlier notes on probability.)</p>
			<div className="lh-student">
				So the 0.70 isn&apos;t automatically where item 2 starts?
			</div>
			<div
				className="lh-thinking pl-3.5"
				style={{ borderLeft: "2px solid color-mix(in oklab, var(--ink) 50%, transparent)" }}
			>
				Your thinking — if reading the feedback taught me anything, the prior should shift.
			</div>
			<div className="flex flex-wrap items-center gap-2 pt-0.5">
				<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 lh-data text-xs text-[var(--chalk-soft)]">
					{"0.70 -> 0.82 (84.2%)"}
				</span>
				<span className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 lh-sketch text-xs text-[var(--chalk-soft)]">
					<span>Predict</span>
					<ArrowRightIcon aria-hidden="true" className="size-3 text-[var(--dust)]" />
					<span>Correct</span>
				</span>
				<span className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-ui text-xs text-[var(--dust)]">
					UI chrome stays steady
				</span>
			</div>
		</div>
	);
}
