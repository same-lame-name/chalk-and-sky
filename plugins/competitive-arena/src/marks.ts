/**
 * Teacher marks, SVG UI icons, verdict mapping, and teacher-voice messages
 * for the Competitive Arena plugin (REVAMP-SPEC §6.2 Item 8).
 *
 * Stroke path data below is copied verbatim from host source:
 *   components/teacher-mark-paths.ts (MARK_PATHS.tick, notYet, setAside, caution)
 */

import type { EnvironmentItem } from "./types.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface PluginMarkPath {
	viewBox: string;
	paths: readonly string[];
	stretch?: boolean;
}

/** Copied verbatim from host components/teacher-mark-paths.ts */
export const ARENA_MARK_PATHS = {
	tick: { viewBox: "0 0 24 24", paths: ["M4 13l5 5L20 6"] },
	notYet: { viewBox: "0 0 24 24", paths: ["M20 12a8 8 0 1 1-4-6.9", "M16 2v4h4"] },
	setAside: { viewBox: "0 0 24 24", paths: ["M4 12h14", "m14 7 5 5-5 5"] },
	caution: { viewBox: "0 0 180 10", paths: ["M2 6 C 50 3, 110 8, 178 4"], stretch: true },
	titleUnderline: { viewBox: "0 0 420 14", paths: ["M3 9 C 70 4, 140 11, 210 7 S 340 4, 416 8"], stretch: true },
} as const satisfies Record<string, PluginMarkPath>;

export type ArenaMarkKind = "tick" | "not-yet" | "set-aside" | "caution";

export function createTitleUnderlineSvg(): SVGSVGElement {
	const spec = ARENA_MARK_PATHS.titleUnderline;
	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", spec.viewBox);
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("class", "ca-title-underline");
	for (const d of spec.paths) {
		const path = document.createElementNS(SVG_NS, "path");
		path.setAttribute("d", d);
		path.setAttribute("class", "ca-sk");
		svg.append(path);
	}
	return svg;
}

export function createMarkSvg(kind: ArenaMarkKind, size = 20): SVGSVGElement {
	const spec =
		kind === "tick"
			? ARENA_MARK_PATHS.tick
			: kind === "not-yet"
				? ARENA_MARK_PATHS.notYet
				: kind === "set-aside"
					? ARENA_MARK_PATHS.setAside
					: ARENA_MARK_PATHS.caution;

	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", spec.viewBox);
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("data-mark", kind);
	svg.setAttribute("width", String(size));
	svg.setAttribute("height", String(kind === "caution" ? 10 : size));
	svg.setAttribute("class", `ca-mark ca-mark-${kind}`);
	if ("stretch" in spec && spec.stretch) {
		svg.setAttribute("preserveAspectRatio", "none");
	}
	for (const d of spec.paths) {
		const path = document.createElementNS(SVG_NS, "path");
		path.setAttribute("d", d);
		path.setAttribute("class", "ca-sk");
		svg.append(path);
	}
	return svg;
}

export function createUiIcon(kind: "expand" | "close" | "chalk" | "warning" | "terminal" | "settings" | "send" | "arrowRight", size = 15): SVGSVGElement {
	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("width", String(size));
	svg.setAttribute("height", String(size));
	svg.setAttribute("class", "ca-ui-icon");

	const paths =
		kind === "expand"
			? ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"]
			: kind === "close"
				? ["M18 6 6 18", "m6 6 12 12"]
				: kind === "arrowRight"
					? ["M5 12h14", "m12 5 7 7-7 7"]
					: kind === "chalk"
					? [
							"M12 20h9",
							"M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z",
						]
					: kind === "terminal"
						? ["m4 17 6-6-6-6", "M12 19h8"]
						: kind === "settings"
							? [
									"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
									"M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
								]
							: kind === "send"
								? ["M20 4v7a4 4 0 0 1-4 4H4", "m9 10-5 5 5 5"]
								: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"];

	for (const d of paths) {
		const path = document.createElementNS(SVG_NS, "path");
		path.setAttribute("d", d);
		svg.append(path);
	}
	return svg;
}

