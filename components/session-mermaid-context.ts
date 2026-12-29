"use client";

import { createContext, useContext, useEffect, useState, type RefObject } from "react";
import { resolvedChartFont } from "@/components/mermaid-render";

export interface SessionImage {
	src: string;
	width: number;
	height: number;
	caption?: string;
	/** Optional download callback wired into `<AssetFocusStage />`. */
	onDownload?: () => void;
}

export interface FigureFocusOptions {
	/** Apply calibrated dark tone-mapping (`.lh-svg-dark-adapt`). */
	darkAdapted?: boolean;
	/** Surface plate tone behind the figure (`canvas` = theme matte, `paper` = warm `#faf8f2` plate, `chalk` = dark `#222724` plate). */
	plateTone?: "canvas" | "paper" | "chalk";
	/** Display-only: strip legacy full-bleed white backdrop from untrusted SVG figures. */
	stripRootWhiteBackdrop?: boolean;
	/** Optional overlay header label (e.g. `"Figure"` or `"Image"`). */
	title?: string;
	/** Optional full caption displayed in the overlay header. */
	caption?: string;
	/** True when the figure supports flipping between dark-adapted and warm paper plate inside focus view. */
	canTogglePlate?: boolean;
	/** Persists plate flip back to the inline card & `/api/chats/[id]/artifact-ui`. */
	onTogglePlate?: (nextDarkAdapted: boolean) => void;
	/** Triggers download directly from inside `<AssetFocusStage />`. */
	onDownload?: () => void;
}

export interface InlineSvgFocus {
	/** Already-sanitized theme-bound inline SVG markup (`smiles`, `abc`, `tikz`). */
	svg: string;
	/** Overlay header title (e.g. `"Molecule"`, `"Score"`, `"Diagram"`). */
	title?: string;
	caption?: string;
	/** Optional plate tone override matching the inline ExhibitStage (`canvas` | `paper` | `chalk`). */
	plateTone?: "canvas" | "paper" | "chalk";
	/** Optional wrapper class preserving plugin CSS custom property scopes (e.g. `"rich-code-blocks rich-code-blocks--rendered"`). */
	wrapperClassName?: string;
	/** Optional `data-language` attribute for plugin CSS rules (e.g. `"tikz"`, `"smiles"`, `"abc"`). */
	language?: string;
	/** Optional live rendered pixel dimensions (prevents TeX-point TikZ viewBoxes from opening smaller than inline). */
	box?: { w: number; h: number };
	/** Raw source code (`tikz`, `smiles`, `abc`) for Copy Source inside `<AssetFocusStage />`. */
	copySourceText?: string;
	canTogglePlate?: boolean;
	darkAdapted?: boolean;
	onTogglePlate?: (nextDarkAdapted: boolean) => void;
	onDownload?: () => void;
}

export const SessionMermaidContext = createContext<{
	openMermaid: (chart: string) => void;
	openFigure: (svg: string, invertedOrOptions?: boolean | FigureFocusOptions) => void;
	openPluginSvg?: (focus: InlineSvgFocus) => void;
	openImage?: (image: SessionImage) => void;
} | null>(null);

export function useSessionMermaid() {
	return useContext(SessionMermaidContext);
}

/** A chart svg's natural size — pele always emits a viewBox; this is the
 *  extent at zoom 1 (1 svg unit = 1 px), like the plan diagram's natural
 *  size. Figure svgs (2026-10-07) may declare width/height instead — that
 *  pair is the fallback. The final fallback covers a degenerate svg with
 *  neither. Pure. */
export function chartSize(svg: string): { w: number; h: number } {
	const m = /<svg[^>]*\bviewBox="([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)"/.exec(svg);
	if (m) {
		const w = Number.parseFloat(m[3]!);
		const h = Number.parseFloat(m[4]!);
		if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return { w, h };
	}
	const attr = (name: string): number | null => {
		const a = new RegExp(`<svg\\b[^>]*?\\b${name}\\s*=\\s*["'](\\d+(?:\\.\\d+)?)(?:px)?["']`, "i").exec(svg);
		if (!a) return null;
		const n = Number.parseFloat(a[1]!);
		return Number.isFinite(n) && n > 0 ? n : null;
	};
	const w = attr("width");
	const h = attr("height");
	if (w !== null && h !== null) return { w, h };
	return { w: 600, h: 400 };
}

/** Resolved diagram font stack after mount plus a font-load epoch counter, so
 *  Pele measures the chart's own container font (`--pele-font` / `--font-sketch`)
 *  and re-measures when webfonts finish loading or Appearance font settings change. */
export function useChartFont(targetRef?: RefObject<Element | null>): { fontFamily: string | undefined; fontEpoch: number } {
	const [state, setState] = useState<{ fontFamily: string | undefined; fontEpoch: number }>({
		fontFamily: undefined,
		fontEpoch: 0,
	});
	useEffect(() => {
		const refresh = (bumpEpoch = false) => {
			const next = resolvedChartFont(targetRef?.current);
			setState((prev) => {
				const epoch = bumpEpoch ? prev.fontEpoch + 1 : prev.fontEpoch;
				return prev.fontFamily === next && prev.fontEpoch === epoch ? prev : { fontFamily: next, fontEpoch: epoch };
			});
		};
		refresh(false);
		let cancelled = false;
		const onFontsLoaded = () => {
			if (!cancelled) refresh(true);
		};
		void document.fonts?.ready.then(onFontsLoaded);
		document.fonts?.addEventListener?.("loadingdone", onFontsLoaded);
		const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(() => refresh(false)) : null;
		observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
		return () => {
			cancelled = true;
			document.fonts?.removeEventListener?.("loadingdone", onFontsLoaded);
			observer?.disconnect();
		};
	}, [targetRef]);
	return state;
}
