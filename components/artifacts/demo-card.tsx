"use client";

import { VOICE } from "@/components/teacher-voice";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Patch } from "@/components/board/patch";
import { DemoShell } from "@/components/artifacts/demo-shell";
import { AssetFocusStage } from "@/components/platform/asset-focus-stage";
import { useAppearance } from "@/components/settings/appearance";
import { ChatActionsContext } from "@/components/chat-actions-context";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { DispatchCard } from "@/components/artifacts/dispatch-card";
import { cn } from "@/lib/utils";
import {
	EXHIBIT_STAGE_BAND_TOKENS,
	pxToRem,
	readToolSlotHints,
	resolveExhibitStageBand,
	resolveTheme,
	themeVars,
	type ArtifactPartProps,
	type DemoResult,
	type DemoSize,
} from "@/src/core";

/**
 * Demo artifact card (Initiative 20 — Unified Exhibit Stage):
 *
 *   - Pending / paused / delivered all mount inside ONE persistent full-reading-width
 *     `<DemoShell>` (`<ExhibitStage kind="demo" sizing="min-band" />`), keeping the
 *     exact same `<figure>` DOM node across `pending → paused → delivered` so the
 *     `240ms` veil crossfade plays smoothly without remounting, and retiring the
 *     legacy `-mx-[160px]` wide-bleed override.
 *   - Single-boot `srcDoc`: `buildDemoThemeStyle()` derives tokens directly from
 *     `themeVars(colors, resolvedMode)` via `useAppearance()` (byte-identical SSR &
 *     client hydration, zero post-mount iframe double-reload, full custom-theme fidelity).
 *   - Manual invert toggle uses calibrated `.lh-svg-dark-adapt` (zero `#000000` crush).
 *   - Bottom utility rail houses `[Invert · Download HTML · Look closer]`; `Look closer`
 *     opens the 960px `DemoSheet` right drawer.
 */

// ─── bridge injection + message handling (pure, testable) ───────────────────

export const DEMO_BRIDGE_SCRIPT = `<script>(function(){
var send=function(m){try{parent.postMessage(m,"*")}catch(e){}};
var post=function(){
var b=document.body;
if(!b){send({type:"demo-resize",height:document.documentElement.scrollHeight});return}
var h=Math.max(b.scrollHeight,b.getBoundingClientRect().height);
var cs=getComputedStyle(b);
h+=(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0);
send({type:"demo-resize",height:Math.ceil(h)})
};
if(typeof ResizeObserver!=="undefined"){new ResizeObserver(post).observe(document.documentElement)}
window.addEventListener("resize",post);
window.addEventListener("load",post);
window.addEventListener("error",function(e){send({type:"demo-error",message:e.message||String(e)})});
setTimeout(post,50);
setTimeout(post,400);
})();</script>`;

export interface DemoThemeTokens {
	mode: "light" | "dark";
	board: string;
	boardRaised: string;
	chalk: string;
	chalkSoft: string;
	dust: string;
	line: string;
	ink: string;
	inkWash: string;
	tick: string;
	miss: string;
	caution: string;
}

/** Builds a non-invasive <style> tag exposing Chalk & Sky's live classroom
 *  tokens (`--board`, `--chalk`, `--ink`, …) inside sandboxed demo iframes. */
export function buildDemoThemeStyle(tokens: DemoThemeTokens): string {
	return `<style data-lh-demo-theme>:root{color-scheme:${tokens.mode};--board:${tokens.board};--board-raised:${tokens.boardRaised};--chalk:${tokens.chalk};--chalk-soft:${tokens.chalkSoft};--dust:${tokens.dust};--line:${tokens.line};--ink:${tokens.ink};--ink-wash:${tokens.inkWash};--tick:${tokens.tick};--miss:${tokens.miss};--caution:${tokens.caution};}</style>`;
}

/** Inject optional theme variables into <head> and the resize/error bridge before </body>. */
export function buildDemoSrcDoc(html: string, themeStyle?: string): string {
	let out = html;
	if (themeStyle) {
		if (/<head[^>]*>/i.test(out)) out = out.replace(/<head([^>]*)>/i, `<head$1>${themeStyle}`);
		else out = `${themeStyle}${out}`;
	}
	if (/<\/body>/i.test(out)) return out.replace(/<\/body>/i, `${DEMO_BRIDGE_SCRIPT}</body>`);
	return `${out}${DEMO_BRIDGE_SCRIPT}`;
}