export type VerdictDisposition = "tick" | "caution" | "not-yet" | "none";

export function verdictMarkKind(verdict: string | undefined): VerdictDisposition {
	const v = (verdict || "").trim().toUpperCase();
	if (!v || v === "SKIPPED" || v === "UNATTEMPTED" || v === "NOT_ATTEMPTED") return "none";
	if (v === "AC" || v === "PASS" || v === "ACCEPTED") return "tick";
	if (v === "TLE" || v === "MLE" || v.includes("LIMIT")) return "caution";
	return "not-yet";
}

export function verdictLabel(verdict: string | undefined): string {
	const v = (verdict || "").trim().toUpperCase();
	if (!v || v === "SKIPPED" || v === "UNATTEMPTED" || v === "NOT_ATTEMPTED") return "not attempted";
	if (v === "AC" || v === "ACCEPTED") return "accepted";
	if (v === "PASS") return "passed";
	if (v === "WA" || v.includes("WRONG")) return "wrong answer";
	if (v === "TLE" || v.includes("TIME")) return "time limit";
	if (v === "MLE" || v.includes("MEMORY")) return "memory limit";
	if (v === "RE" || v === "RTE" || v.includes("RUNTIME")) return "runtime error";
	if (v === "CE" || v.includes("COMPIL")) return "compile error";
	return verdict!.toLowerCase();
}

export interface ArenaEnvDescription {
	headline: string;
	body: string;
	blocking: boolean;
	needsPointerSync: boolean;
	commands: { label: string; command: string }[];
}

/** Converts technical EnvironmentCheck items into plain teacher voice. */
export function describeEnvIssues(items: readonly EnvironmentItem[]): ArenaEnvDescription | null {
	const failing = items.filter((item) => !item.ok);
	if (failing.length === 0) return null;

	const ids = new Set(failing.map((i) => i.id));
	const missingGpp = ids.has("gpp");
	const missingPython = ids.has("python3");
	const missingCurl = ids.has("curl_cffi");
	const missingPointer = ids.has("pointer");
	const missingWorkspace = ids.has("practiceDir");
	const blocking = failing.some((i) => i.required || i.id === "gpp");

	let headline = "A few pieces on this computer aren't ready yet,";
	const tailParts: string[] = [];

	if (missingGpp) {
		headline = "I can't compile C++ on this machine yet,";
		tailParts.push("so the hidden tests can't run.");
	} else if (missingPython) {
		headline = "Python 3 isn't reachable from here yet,";
		tailParts.push("so the rating ledger and hidden runner can't start.");
	} else if (missingWorkspace) {
		headline = "I can't open the practice folder yet,";
		tailParts.push("so I don't have a desk to save your solutions to.");
	} else if (missingPointer) {
		headline = "Your editor pointer needs a quick sync,";
		tailParts.push("so your editor knows which problem folder is active.");
	}

	if (missingCurl) {
		tailParts.push("Fetching statements from Codeforces is optional and also missing.");
	} else if (!missingGpp && !missingPython && !missingWorkspace && !missingPointer) {
		tailParts.push(failing.map((f) => f.label).join(" · "));
	}

	const commands: { label: string; command: string }[] = [];
	if (missingGpp) {
		commands.push({ label: "Check C++ compiler", command: "g++ --version" });
	}
	if (missingPython) {
		commands.push({ label: "Check Python 3", command: "python3 --version" });
	}
	if (missingCurl) {
		commands.push({ label: "Optional statement fetcher", command: "python3 -m pip install curl_cffi" });
	}

	return {
		headline,
		body: ` ${tailParts.join(" ")}`.trimStart(),
		blocking,
		needsPointerSync: missingPointer,
		commands,
	};
}

export function shortProblemLabel(title: string, fallbackId: string): string {
	const dot = /^([A-Z]\d?)\.\s+/.exec(title.trim());
	if (dot?.[1]) return dot[1];
	return title.trim().slice(0, 18) || fallbackId;
}
