"use client";

/**
 * THE ROOM RAIL (revamp 2026-11-20, EXPERIENCE-PLAN P1/P5, mock roles +
 * home.dc.html `nav.rail "The room"`). A 72px column of doors, always
 * there on desktop widths; Lessons opens the left sheet. Presentational:
 * the connected wrapper in sidebar.tsx supplies behaviour.
 */

import Link from "next/link";
import { BlocksIcon, BookOpenIcon, FlagIcon, SearchIcon, TargetIcon } from "lucide-react";
import { BrandMark } from "@/components/lh-mark";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { Hint } from "@/components/ui/hint";
import { SafeSvgIcon } from "@/components/platform/safe-svg-icon";
import { cn } from "@/lib/utils";
import type { ChatKind } from "@/src/core";

export type RailSheet = "lessons" | "practice" | "curricula" | `plugin:${string}` | null;

export interface RailPluginDoor {
	id: string;
	label: string;
	title: string;
	iconSvg?: string;
	active: boolean;
	badge?: string | number;
	onClick: () => void;
}

export interface RailSessionRoomDoor {
	id: string;
	label: string;
	href: string;
	iconSvg?: string;
	active: boolean;
	onClick?: () => void;
}

export interface RoomRailProps {
	pathname: string;
	activeSheet: RailSheet;
	/** Plugin-declared session rooms surfaced as first-class rail doors. */
	sessionRoomDoors?: readonly RailSessionRoomDoor[];
	/** The mode the lights are in now (the switch offers the other). */
	mode: "light" | "dark";
	/** Active session kind when viewing /chat/[id] or /chat/new so the rail highlights your current room. */
	activeSessionKind?: ChatKind | null;
	pluginDoors?: readonly RailPluginDoor[];
	onHome?: () => void;
	onToggleLessons: () => void;
	onTogglePractice: () => void;
	onToggleCurricula?: () => void;
	onKnowledge?: () => void;
	onSearch?: () => void;
	onSettings: () => void;
	onSettingsHover?: () => void;
	onSwitchLights: () => void;
}

/** Bespoke Chalk & Sky Studio Compass icon for Curricula (1.75 stroke matching the rail, zero collision with Lesson's MapIcon or Sky's constellation). */
export function CurriculaPathIcon({ className, ...props }: React.SVGProps<SVGSVGElement>) {
	return (
		<svg
			aria-hidden="true"
			focusable="false"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.75}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			{...props}
		>
			<circle cx="12" cy="12" r="8.75" />
			<path d="M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1 5.1-2.1Z" />
			<circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none" />
		</svg>
	);
}

/** What you know constellation icon matching mock `home.dc.html`. */
export function KnowledgeConstellationIcon({ className }: { className?: string }) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.75}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
		>
			<path d="M11.5 3.5 7 10l5 1.5 4 7.5" />
			<circle cx="11.5" cy="3.5" r="1.5" />
			<circle cx="7" cy="10" r="1.5" />
			<circle cx="12" cy="11.5" r="1.5" />
			<circle cx="16" cy="19" r="1.5" />
			<circle cx="19" cy="7" r="1.5" />
		</svg>
	);
}

/** Bespoke Chalk & Sky star-catalogue icon for "All ideas" (replaces generic file-tree ListTreeIcon). */
export function SkyIdeasIcon({ className }: { className?: string }) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.75}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
		>
			{/* Luminous 4-point lead star (top-left) */}
			<path d="M6.5 3.5c.35 1.65.85 2.15 2.5 2.5-1.65.35-2.15.85-2.5 2.5-.35-1.65-.85-2.15-2.5-2.5 1.65-.35 2.15-.85 2.5-2.5Z" />
			{/* Secondary star dots aligned cleanly beneath */}
			<circle cx="6.5" cy="12.5" r="1.25" fill="currentColor" stroke="none" />
			<circle cx="6.5" cy="18" r="1.25" fill="currentColor" stroke="none" />
			{/* Catalogue index lines */}
			<path d="M12 6h8" />
			<path d="M11 12.5h9" />
			<path d="M11 18h6.5" />
		</svg>
	);
}

/** Bespoke daylight (Paper) icon. */
function PaperLampIcon({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className}>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 3.5v2M12 18.5v2M4.5 12h2M17.5 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M17.7 6.3l-1.4 1.4M7.7 16.3l-1.4 1.4" />
		</svg>
	);
}

