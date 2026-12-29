"use client";

/**
 * MARKDOWN BLOCKS, MELTED INTO THE MESSAGE (owner wave, 2026-09-19): the
 * boxed streamdown chrome — the double-framed tables (border + sidebar bg +
 * a second inner border + copy/download/fullscreen button rows), the mermaid
 * container (border box + mono label header + action pill + inner border +
 * in-chart zoom buttons), the code header bars — is REPLACED by this
 * component set, wired into Streamdown via its `components` prop:
 *
 * - Tables: a plain PROSE table (no box, no sidebar bg, no buttons bar) —
 *   hairline row rules + a stronger header underline (globals.css), wide
 *   tables scroll inside the column.
 * - Mermaid: the bare chart, part of the message — no label, no container,
 *   no zoom pill (zoom/pan lives in the session-scoped focus overlay now).
 * - Code: streamdown's CodeBlock skeleton keeps the shiki plumbing, but the
 *   container melts (subtle bg tint, no border, no header — globals.css) and
 *   the buttons go.
 * - Display math: untouched visually, but gains the corner copy.
 *
 * THE ONE AFFORDANCE (user-decided): a small muted COPY icon at each block's
 * top-right corner, revealed on hover — copying the SOURCE (table →
 * Markdown, code → text, mermaid → chart source, math → the raw TeX). It
 * never fakes a table column or shifts layout, and hover-reveal keeps the
 * reading surface clean — the whole point of the melt. Text selection stays
 * free: the icon lives in dead corner space. Mermaid additionally gets an
 * EXPAND icon (opens the session overlay) when a chat page is mounted.
 */

import { cloneElement, createContext, isValidElement, use, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { BookOpenIcon, CheckIcon, CopyIcon, ExternalLinkIcon, MessageSquareTextIcon, StickyNoteIcon } from "lucide-react";
import { KnowledgeConstellationIcon } from "@/components/room-rail";
import { InlineRichText } from "@/components/inline-math-text";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	CodeBlock,
	extractTableDataFromElement,
	tableDataToMarkdown,
	useIsCodeFenceIncomplete,
} from "streamdown";
import type { ExtraProps } from "streamdown";
import { MERMAID_FONT_SIZE, renderMermaid } from "@/components/mermaid-render";
import { ExhibitStage } from "@/components/exhibit-stage";
import { MermaidError } from "@/components/mermaid-error";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { chartSize, useChartFont, useSessionMermaid } from "@/components/session-mermaid-context";
import { downloadFile } from "@/components/artifacts/download";
import { BUILTIN_MERMAID_LANGUAGE } from "@/components/plugin-renderer-meta";
import { PluginCodeBlock } from "@/components/plugin-code-block";
import { MarkdownReferenceContext } from "@/components/platform/markdown-reference-context";
import { serializeStandaloneSvg } from "@/lib/svg-export";
import {
	chatKindDisplayNoun,
	formatChatPillLabel,
	formatSourcePillLabel,
	parseFenceSlotMeta,
	parseReferenceHref,
	referenceDisplayLabel,
	resolveExhibitStageBand,
	type ParsedReference,
} from "@/src/core";

/** Local rendering profile for host-mounted, display-only Markdown. Ordinary
 * transcript rendering (including SSR/static Streamdown) stays interactive. */
export const MarkdownDisplayOnlyContext = createContext(false);

/** Controls whether display-only Markdown mounts registered plugin code-block
 * renderers (e.g. TikZ, SMILES, ABC) in display-only mode. Ordinary interactive
 * transcripts always mount plugin code blocks; isolated raw snapshots default off. */
export const MarkdownPluginCodeBlocksContext = createContext(true);

// ─── The one affordance: the hover-reveal corner copy ────────────────────────

import { useCopyFeedback } from "@/components/clipboard";

