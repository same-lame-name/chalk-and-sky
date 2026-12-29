"use client";

import { useRef, useState } from "react";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { useSessionCoverage } from "@/components/use-session-coverage";
import { formatTokens } from "@/components/usage-format";
import { VOICE } from "@/components/teacher-voice";
import { resolveSettings } from "@/src/core";

/**
 * The extraction-coverage surfaces (extraction-UX redesign, owner-locked
 * dispatch 2026-09-24): the ring meter in the chat top bar and the coverage
 * block in the sidebar's session context menu — the two replacements for
 * the graph view's coverage panel (components/graph-coverage.tsx, retired
 * with this wave). Coverage is the SAME derivation, scoped to one session:
 * GET /api/chats/[id] now carries `coverage` (Platform's eed4b4e).
 *
 * The ring fills with uncoveredTokens / extractionChunkTokens — the chunk
 * budget the threshold setting (Graph ▸ extractionChunkTokens) pins: the
 * meter is "how close this session is to firing its next extraction run".
 * It DRAINS as a run folds (coverage re-derives per request), pulses while
 * a run is in flight, and vanishes entirely when the graph is off (the
 * master kill-switch means no extraction, so no meter).
 *
 * The manual affordance stays POST /api/graph/coverage/extract {chatId}
 * (409 = already running, BENIGN — the trigger raced us; the dock's
 * start-site nudge seam refreshes either way).
 */

export interface SessionContributedStar {
	readonly id: string;
	readonly name: string;
	readonly isNew: boolean;
	readonly evidenceSummary: string | null;
}

/** Client-safe mirror of the server's SessionCoverage (src/server/chats.ts
 *  — the GET /api/chats/[id] `coverage` block). */
export interface SessionCoverage {
	totalMessages: number;
	coveredCount: number;
	uncoveredCount: number;
	coveredTokens: number;
	uncoveredTokens: number;
	running: boolean;
	lastFoldedAt: string | null;
	lastError?: string | null;
	contributedStars?: readonly SessionContributedStar[];
	totalContributedStars?: number;
}

/** The ring's denominator + visibility, resolved through the SAME core
 *  resolver the server's effective settings use (fix, 2026-10-02): the
 *  meter denominates at exactly the number the extraction trigger waits
 *  for — the old hand-rolled `?? 4096` fallback drifted from the factory
 *  default (8192) and the ring filled at half the truth. Null on fetch
 *  failure → no ring. */
export interface GraphRead {
	enabled: boolean;
	chunkTokens: number;
}

/** Exported for the render pin (the ringFill precedent): resolves the
 *  raw settings delta to the factory-true graph section. */
export async function fetchGraphRead(): Promise<GraphRead | null> {
	try {
		const res = await fetch("/api/settings");
		if (!res.ok) return null;
		const body = (await res.json()) as { settings?: Parameters<typeof resolveSettings>[0] };
		const graph = resolveSettings(body.settings ?? null).graph;
		return { enabled: graph.enabled, chunkTokens: graph.extractionChunkTokens };
	} catch {
		return null;
	}
}

/** The manual-extract seam, shared by both surfaces. 409 is BENIGN (the
 *  run is already in flight) — returns "running" so the caller flips to the
 *  optimistic/running state instead of an error. Returns false only on a
 *  real failure, where the caller reverts. */
async function requestExtract(chatId: string): Promise<boolean> {
	try {
		const res = await fetch("/api/graph/coverage/extract", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ chatId }),
		});
		if (!res.ok && res.status !== 409) return false;
		return true; // 202 started, or 409 already-running — both "running"
	} catch {
		return false;
	}
}

// ─── The sidebar context menu's coverage block ──────────────────────────────

/**
 * The info block at the bottom of the session context menu (owner-locked
 * redesign): what the extractor hasn't covered yet, plus the manual Extract
 * affordance — visually separated from Rename/Delete below (those stay the
 * two session-management actions). Fetched ON MENU OPEN (the block mounts
 * with the menu — on-demand, never eagerly), polled at 2s while a run is
 * in flight so the numbers settle live. No coverage (fetch failed, 404):
 * the whole block renders nothing — no fake zeros.
 */