/** Bespoke evening (Chalk) crescent + star icon. */
function ChalkEveningIcon({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className}>
			<path d="M19 14.5A7.2 7.2 0 0 1 9.5 5a7.2 7.2 0 1 0 9.5 9.5Z" />
			<path d="M17.5 5.5v2M16.5 6.5h2" />
		</svg>
	);
}

/** Bespoke classroom calibration sliders icon. */
function RoomControlsIcon({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className}>
			<path d="M4.5 7.5h15M4.5 16.5h15" />
			<circle cx="9.5" cy="7.5" r="2.2" fill="var(--board-deep)" />
			<circle cx="15" cy="16.5" r="2.2" fill="var(--board-deep)" />
		</svg>
	);
}

/** One door link (Sky / Arena): real Next.js <Link> for prefetch, middle-click,
 *  screen-reader link lists, and NavigationPendingProvider intent registration. */
function RailLink({
	href,
	label,
	ariaLabel,
	tooltip,
	hint,
	active,
	onClick,
	testId,
	children,
}: {
	href: string;
	label: string;
	ariaLabel?: string;
	tooltip?: string;
	hint?: React.ComponentProps<typeof Hint>["action"];
	active?: boolean;
	onClick?: () => void;
	testId: string;
	children: React.ReactNode;
}) {
	return (
		<Hint label={tooltip ?? ariaLabel ?? label} action={hint} side="right">
			<Link
				href={href}
				aria-label={ariaLabel ?? label}
				aria-current={active ? "page" : undefined}
				data-testid={testId}
				onClick={(e) => {
					blurAfterPointerClick(e);
					onClick?.();
				}}
				className={cn(
					"lh-no-drag flex w-[68px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 font-ui text-[var(--dust)] transition-[background-color,color,transform] duration-150 hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)] active:scale-[0.97]",
					active && "bg-[var(--ink-wash)] text-[var(--ink)] hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]",
				)}
			>
				{children}
				<span className="text-[length:var(--lh-ui-meta)] leading-none font-medium">{label}</span>
			</Link>
		</Hint>
	);
}

/** One door: icon + 12px sentence-case label below it so wayfinding takes zero guessing. */
function RailButton({
	label,
	ariaLabel,
	tooltip,
	hint,
	active,
	onClick,
	onPointerEnter,
	testId,
	dashed = false,
	children,
}: {
	label: string;
	ariaLabel?: string;
	tooltip?: string;
	hint?: React.ComponentProps<typeof Hint>["action"];
	active?: boolean;
	onClick?: () => void;
	onPointerEnter?: () => void;
	testId: string;
	dashed?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Hint label={tooltip ?? ariaLabel ?? label} action={hint} side="right">
			<button
				type="button"
				aria-label={ariaLabel ?? label}
				data-testid={testId}
				aria-pressed={active}
				onClick={(e) => {
					blurAfterPointerClick(e);
					onClick?.();
				}}
				onPointerEnter={onPointerEnter}
				onFocus={onPointerEnter}
				className={cn(
					"lh-no-drag flex w-[68px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 font-ui text-[var(--dust)] transition-[background-color,color,transform] duration-150 hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)] active:scale-[0.97]",
					active && "bg-[var(--ink-wash)] text-[var(--ink)] hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]",
					dashed && "mb-2 border border-dashed border-[var(--line-strong)] text-[var(--chalk)]",
				)}
			>
				{children}
				<span className="text-[length:var(--lh-ui-meta)] leading-none font-medium">{label}</span>
			</button>
		</Hint>
	);
}