export interface DemoBridgeState {
	height: number | null;
	error: string | null;
}

export const INITIAL_DEMO_BRIDGE_STATE: DemoBridgeState = { height: null, error: null };

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 2400;

/** Pure reducer over incoming postMessage data (contracts.ts DemoBridgeMessage). */
export function reduceDemoBridgeState(state: DemoBridgeState, data: unknown): DemoBridgeState {
	if (typeof data !== "object" || data === null) return state;
	const message = data as { type?: unknown; height?: unknown; message?: unknown };
	if (message.type === "demo-resize") {
		if (typeof message.height !== "number" || !Number.isFinite(message.height) || message.height <= 0) return state;
		const height = Math.min(Math.max(Math.round(message.height), MIN_HEIGHT), MAX_HEIGHT);
		return height === state.height ? state : { ...state, height };
	}
	if (message.type === "demo-error") {
		const text = typeof message.message === "string" && message.message.trim() ? message.message : "unknown error";
		return text === state.error ? state : { ...state, error: text };
	}
	return state;
}

// ─── the demo card ──────────────────────────────────────────────────────────

export function DemoCard({ part }: ArtifactPartProps) {
	if (part.state !== "output-available") return null;
	const { size } = readToolSlotHints(part.input);
	const rawInputObj = (part.input && typeof part.input === "object" && !Array.isArray(part.input)
		? part.input
		: {}) as Record<string, unknown>;
	const rawTitle = typeof rawInputObj.title === "string" && rawInputObj.title.trim() ? rawInputObj.title.trim() : "Interactive demo";

	return (
		<DispatchCard
			toolCallId={part.toolCallId}
			kind="demo"
			input={part.input}
			renderStage={({ delivered, isPaused, pendingLabel, pendingOverlay, hints }) => {
				const resolvedSize = size ?? hints.size;
				// Render ONE persistent `<DemoOutputCard>` across pending -> paused -> delivered
				// so `<DemoShell>` / `<ExhibitStage>` keeps the exact same `<figure>` DOM node.
				return (
					<DemoOutputCard
						output={delivered?.data.result}
						messageId={delivered?.messageId}
						initialInverted={delivered?.data.ui?.inverted ?? false}
						size={resolvedSize}
						stageTestId={
							delivered
								? "dispatch-demo-slot"
								: isPaused
									? "dispatch-card-held"
									: "dispatch-card"
						}
						pending={
							delivered
								? undefined
								: { title: rawTitle, paused: isPaused, label: pendingLabel, overlay: pendingOverlay }
						}
					/>
				);
			}}
		/>
	);
}

/** The demo artifact — exported for paginated steer fallbacks & unit tests. */
export function DemoOutputCard({
	output,
	messageId,
	initialInverted = false,
	size,
	stageTestId,
	pending,
}: {
	output: unknown;
	messageId?: string;
	initialInverted?: boolean;
	/** Kept for call-site backwards compatibility (wide-bleed is retired). */
	planPresent?: boolean;
	/** Optional upfront coarse size band fallback when `measuredHeight` is absent. */
	size?: DemoSize;
	/** Kept for call-site backwards compatibility (single persistent DemoShell owns the stage). */
	embeddedInSlot?: boolean;
	stageTestId?: string;
	/** Present while the background demo job is still running or paused behind an open check. */
	pending?: { title: string; paused: boolean; label?: string; overlay?: ReactNode };
}) {
	if (pending) {
		return (
			<DemoFrame
				title={pending.title}
				html={null}
				messageId={messageId}
				initialInverted={initialInverted}
				size={size}
				stageTestId={stageTestId}
				pending={pending}
			/>
		);
	}
	const result = output as DemoResult | undefined;
	if (!result || typeof result.html !== "string" || typeof result.title !== "string") {
		return (
			<Patch className="my-4 border border-[var(--line)] text-sm text-[var(--dust)]">
				Demo completed, but the result could not be displayed.
			</Patch>
		);
	}
	const failed = result.html.length === 0;
	if (failed) {
		return (
			<Patch className="my-4 border border-[var(--line)]" data-testid="demo-card-failed">
				<div className="flex items-center gap-2 font-ui text-xs font-medium text-[var(--dust)]">
					Interactive demo
					<span className="rounded bg-[color-mix(in_oklab,var(--miss)_15%,transparent)] px-1.5 py-0.5 text-[var(--miss)]">failed</span>
				</div>
				<p className="mt-1.5 font-ui text-sm text-[var(--dust)]">{result.notes ?? "The demo could not be built."}</p>
			</Patch>
		);
	}
	return (
		<DemoFrame
			title={result.title}
			html={result.html}
			messageId={messageId}
			initialInverted={initialInverted}
			initialMeasuredHeight={
				typeof result.measuredHeight === "number" && Number.isFinite(result.measuredHeight) && result.measuredHeight > 0
					? result.measuredHeight
					: undefined
			}
			size={size}
			stageTestId={stageTestId}
		/>
	);
}