export function CoverageMenuBlock({ chatId }: { chatId: string }) {
	const devMode = useDeveloperMode();
	const [extracting, setExtracting] = useState(false); // optimistic until the server says running
	const lastUncoveredRef = useRef<number | null>(null);

	const { coverage, graphRead, reload, refreshActivity } = useSessionCoverage({
		chatId,
		optimisticRunning: extracting,
		onCoverage: (next) => {
			if (
				next.running ||
				(lastUncoveredRef.current !== null && next.uncoveredTokens !== lastUncoveredRef.current)
			) {
				setExtracting(false);
			}
			lastUncoveredRef.current = next.uncoveredTokens;
		},
	});

	if (!coverage || graphRead?.enabled === false) return null;

	const onExtract = async () => {
		setExtracting(true);
		refreshActivity();
		const started = await requestExtract(chatId);
		if (!started) setExtracting(false);
		void reload();
	};
	return (
		<CoverageMenuBody
			coverage={coverage}
			extracting={extracting}
			devMode={devMode}
			onExtract={() => void onExtract()}
		/>
	);
}

/** The block's presentational core (exported for static-render tests):
 *  classroom-voice Sky status + Add to Sky action, with raw counts only
 *  when Developer Mode is enabled. */
export function CoverageMenuBody({
	coverage,
	extracting,
	devMode = false,
	onExtract,
}: {
	coverage: SessionCoverage;
	/** Click-pending (optimistic) until the server says running. */
	extracting: boolean;
	/** Show token/message counts only in Developer Mode. */
	devMode?: boolean;
	onExtract: () => void;
}) {
	const busy = coverage.running || extracting;
	const complete = coverage.uncoveredTokens === 0 && coverage.uncoveredCount === 0;
	return (
		<div data-testid="ctx-coverage" className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-1">
			{busy ? (
				<>
					<span className="flex items-center gap-1.5 text-[var(--dust)]" data-testid="ctx-coverage-running">
						<span className="size-1.5 animate-pulse rounded-full bg-[var(--ink)] motion-reduce:animate-none" aria-hidden />
						{VOICE.skyMenu.adding}
					</span>
					<button
						type="button"
						data-testid="ctx-extract"
						onClick={onExtract}
						disabled
						className="flex items-center justify-center rounded-lg border border-[var(--line)] px-2 py-1 text-[var(--dust)] opacity-50"
					>
						{VOICE.skyMenu.addingButton}
					</button>
				</>
			) : complete ? (
				<span className="text-[var(--dust)]">{VOICE.skyMenu.caughtUp}</span>
			) : (
				<>
					<span className="text-[var(--chalk)]">{VOICE.skyMenu.ready}</span>
					{devMode && (
						<span className="lh-data text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--dust-faint)]">
							{formatTokens(coverage.uncoveredTokens)} tok · {coverage.uncoveredCount}{" "}
							{coverage.uncoveredCount === 1 ? "msg" : "msgs"}
						</span>
					)}
					<button
						type="button"
						data-testid="ctx-extract"
						onClick={onExtract}
						className="flex cursor-pointer items-center justify-center rounded-lg border border-[var(--line)] px-2 py-1 text-[var(--chalk)] transition-colors hover:border-[var(--ink)]/50 hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]"
					>
						{VOICE.skyMenu.addAction}
					</button>
				</>
			)}
		</div>
	);
}

// ─── The chat top bar's ring meter ──────────────────────────────────────────

/** The fill fraction uncovered/chunk, clamped to [0,1] — at 1 the next run fires. */
export function ringFill(uncoveredTokens: number, chunkTokens: number): number {
	if (!(chunkTokens > 0)) return 0;
	return Math.min(1, Math.max(0, uncoveredTokens / chunkTokens));
}