export function RoomRail(p: RoomRailProps) {
	const homeActive = p.pathname === "/" && !p.activeSheet;
	const onChat = p.pathname.startsWith("/chat/");
	const lessonsActive =
		p.activeSheet === "lessons" ||
		(!p.activeSheet && onChat && (!p.activeSessionKind || p.activeSessionKind === "teach"));
	const practiceActive =
		p.activeSheet === "practice" ||
		(!p.activeSheet && onChat && p.activeSessionKind === "practice");
	const curriculaActive =
		p.activeSheet === "curricula" ||
		(!p.activeSheet && p.pathname.startsWith("/curricula"));
	return (
		<nav
			aria-label="The room"
			data-testid="room-rail"
			className="relative z-50 hidden w-[84px] shrink-0 flex-col items-center gap-1 border-r border-[var(--line)]/60 bg-[var(--board-deep)] py-3.5 min-[760px]:flex [.lh-electron[data-lh-platform=darwin]_&]:pt-[calc(2.5rem/var(--lh-zoom))]"
		>
			<Hint label="Home" side="right">
				<Link
					href="/"
					aria-label="Home"
					data-testid="rail-home"
					aria-current={homeActive ? "page" : undefined}
					onClick={(e) => {
						blurAfterPointerClick(e);
						p.onHome?.();
					}}
					className={cn(
						"lh-no-drag mb-1.5 flex w-[68px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 font-ui transition-[background-color,color,transform] duration-150 active:scale-[0.97]",
						homeActive
							? "bg-[var(--ink-wash)] text-[var(--ink)]"
							: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]",
					)}
				>
					<BrandMark className="size-[22px] text-[var(--ink)]" />
					<span className="text-xs leading-none font-medium">Home</span>
				</Link>
			</Hint>
			<RailButton
				label="Curricula"
				testId="rail-curricula"
				active={curriculaActive}
				onClick={p.onToggleCurricula ?? (() => {})}
			>
				<CurriculaPathIcon className="size-[19px]" />
			</RailButton>
			<RailButton
				label="Lessons"
				hint="toggle-sidebar"
				testId="rail-lessons"
				active={lessonsActive}
				onClick={p.onToggleLessons}
			>
				<BookOpenIcon aria-hidden strokeWidth={1.75} className="size-[19px]" />
			</RailButton>
			<RailButton
				label="Practice"
				testId="rail-practice"
				active={practiceActive}
				onClick={p.onTogglePractice}
			>
				<TargetIcon aria-hidden strokeWidth={1.75} className="size-[19px]" />
			</RailButton>
			<RailLink
				href="/knowledge"
				label="Sky"
				ariaLabel="Your Sky"
				tooltip="Your Sky"
				hint="jump-graph"
				testId="rail-knowledge"
				active={p.pathname.startsWith("/knowledge") && !p.activeSheet}
				onClick={p.onKnowledge}
			>
				<KnowledgeConstellationIcon className="size-[19px]" />
			</RailLink>
			{p.onSearch && (
				<RailButton
					label="Search"
					ariaLabel="Search across curricula, Your Sky, lessons, and side notes"
					tooltip="Search"
					hint="global-search"
					testId="rail-search"
					onClick={p.onSearch}
				>
					<SearchIcon aria-hidden strokeWidth={1.75} className="size-[19px]" />
				</RailButton>
			)}
			{p.sessionRoomDoors?.map((door) => (
				<RailLink
					key={door.id}
					href={door.href}
					label={door.label}
					testId={`rail-${door.id}`}
					active={!p.activeSheet && door.active}
					onClick={door.onClick}
				>
					{door.iconSvg ? (
						<SafeSvgIcon svg={door.iconSvg} className="size-[19px] [&>svg]:size-[19px]" />
					) : (
						<FlagIcon aria-hidden strokeWidth={1.75} className="size-[19px]" />
					)}
				</RailLink>
			))}
			{p.pluginDoors?.map((door) => (
				<RailButton
					key={door.id}
					label={door.label}
					ariaLabel={door.title}
					tooltip={door.title}
					testId={`rail-plugin-${door.id}`}
					active={door.active}
					onClick={door.onClick}
				>
					{door.iconSvg ? (
						<SafeSvgIcon svg={door.iconSvg} className="size-[19px] [&>svg]:size-[19px]" />
					) : (
						<BlocksIcon aria-hidden strokeWidth={1.75} className="size-[19px]" />
					)}
				</RailButton>
			))}
			<div className="lh-drag w-full flex-1" aria-hidden="true" />
			<RailButton
				label={p.mode === "dark" ? "Paper" : "Chalk"}
				ariaLabel={p.mode === "dark" ? "Switch to Paper" : "Switch to Chalk"}
				tooltip={p.mode === "dark" ? "Switch to Paper" : "Switch to Chalk"}
				testId="rail-lights"
				onClick={p.onSwitchLights}
			>
				{p.mode === "dark" ? (
					<PaperLampIcon className="size-[18px]" />
				) : (
					<ChalkEveningIcon className="size-[18px]" />
				)}
			</RailButton>
			<RailButton label="Settings" hint="open-settings" testId="rail-settings" onClick={p.onSettings} onPointerEnter={p.onSettingsHover}>
				<RoomControlsIcon className="size-[18px]" />
			</RailButton>
		</nav>
	);
}