/** A small muted copy icon for a block's top-right corner. The CONSUMER'S
 *  wrapper carries `group/md relative` (a NAMED group — the message container
 *  is also a `group`, and an unnamed group-hover would light EVERY corner in
 *  the message at once, the all-at-once the owner saw) and positions this
 *  via className; the icon self-hides until hover (opacity-0 →
 *  group-hover/md:opacity-100). Copies getText() on click; the icon flips
 *  to a check for a beat — enough feedback on its own (a "Copied" pill was
 *  tried and removed by owner ask, 2026-09-19). */
export function CopyCorner({
	getText,
	label,
	className,
}: {
	getText: () => string;
	label: string;
	className?: string;
}) {
	const { copied, copy } = useCopyFeedback(1500);
	return (
		<span className={cn("relative inline-flex", className)}>
			<button
				type="button"
				aria-label={label}
				data-testid="md-copy"
				className="flex size-6 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center rounded-md text-muted-foreground/70 opacity-0 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/md:opacity-100"
				onClick={(e) => {
					blurAfterPointerClick(e);
					void copy(getText());
				}}
			>
				{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
			</button>
		</span>
	);
}

// ─── Code + mermaid fences (the Streamdown `code` override) ──────────────────

/** The fence source from a code element's children — a bare string in the
 *  common case; an element wrapping a string when rehype nests it. Pure. */
export function codeSource(children: ReactNode): string {
	if (typeof children === "string") return children;
	if (typeof children === "number") return String(children);
	if (isValidElement(children)) {
		const inner = (children.props as { children?: ReactNode }).children;
		if (typeof inner === "string") return inner;
	}
	return "";
}

/** Mermaid, in the message flow (Initiative 20 — Unified Exhibit Stage):
 *  renders synchronously via pele inside one persistent full-reading-width
 *  `<ExhibitStage kind="diagram" sizing="min-band" />` with always-visible
 *  bottom utility controls (`Copy source`, standalone `Download SVG`, and
 *  `Expand` — zero hover-only traps on touch devices). */
function MermaidInline({ chart, meta }: { chart: string; meta?: string }) {
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const chartId = useId();
	const holderRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = useState(0);
	const overlay = useSessionMermaid();
	const incomplete = useIsCodeFenceIncomplete();
	const { fontFamily: chartFont, fontEpoch } = useChartFont(holderRef);
	const fenceHints = useMemo(() => parseFenceSlotMeta(meta), [meta]);
	const band = resolveExhibitStageBand({ preset: "diagram", aspect: fenceHints.aspect });
	const rendered = useMemo(() => {
		if (incomplete) return null;
		void attempt;
		void fontEpoch;
		return renderMermaid(chart, chartFont, `md-${chartId}`);
	}, [chart, incomplete, chartFont, fontEpoch, chartId, attempt]);
	const svg = rendered?.svg ?? null;
	const error = rendered?.error ?? null;
	// Express the holder's cap in `em` (natural svg width / 16px base font)
	// while globals.css gives svg.pele `width: 100%`, so diagram text tracks
	// the live session reading font size and shrinks to fit narrow columns.
	const capEm = useMemo(() => (svg ? chartSize(svg).w / MERMAID_FONT_SIZE : null), [svg]);

	if (!incomplete && error !== null) {
		return <MermaidError chart={chart} error={error} retry={() => setAttempt((a) => a + 1)} displayOnly={displayOnly} />;
	}

	const handleDownload = () => {
		const liveSvg = holderRef.current?.querySelector("svg");
		const payload = liveSvg
			? serializeStandaloneSvg(liveSvg, { backdropElement: viewportRef.current })
			: (svg ?? "");
		if (!payload) return;
		downloadFile("diagram.svg", payload, "image/svg+xml");
	};

	const openOverlay = overlay ? () => overlay.openMermaid(chart) : undefined;

	return (
		<ExhibitStage
			kind="diagram"
			sizing="min-band"
			band={band}
			loaded={!incomplete}
			label="Diagram"
			pendingLabel="Drawing diagram…"
			displayOnly={displayOnly}
			viewportRef={viewportRef}
			contentClassName="p-4 sm:p-5"
			testId="md-mermaid"
			copySource={
				!incomplete
					? {
							getText: () => chart,
							label: "Copy diagram source",
							hint: "Copy source",
							testId: "md-copy",
						}
					: undefined
			}
			download={
				!incomplete && svg
					? {
							onClick: handleDownload,
							label: "Download diagram as SVG",
							hint: "Download SVG",
							testId: "md-mermaid-download",
						}
					: undefined
			}
			expand={
				!incomplete && openOverlay
					? {
							onClick: openOverlay,
							label: "Expand diagram",
							hint: "Expand",
							testId: "md-mermaid-expand",
						}
					: undefined
			}
			onCanvasExpand={!incomplete ? openOverlay : undefined}
		>
			{!incomplete ? (
				// data-streamdown="mermaid" keeps the house CSS hook (the svg
				// width/max-width rules in globals.css) alive for this app-owned block.
				<div data-streamdown="mermaid" className="w-full">
					<div
						ref={holderRef}
						className="mx-auto flex w-full justify-center"
						style={capEm === null ? undefined : { maxWidth: `${capEm}em` }}
						dangerouslySetInnerHTML={{ __html: svg ?? "" }}
					/>
				</div>
			) : undefined}
		</ExhibitStage>
	);
}

/** The Streamdown `code` override: inline code passes through with the
 *  house inline classes; block fences split — mermaid renders as the bare
 *  chart above, everything else delegates to streamdown's exported
 *  CodeBlock (shiki highlighting + line numbers preserved) inside a
 *  hover-copy wrapper, with NO children so its sticky button row never
 *  mounts. The container/look is CSS-melted in globals.css
 *  (data-streamdown="code-block"…). */
export function MarkdownCode(props: ComponentProps<"code"> & ExtraProps) {
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const allowPluginCodeBlocks = useContext(MarkdownPluginCodeBlocksContext);
	const incomplete = useIsCodeFenceIncomplete();
	const { children, className, node, ...rest } = props;

	// Inline code: no data-block (the pre handler stamps block fences only).
	if (!("data-block" in props)) {
		return (
			<code className={cn("rounded px-1.5 py-0.5 font-mono text-sm text-(--lh-ink-code)", className)} data-streamdown="inline-code" {...rest}>
				{children}
			</code>
		);
	}

	const language = /language-([^\s]+)/.exec(className ?? "")?.[1] ?? "";
	const meta = (node?.properties?.metastring as string | undefined) ?? "";
	const source = codeSource(children);

	if (language === BUILTIN_MERMAID_LANGUAGE) return <MermaidInline chart={source} meta={meta} />;

	const startMatch = /startLine=(\d+)/.exec(meta);
	const startLine = startMatch ? Number.parseInt(startMatch[1]!, 10) : undefined;
	const lineNumbers = !/\bnoLineNumbers\b/.test(meta);
	const fallback = (
		<div className="group/md relative" data-testid="md-code">
			{!displayOnly && <CopyCorner className="absolute top-1.5 right-2 z-10" getText={() => source} label="Copy code" />}
			<CodeBlock
				code={source}
				language={language}
				className={className}
				isIncomplete={incomplete}
				startLine={startLine !== undefined && startLine >= 1 ? startLine : undefined}
				lineNumbers={lineNumbers}
			/>
		</div>
	);
	return displayOnly && !allowPluginCodeBlocks
		? fallback
		: <PluginCodeBlock language={language} source={source} meta={meta} incomplete={incomplete} fallback={fallback} displayOnly={displayOnly} />;
}

// ─── Key-idea callouts (the Streamdown `blockquote` override) ────────────────

/** GitHub-style alert markers — the syntax the models already know from a
 *  million READMEs. The PROMPT teaches only [!IMPORTANT] (one emphasis
 *  device, one meaning: load-bearing); the renderer accepts all five and
 *  boxes them identically — a stray [!NOTE] still meant "this deserves
 *  emphasis", and a literal marker line must never leak as text (owner
 *  design, callout round 2026-10-07). */
const ALERT_MARKER_RE = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

export interface ParsedAlert {
	kind: string;
	/** The blockquote children with the marker line stripped — prose intact. */
	children: ReactNode;
}

const significant = (c: ReactNode) => c !== null && c !== undefined && c !== "" && !(typeof c === "string" && c.trim() === "");

/** The element's markdown tag — Streamdown wraps every block in its own
 *  styled component (MarkdownParagraph, …), so the React type is rarely
 *  the raw "p": the hast node carried in props tells the truth. */
function markdownTag(el: React.ReactElement): string | null {
	if (typeof el.type === "string") return el.type;
	const node = (el.props as { node?: { tagName?: string } }).node;
	return node?.tagName ?? null;
}

/** Pure: does this blockquote open with a GitHub alert marker? Returns the
 *  kind and the children with the marker line removed (the marker's own
 *  paragraph dropped entirely when it stands alone — `> [!IMPORTANT]` then
 *  a blank quote line then content; a standalone marker also drops the
 *  <br> hard-break artifact that carried its line break). Non-alert
 *  blockquotes pass through untouched. Exported for hermetic tests. */
export function parseAlertMarker(children: ReactNode): ParsedAlert | null {
	const list = Array.isArray(children) ? children : [children];
	const para = list.find(significant);
	if (!isValidElement(para) || markdownTag(para) !== "p") return null;
	const inner = (para.props as { children?: ReactNode }).children;
	const innerList = Array.isArray(inner) ? inner : [inner];
	const lead = innerList.find(significant);
	if (typeof lead !== "string") return null;
	const match = ALERT_MARKER_RE.exec(lead);
	if (!match) return null;
	const kind = match[1]!.toLowerCase();
	const stripped = lead.slice(match[0].length);
	// Rebuild the paragraph without the marker line; drop it entirely when
	// the marker stood alone (nothing but the marker text in the paragraph).
	const leadIdxInner = innerList.indexOf(lead);
	const hasFollowing = innerList.some((c, i) => i > leadIdxInner && significant(c));
	let rebuiltPara: ReactNode = null;
	if (stripped.trim() !== "" || hasFollowing) {
		let rest = innerList.map((c) => (c === lead ? (stripped === "" ? null : stripped) : c));
		if (stripped === "") {
			// the hard-break <br> that ended the marker line is now leading junk
			while (rest.length && (rest[0] === null || (isValidElement(rest[0]) && markdownTag(rest[0]) === "br"))) rest = rest.slice(1);
		}
		rebuiltPara = cloneElement(para, {}, ...rest);
	}
	const leadIdx = list.indexOf(para);
	const restChildren = [...list.slice(0, leadIdx), ...(rebuiltPara ? [rebuiltPara] : []), ...list.slice(leadIdx + 1)];
	return { kind, children: restChildren };
}

/** The key-idea callout (owner rulings, 2026-10-07): SHARP corners, a white
 *  stroke, NO background, NO label, NO icon — just the outline. The box
 *  hugs its text (width: fit-content, capped at the column) instead of
 *  stretching full-width into empty space. */
export function MarkdownBlockquote(props: ComponentProps<"blockquote"> & ExtraProps) {
	const { children, node, ...rest } = props;
	const alert = parseAlertMarker(children);
	if (!alert) {
		// Plain quote — Streamdown's own styling, restored by hand: overriding
		// `blockquote` displaced its styled component (the classes below are
		// its verbatim defaults), and bare <blockquote> rendered unstyled
		// (owner report, 2026-10-07).
		return (
			<blockquote
				{...rest}
				className="my-4 border-l-4 border-muted-foreground/30 pl-4 text-muted-foreground italic"
				data-streamdown="blockquote"
			>
				{children}
			</blockquote>
		);
	}
	return (
		<div
			data-testid="md-callout"
			data-alert-kind={alert.kind}
			className="my-4 w-fit max-w-full border border-line-strong px-4 py-3 [&> :first-child]:mt-0 [&> :last-child]:mb-0"
		>
			{alert.children}
		</div>
	);
}

// ─── Tables (the Streamdown `table` override) ────────────────────────────────

/** A plain PROSE table: no wrapper box, no button rows — just the table
 *  (streamdown's inner cells keep their padding/typography; the hairline
 *  rules live in globals.css on the data-streamdown attributes) inside a
 *  horizontal-scroller for wide ones, with the corner copy. The copy
 *  serializes the REAL DOM table (the library's own extractor → Markdown). */
export function MarkdownTable(props: ComponentProps<"table"> & ExtraProps) {
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const { children, node, ...rest } = props;
	const ref = useRef<HTMLTableElement>(null);
	return (
		<div className="group/md relative my-4" data-testid="md-table">
			{!displayOnly && <CopyCorner
				// Contained in the table's top-right corner (owner note, 2026-09-19:
				// the old -top-3 lifted only half the 24px button above the 12px
				// offset, so it straddled the top outline). 4px inset, z above the
				// cells it hovers over; the scroll container stays under it (the
				// corner is fixed to the wrapper, not the scrolling table).
				className="absolute top-1 right-1 z-10"
				label="Copy table"
				getText={() => (ref.current ? tableDataToMarkdown(extractTableDataFromElement(ref.current)) : "")}
			/>}
			<div className="overflow-x-auto">
				<table
					ref={ref}
					// No text-sm here — the table text runs at the session prose size
				// (owner note, 2026-09-19: streamdown's cells pin their own text-sm
				// 12.5px; globals.css overrides cells to inherit, so tables match the
				// 16px chat text for a consistent look).
					className="w-full border-collapse"
					data-streamdown="table"
					{...rest}
				>
					{children}
				</table>
			</div>
		</div>
	);
}

// ─── Display math (the Streamdown `span` override) ────────────────────────────

/** KaTeX display equations are wrapped in a SPAN.katex-display (rehype-katex
 *  renders them as spans with display:block CSS — NOT divs; verified in the
 *  static render). They gain the corner copy (the raw TeX — KaTeX embeds it
 *  in the MathML <annotation>; read from the DOM on click, no re-parse).
 *  Every other span passes through untouched. */
export function MathDisplay(props: ComponentProps<"span"> & ExtraProps) {
	const displayOnly = useContext(MarkdownDisplayOnlyContext);
	const { children, className, node, ...rest } = props;
	const ref = useRef<HTMLSpanElement>(null);
	if (!className?.includes("katex-display")) {
		return (
			<span className={className} {...rest}>
				{children}
			</span>
		);
	}
	return (
		// BLOCK, not inline: the katex-display child is itself display:block
		// (KaTeX's CSS), and an inline wrapper around a block child gets
		// FRAGMENTED by the anonymous-block rules — the absolutely positioned
		// corner then has no clean containing block and pointer events never
		// land on it (owner report: the math corner neither highlights on hover
		// nor copies; everything else works). display:block gives the corner a
		// real box; z-10 keeps it above the equation spans it overlays.
		<span className="group/md relative block z-0" data-testid="md-math">
			{!displayOnly && <CopyCorner
				className="absolute top-0 right-0 z-10"
				label="Copy equation source"
				getText={() =>
					ref.current?.querySelector(".katex[data-tex]")?.getAttribute("data-tex") ??
					ref.current?.querySelector("annotation")?.textContent ??
					""
				}
			/>}
			<span ref={ref} className={className} {...rest}>
				{children}
			</span>
		</span>
	);
}

// ─── The stable override set (module identity: Streamdown is memoized) ────────

/** Bold as the REAL element (appearance fix, 2026-09-23): streamdown's
 *  default `strong` renders `<span class="font-semibold" data-streamdown=
 *  "strong">` — and `.lh-prose :where(strong, b)` matches strong/b
 *  ELEMENTS, so neither the factory ink (#ee928c) nor a settings
 *  boldColor ever landed on bold text (italic worked: streamdown leaves
 *  `em` native). Rendering the semantic element restores screen-reader
 *  emphasis AND lets the designed token rule apply unmodified — color
 *  --lh-ink-strong, weight 700 (beating the old 600 utility). */
export function MarkdownStrong(props: ComponentProps<"strong"> & ExtraProps) {
	const { children, className, node, ...rest } = props;
	return (
		<strong data-streamdown="strong" className={className} {...rest}>
			{children}
		</strong>
	);
}

function ReferenceKindIcon({ kind }: { kind: ParsedReference["kind"] }) {
	switch (kind) {
		case "sky":
			return <KnowledgeConstellationIcon className="size-[0.9em] shrink-0 opacity-85" />;
		case "chat":
			return <MessageSquareTextIcon aria-hidden="true" className="size-[0.82em] shrink-0 opacity-80" />;
		case "source":
			return <BookOpenIcon aria-hidden="true" className="size-[0.82em] shrink-0 opacity-80" />;
		case "note":
			return <StickyNoteIcon aria-hidden="true" className="size-[0.82em] shrink-0 opacity-80" />;
	}
}

const REF_PILL_BASE_CLASS =
	"mx-[0.12em] inline-flex max-w-full items-center gap-1 rounded-md border border-[color-mix(in_oklab,var(--ink)_30%,var(--line))] bg-[var(--ink-wash)] px-1.5 py-[0.06em] align-[0.04em] font-ui text-[0.78em] font-medium leading-[1.35] text-[var(--ink)] no-underline";

const NOOP_SUBSCRIBE = () => () => {};

/** First-class inked link for all Markdown prose and reference briefs:
 *  intercepts `#ref-<kind>/...` links produced by `remarkCitations` via
 *  `MarkdownReferenceContext` (keeping `mdComponents` module-stable so
 *  `StableStreamdownBlock` memoization is never busted), and renders ordinary
 *  links with student `--ink` styling and safe external tab navigation. */
export function MarkdownLink(props: ComponentProps<"a"> & ExtraProps) {
	const { children, className, href, node, ...rest } = props;
	const displayOnly = use(MarkdownDisplayOnlyContext);
	const refCtx = use(MarkdownReferenceContext);
	const parsedRef = typeof href === "string" ? parseReferenceHref(href) : null;
	const skyNodeId = parsedRef?.kind === "sky" ? parsedRef.id : null;
	const sourceId = parsedRef?.kind === "source" ? parsedRef.id : null;
	const chatId = parsedRef?.kind === "chat" ? parsedRef.chatId : null;

	const resolvedSkyName = useSyncExternalStore(
		skyNodeId && refCtx?.subscribeSkyLabels ? refCtx.subscribeSkyLabels : NOOP_SUBSCRIBE,
		() => (skyNodeId ? refCtx?.getSkyLabel?.(skyNodeId) : undefined),
		() => undefined,
	);

	const resolvedSourceTitle = useSyncExternalStore(
		sourceId && refCtx?.subscribeSourceLabels ? refCtx.subscribeSourceLabels : NOOP_SUBSCRIBE,
		() => (sourceId ? refCtx?.getSourceLabel?.(sourceId) : undefined),
		() => undefined,
	);

	const resolvedChatMeta = useSyncExternalStore(
		chatId && refCtx?.subscribeChatLabels ? refCtx.subscribeChatLabels : NOOP_SUBSCRIBE,
		() => (chatId ? refCtx?.getChatMeta?.(chatId) : undefined),
		() => undefined,
	);

	useEffect(() => {
		if (skyNodeId) refCtx?.requestSkyLabel?.(skyNodeId);
	}, [skyNodeId, refCtx]);

	useEffect(() => {
		if (sourceId) refCtx?.requestSourceLabel?.(sourceId);
	}, [sourceId, refCtx]);

	useEffect(() => {
		if (chatId) refCtx?.requestChatLabel?.(chatId);
	}, [chatId, refCtx]);

	if (parsedRef) {
		const fallbackLabel = referenceDisplayLabel(parsedRef);
		const chatCleanTitle =
			parsedRef.kind === "chat" && typeof resolvedChatMeta?.title === "string"
				? resolvedChatMeta.title.trim()
				: "";
		const chatNoun = parsedRef.kind === "chat" ? chatKindDisplayNoun(resolvedChatMeta?.kind) : "";
		const hydratedLabel =
			parsedRef.kind === "sky"
				? resolvedSkyName
				: parsedRef.kind === "source" && resolvedSourceTitle
					? formatSourcePillLabel(resolvedSourceTitle, parsedRef)
					: parsedRef.kind === "chat" && resolvedChatMeta
						? formatChatPillLabel(resolvedChatMeta)
						: undefined;
		const label = hydratedLabel || fallbackLabel;
		const interactive = !displayOnly && !refCtx?.disabled && typeof refCtx?.onOpen === "function";
		const labelNode = (
			<span className={hydratedLabel ? "max-w-[26ch] truncate" : undefined}>
				<InlineRichText text={label} />
			</span>
		);
		const tooltip =
			parsedRef.kind === "sky"
				? interactive
					? resolvedSkyName
						? `${resolvedSkyName} — Preview star`
						: "Preview star"
					: resolvedSkyName
						? `${resolvedSkyName} (${parsedRef.raw})`
						: parsedRef.raw
				: parsedRef.kind === "source"
					? interactive
						? resolvedSourceTitle
							? `${label} — Preview source`
							: "Preview source"
						: resolvedSourceTitle
							? `${label} (${parsedRef.raw})`
							: parsedRef.raw
					: parsedRef.kind === "chat"
						? interactive
							? chatCleanTitle
								? `${chatCleanTitle} — Preview ${chatNoun.toLowerCase()}`
								: "Preview session"
							: chatCleanTitle
								? `${chatCleanTitle} (${parsedRef.raw})`
								: parsedRef.raw
						: interactive
							? "Preview note"
							: parsedRef.raw;
		if (!interactive) {
			return (
				<span
					data-testid="md-ref-pill"
					data-ref-kind={parsedRef.kind}
					data-ref-disabled="true"
					title={tooltip}
					className={cn(REF_PILL_BASE_CLASS, "cursor-default opacity-80", className)}
				>
					<ReferenceKindIcon kind={parsedRef.kind} />
					{labelNode}
				</span>
			);
		}
		return (
			<Hint label={tooltip} side="top">
				<button
					type="button"
					data-testid="md-ref-pill"
					data-ref-kind={parsedRef.kind}
					aria-label={tooltip}
					onClick={(e) => {
						e.preventDefault();
						const rect = e.currentTarget.getBoundingClientRect();
						blurAfterPointerClick(e);
						void refCtx.onOpen?.(parsedRef, {
							left: rect.left,
							right: rect.right,
							top: rect.top,
							bottom: rect.bottom,
							width: rect.width,
							height: rect.height,
						});
					}}
					className={cn(
						REF_PILL_BASE_CLASS,
						"cursor-pointer transition-colors hover:border-[var(--ink)]/55 hover:bg-[color-mix(in_oklab,var(--ink)_18%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ink)]",
						className,
					)}
				>
					<ReferenceKindIcon kind={parsedRef.kind} />
					{labelNode}
				</button>
			</Hint>
		);
	}

	const isExternal = typeof href === "string" && /^https?:\/\//i.test(href);
	return (
		<a
			href={href}
			target={isExternal ? "_blank" : rest.target}
			rel={isExternal ? "noopener noreferrer" : rest.rel}
			data-streamdown="link"
			className={cn(
				"cursor-pointer rounded-[3px] text-[var(--ink)] underline decoration-[color-mix(in_oklab,var(--ink)_48%,transparent)] underline-offset-[3px] transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_10%,transparent)] hover:decoration-[var(--ink)]",
				className,
			)}
			{...rest}
		>
			{children}
			{isExternal && (
				<ExternalLinkIcon
					aria-hidden="true"
					className="ml-0.5 inline-block size-[0.76em] align-[-0.08em] opacity-75"
				/>
			)}
		</a>
	);
}

export const mdComponents = {
	a: MarkdownLink,
	code: MarkdownCode,
	table: MarkdownTable,
	span: MathDisplay,
	strong: MarkdownStrong,
	blockquote: MarkdownBlockquote,
};