function DemoFrame({
	title,
	html,
	messageId,
	initialInverted = false,
	initialMeasuredHeight,
	size,
	stageTestId,
	pending,
}: {
	title: string;
	/** Null while pending/paused behind an open check; live HTML string once delivered. */
	html: string | null;
	messageId?: string;
	initialInverted?: boolean;
	initialMeasuredHeight?: number;
	size?: DemoSize;
	stageTestId?: string;
	pending?: { title: string; paused: boolean; label?: string; overlay?: ReactNode };
}) {
	const actions = useContext(ChatActionsContext);
	const { resolvedMode, colors } = useAppearance();
	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const [state, setState] = useState<DemoBridgeState>(INITIAL_DEMO_BRIDGE_STATE);
	const [overrideState, setOverrideState] = useState<{ messageId: string | undefined; value: boolean } | null>(null);
	const inverted =
		overrideState && overrideState.messageId === messageId
			? overrideState.value
			: initialInverted || resolvedMode === "dark";
	const toggleInverted = (next: boolean) => {
		setOverrideState({ messageId, value: next });
		if (!actions?.chatId || !messageId) return;
		void fetch(`/api/chats/${actions.chatId}/artifact-ui`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ input: { messageId, inverted: next } }),
		}).catch(() => {});
	};

	// Single-boot SSR/client-identical srcDoc derived directly from `themeVars(tokenColors, tokenMode)`:
	// dark-adapted iframes receive Paper ("light") tokens so `.lh-svg-dark-adapt` never double-inverts.
	const srcDoc = useMemo(() => {
		if (html === null) return "";
		const darkAdapted = inverted && resolvedMode === "dark";
		const tokenMode = darkAdapted ? "light" : resolvedMode;
		const tokenColors = darkAdapted ? { ...resolveTheme("paper").colors, accent: colors.accent } : colors;
		const vars = themeVars(tokenColors, tokenMode);
		const themeStyle = buildDemoThemeStyle({
			mode: tokenMode,
			board: vars["--board"]!,
			boardRaised: vars["--board-raised"]!,
			chalk: vars["--chalk"]!,
			chalkSoft: vars["--chalk-soft"]!,
			dust: vars["--dust"]!,
			line: vars["--line"]!,
			ink: vars["--ink"]!,
			inkWash: vars["--ink-wash"]!,
			tick: vars["--tick"]!,
			miss: vars["--miss"]!,
			caution: vars["--caution"]!,
		});
		return buildDemoSrcDoc(html, themeStyle);
	}, [html, colors, resolvedMode, inverted]);
	const [looking, setLooking] = useState(false);

	useEffect(() => {
		if (html === null) return;
		const onMessage = (event: MessageEvent) => {
			if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
			setState((prev) => reduceDemoBridgeState(prev, event.data));
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [html]);

	const isReady = !pending && html !== null;
	const band = resolveExhibitStageBand({ preset: "demo", size });
	const resolvedHeight =
		state.height !== null
			? pxToRem(state.height)
			: initialMeasuredHeight !== undefined
				? pxToRem(initialMeasuredHeight)
				: EXHIBIT_STAGE_BAND_TOKENS[band];

	return (
		<>
			<DemoShell
				title={title}
				band={band}
				size={size}
				explicitHeight={isReady ? resolvedHeight : undefined}
				loaded={isReady}
				paused={pending?.paused ?? false}
				pendingLabel={pending?.label}
				pendingOverlay={pending?.overlay}
				testId={stageTestId ?? "demo-card"}
				plateToggle={
					isReady
						? {
								checked: inverted,
								onChange: toggleInverted,
								label: "Darken demo",
								hint: inverted ? "Restore original demo colors" : "Darken demo for low glare",
								testId: "toggle-invert-demo-brightness",
							}
						: undefined
				}
				download={
					isReady
						? {
								onClick: () => downloadFile(`${slugFilename(title)}.html`, html, "text/html"),
								label: "Download demo as HTML",
								hint: "Download HTML",
								testId: "demo-download",
							}
						: undefined
				}
				expand={
					isReady
						? {
								onClick: () => setLooking(true),
								label: VOICE.exhibit.lookCloser,
								hint: "Expand",
								testId: "demo-look-closer",
							}
						: undefined
				}
				noticeSlot={
					isReady && state.error ? (
						<DemoErrorChip
							title={title}
							message={state.error}
							onSend={actions ? () => actions.sendText(`The demo "${title}" threw an error: ${state.error}`) : undefined}
						/>
					) : undefined
				}
			>
				{isReady ? (
					<iframe
						ref={iframeRef}
						title={title}
						// allow-scripts ONLY — no allow-same-origin: the demo can run code
						// but never touch the app's storage, cookies, or DOM.
						sandbox="allow-scripts"
						srcDoc={srcDoc}
						// scrolling OFF: the bridge auto-sizes the iframe to its content so
						// wheel events chain cleanly to the classroom transcript.
						scrolling="no"
						className={cn("block w-full border-0 bg-[var(--board)]", inverted && "lh-svg-dark-adapt")}
						style={{ height: resolvedHeight }}
						data-testid="demo-iframe"
					/>
				) : undefined}
			</DemoShell>
			{looking && html !== null && (
				<DemoSheet
					title={title}
					html={html}
					srcDoc={srcDoc}
					inverted={inverted}
					onToggleInverted={toggleInverted}
					onClose={() => setLooking(false)}
				/>
			)}
		</>
	);
}

/** "Look closer": opens the interactive demo inside the centered, Electron-WCO-safe
 *  `<AssetFocusStage mode="iframe" />` (`#24`), eliminating right-edge titlebar collisions. */
export function DemoSheet({
	title,
	html,
	srcDoc,
	inverted,
	onToggleInverted,
	onClose,
}: {
	title: string;
	html: string;
	srcDoc: string;
	inverted: boolean;
	onToggleInverted: (next: boolean) => void;
	onClose: () => void;
}) {
	return (
		<AssetFocusStage
			mode="iframe"
			title={title}
			ariaLabel={title}
			srcDoc={srcDoc}
			iframeTitle={`${title} (larger)`}
			darkAdapted={inverted}
			testId="demo-sheet"
			closeTestId="demo-sheet-close"
			plateToggle={{
				checked: inverted,
				onChange: onToggleInverted,
				label: "Darken demo",
				hint: inverted ? "Restore original demo colors" : "Darken demo for low glare",
				testId: "toggle-invert-demo-brightness",
			}}
			download={{
				onClick: () => downloadFile(`${slugFilename(title)}.html`, html, "text/html"),
				label: "Download demo as HTML",
				hint: "Download HTML",
				testId: "demo-download",
			}}
			onClose={onClose}
		/>
	);
}

export function DemoErrorChip({
	title,
	message,
	onSend,
}: {
	title: string;
	message: string;
	onSend?: () => void;
}) {
	return (
		<div
			className="flex flex-wrap items-center gap-2 border-t border-[var(--line)]/60 bg-[color-mix(in_oklab,var(--miss)_10%,var(--board-raised))] px-3.5 py-2 font-ui text-sm text-[var(--miss)]"
			data-testid="demo-error-chip"
		>
			<span className="font-medium">This demo threw an error</span>
			<span className="min-w-0 flex-1 truncate font-mono text-xs" title={message}>
				{message}
			</span>
			{onSend && (
				<button
					type="button"
					onClick={onSend}
					className="min-h-7 touch-manipulation cursor-pointer rounded-md border border-[color-mix(in_oklab,var(--miss)_40%,transparent)] px-2.5 py-1 text-xs font-medium hover:bg-[color-mix(in_oklab,var(--miss)_15%,transparent)] [@media(pointer:coarse)]:min-h-11"
					data-testid="demo-error-send"
				>
					Send to teacher
				</button>
			)}
		</div>
	);
}
