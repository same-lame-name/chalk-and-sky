"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckIcon, ChevronRightIcon, CopyIcon, EyeIcon } from "lucide-react";
import { formatElapsed, toBlobs, useActivity } from "@/components/activity-dock";
import { useCopyFeedback } from "@/components/clipboard";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { useVisibleTick } from "@/components/teacher-presence";
import { formatContextMeasurement, contextLimitForModel } from "@/components/stats-bar";
import { catalogLimits, useModelCatalog } from "@/components/model-picker";
import { formatTokens, formatUsd, planCostLabel, prettyModel } from "@/components/usage-format";
import { cn } from "@/lib/utils";
import {
	CLAUDE_CODE_PROVIDER,
	sessionCacheHitRate,
	subscriptionLabel,
	subscriptionLabels,
	type ChatKind,
	type GraphCostSummary,
	type LhViewMessage,
	type PlanTree,
	type SessionPricing,
	type TurnActivityEvent,
	type TurnUsage,
	type cliContextWindowOf,
} from "@/src/core";

/**
 * ON-CANVAS DEVELOPER MODE TRACES & TELEMETRY (teacher-at-work-and-on-board.md §4):
 *
 * When Developer Mode (`Settings → General → Developer mode`, `useShowConstruction()`)
 * is OFF (the default), every component here returns `null` — zero raw tool names,
 * zero reasoning, zero telemetry clutter on the board.
 *
 * When Developer Mode is ON, every real metric, reasoning block, tool input/output,
 * practice conclude metadata, plan tree, active worker feed, graph pipeline spend,
 * and live native ACP event is laid open directly on the classroom canvas in
 * Chalk/Paper tokens (no full-screen terminal modal, no fabricated metrics, no
 * extra shortcuts required).
 */

const SPOILER_KEYS = new Set([
	"correctAnswer",
	"correctIndices",
	"modelSolution",
	"explanation",
	"solutionReveal",
	"committed",
	"committedAnswer",
	"decisionPoints",
]);

/** Redact spoiler fields on an active unanswered prompt unless the developer clicks Reveal. */
export function redactSpoilerFields(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(redactSpoilerFields);
	if (!value || typeof value !== "object") return value;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		out[k] = SPOILER_KEYS.has(k) ? "[sealed until answered]" : redactSpoilerFields(v);
	}
	return out;
}

function prettyJson(value: unknown): string {
	if (value === undefined) return "—";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

interface TraceToolItem {
	id: string;
	name: string;
	state: string;
	isSealed: boolean;
	input?: unknown;
	output?: unknown;
	errorText?: string;
}

interface PracticeMetaItem {
	mode?: string;
	outcome?: string;
	rung?: string;
	missClass?: string;
	retest?: boolean;
	target?: string[];
}

function extractTurnDetails(
	message: LhViewMessage,
	sealedToolCallIds?: ReadonlySet<string>,
): {
	reasoning: string[];
	tools: TraceToolItem[];
	practiceMeta: PracticeMetaItem[];
	hasSealed: boolean;
} {
	const reasoning: string[] = [];
	const tools: TraceToolItem[] = [];
	const practiceMeta: PracticeMetaItem[] = [];
	let hasSealed = false;

	for (let i = 0; i < message.parts.length; i++) {
		const part = message.parts[i] as Record<string, unknown>;
		const type = typeof part.type === "string" ? part.type : "";
		if (type === "reasoning" && typeof part.text === "string" && part.text.trim()) {
			reasoning.push(part.text);
			continue;
		}
		if (type.startsWith("tool-") || part.pluginQuestion || part.pluginProblem) {
			const name = type.startsWith("tool-")
				? type.slice("tool-".length)
				: typeof part.toolName === "string"
					? part.toolName
					: part.pluginProblem
						? "plugin_problem"
						: "plugin_question";
			const id = typeof part.toolCallId === "string" ? part.toolCallId : `${name}-${i}`;
			const isSealed = Boolean(sealedToolCallIds?.has(id));
			if (isSealed) hasSealed = true;
			tools.push({
				id,
				name,
				state: typeof part.state === "string" ? part.state : "recorded",
				isSealed,
				input: part.input,
				output: part.output ?? (part.result as { details?: unknown } | undefined)?.details,
				errorText: typeof part.errorText === "string" ? part.errorText : undefined,
			});

			if (type === "tool-conclude") {
				const inp = (part.input ?? {}) as Record<string, unknown>;
				const prob = (part.problemInput ?? {}) as Record<string, unknown>;
				practiceMeta.push({
					mode: typeof prob.mode === "string" ? prob.mode : undefined,
					outcome: typeof inp.outcome === "string" ? inp.outcome : undefined,
					rung: typeof inp.rung === "string" ? inp.rung : undefined,
					missClass: typeof inp.missClass === "string" ? inp.missClass : undefined,
					retest: typeof inp.retest === "boolean" ? inp.retest : undefined,
					target: Array.isArray(prob.target)
						? prob.target.filter((t): t is string => typeof t === "string")
						: undefined,
				});
			}
		}
	}

	return { reasoning, tools, practiceMeta, hasSealed };
}

/**
 * Compact session-level developer telemetry strip at the top of the board
 * when Developer Mode is ON. Displays only real session telemetry already held
 * in client state or existing endpoints (zero fabricated metrics), with an
 * expandable drawer for the turn ledger, active workers, graph pipeline spend,
 * plan tree, and raw session JSON export.
 */
export function DevSessionTelemetryBar({
	chatId,
	kind,
	phase,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	selectedModel,
	activeJobsCount,
	planTree,
	messages,
	sealedToolCallIds,
	forceShow = false,
	defaultOpen = false,
}: {
	chatId: string;
	kind: ChatKind;
	phase: string;
	turns: readonly TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	selectedModel?: string;
	activeJobsCount: number;
	planTree?: PlanTree | null;
	messages?: readonly LhViewMessage[];
	sealedToolCallIds?: ReadonlySet<string>;
	forceShow?: boolean;
	defaultOpen?: boolean;
}) {
	const devMode = useDeveloperMode();
	const visible = devMode || forceShow;
	const { catalog } = useModelCatalog();
	const { feed } = useActivity();
	const blobs = useMemo(() => toBlobs(feed), [feed]);
	const limits = useMemo(() => (catalog ? catalogLimits(catalog) : undefined), [catalog]);
	const cacheHitRate = useMemo(() => (turns.length > 0 ? sessionCacheHitRate({ turns: [...turns] }) : null), [turns]);

	const [open, setOpen] = useState(defaultOpen);
	const { copied, copy } = useCopyFeedback(1500);
	const [graphCosts, setGraphCosts] = useState<GraphCostSummary | null>(null);
	const now = useVisibleTick(visible && open && blobs.length > 0, 1000);

	useEffect(() => {
		if (!visible || !open) return;
		let alive = true;
		fetch("/api/graph/costs")
			.then((r) => (r.ok ? (r.json() as Promise<GraphCostSummary>) : null))
			.then((data) => {
				if (alive && data) setGraphCosts(data);
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [visible, open]);

	if (!visible) return null;

	const limit = contextLimitForModel(selectedModel, limits, cliContextWindow);
	const contextLabel = formatContextMeasurement(contextTokens, limit);
	const { cost = 0, unpriced = turns.length, subscription = 0 } = pricing ?? {};
	const pricedCount = turns.length - unpriced - subscription;
	const providers = pricing?.subscriptionProviders ?? subscriptionLabels(turns.map((t) => t.model));
	const cliBilled = turns.some((t) => t.model.startsWith(`${CLAUDE_CODE_PROVIDER}:`));
	const costLabel =
		turns.length > 0
			? planCostLabel(pricedCount > 0 ? cost : null, cliBilled ? [...providers, "CLI"] : providers)
			: "—";

	const graphCostLabel = (() => {
		if (!graphCosts || graphCosts.runs.length === 0) return "—";
		const stages = [graphCosts.stages.extraction, graphCosts.stages.audit];
		const totalDollars = stages.reduce((sum, s) => sum + (s.dollars ?? 0), 0);
		const pricedRuns = stages.reduce(
			(sum, s) => sum + Math.max(0, s.runs - s.unpricedRuns - (s.subscriptionRuns ?? 0)),
			0,
		);
		const provs = Array.from(new Set(stages.flatMap((s) => s.subscriptionProviders ?? [])));
		return planCostLabel(pricedRuns > 0 ? totalDollars : null, provs);
	})();

	const copySessionJson = () => {
		const safeMessages = (messages ?? []).map((m) => ({
			id: m.id,
			role: m.role,
			parts: m.parts.map((part) => {
				const rec = part as Record<string, unknown>;
				const id = typeof rec.toolCallId === "string" ? rec.toolCallId : undefined;
				if (id && sealedToolCallIds?.has(id)) {
					return { ...rec, input: redactSpoilerFields(rec.input), output: redactSpoilerFields(rec.output) };
				}
				return rec;
			}),
		}));
		const payload = {
			chatId,
			kind,
			phase,
			contextTokens,
			contextLimit: limit,
			cost: costLabel,
			cacheHitRate,
			turns,
			planTree: planTree ?? null,
			activeWorkers: blobs,
			graphCosts,
			messages: safeMessages,
		};
		void copy(JSON.stringify(payload, null, 2));
	};

	return (
		<div
			data-testid="dev-session-telemetry"
			className="lh-code rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--board-deep)] text-xs text-[var(--dust)]"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
				<button
					type="button"
					data-testid="dev-session-details-toggle"
					aria-expanded={open}
					onClick={(e) => {
						blurAfterPointerClick(e);
						setOpen((v) => !v);
					}}
					className="inline-flex min-h-6 flex-1 cursor-pointer flex-wrap items-center gap-x-3.5 gap-y-1 text-left transition-colors hover:text-[var(--chalk)]"
				>
					<ChevronRightIcon
						aria-hidden="true"
						className={cn(
							"size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
							open && "rotate-90",
						)}
					/>
					<span className="font-semibold text-[var(--caution)]">dev</span>
					<span className="truncate text-[var(--chalk-soft)]">{chatId}</span>
					<span>
						{kind} · {phase}
					</span>
					<span>ctx {contextLabel}</span>
					<span>cost {costLabel}</span>
					{cacheHitRate !== null && <span>cache {(cacheHitRate * 100).toFixed(1)}%</span>}
					<span>
						{turns.length} {turns.length === 1 ? "turn" : "turns"}
					</span>
					{activeJobsCount > 0 && <span>{activeJobsCount} active jobs</span>}
				</button>

				<button
					type="button"
					data-testid="dev-session-copy-json"
					onClick={(e) => {
						blurAfterPointerClick(e);
						copySessionJson();
					}}
					className="inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
				>
					{copied ? (
						<>
							<CheckIcon aria-hidden="true" className="size-3 text-[var(--tick)]" />
							<span>Copied</span>
						</>
					) : (
						<>
							<CopyIcon aria-hidden="true" className="size-3" />
							<span>Copy session JSON</span>
						</>
					)}
				</button>
			</div>

			{open && (
				<div
					data-testid="dev-session-details-body"
					className="space-y-3 border-t border-[var(--line)] px-3.5 py-3"
				>
					{turns.length > 0 && (
						<div className="space-y-1">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Per-turn ledger ({turns.length})
							</div>
							<div className="max-h-40 divide-y divide-[var(--line)]/60 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1">
								{[...turns].reverse().map((turn, revIdx) => {
									const num = turns.length - revIdx;
									const turnCost = pricing?.turnCosts[turn.id] ?? null;
									const turnCostText = turn.model.startsWith(`${CLAUDE_CODE_PROVIDER}:`)
										? "CLI"
										: (subscriptionLabel(turn.model) ??
											(turnCost !== null ? formatUsd(turnCost) : "—"));
									return (
										<div
											key={`${turn.id ?? turn.messageId ?? num}-${revIdx}`}
											className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs"
										>
											<span className="truncate text-[var(--chalk-soft)]">
												#{num} · {prettyModel(turn.model)}
											</span>
											<span className="text-[var(--dust)]">
												{turn.steps.length} {turn.steps.length === 1 ? "step" : "steps"} · {turnCostText}
											</span>
										</div>
									);
								})}
							</div>
						</div>
					)}

					{blobs.length > 0 && (
						<div className="space-y-1">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Active workers &amp; extractions ({blobs.length})
							</div>
							<div className="divide-y divide-[var(--line)]/60 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1">
								{blobs.map((b) => (
									<div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs">
										<span className="truncate text-[var(--chalk-soft)]">
											{b.process === "extraction" ? `extract:${b.phase ?? "running"}` : b.jobKind ?? b.process} · {b.title}
										</span>
										<span className="text-[var(--dust)]">
											{formatElapsed(Math.max(0, now - b.startedAt))}
											{b.model ? ` · ${prettyModel(b.model)}` : ""}
											{b.steps !== undefined ? ` · ${b.steps} steps` : ""}
										</span>
									</div>
								))}
							</div>
						</div>
					)}

					<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--dust)]">
						<span>global graph pipeline spend: {graphCostLabel}</span>
						{graphCosts && <span>({graphCosts.runs.length} recorded runs)</span>}
					</div>

					{planTree && (
						<div className="space-y-1">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Plan tree ({planTree.nodes.length} nodes · {planTree.edges.length} edges)
							</div>
							<pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--board)] p-2.5 text-xs text-[var(--chalk-soft)]">
								{prettyJson(planTree)}
							</pre>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

/**
 * Inline per-turn Developer Mode trace strip mounted right beneath each assistant
 * message on the canvas. Retroactive across all turns in the current chat the
 * instant Developer Mode is flipped ON.
 */
export function DevTurnTrace({
	chatId,
	message,
	turnNumber,
	turnUsage,
	turnCost,
	acpContextTokens,
	acpUsageStepSpan,
	sealedToolCallIds,
	forceShow = false,
	defaultOpen = false,
}: {
	chatId?: string;
	message: LhViewMessage;
	turnNumber: number;
	turnUsage?: TurnUsage;
	turnCost?: number | null;
	acpContextTokens?: number;
	acpUsageStepSpan?: number;
	sealedToolCallIds?: ReadonlySet<string>;
	forceShow?: boolean;
	defaultOpen?: boolean;
}) {
	const devMode = useDeveloperMode();
	const [open, setOpen] = useState(defaultOpen);
	const [revealSpoilers, setRevealSpoilers] = useState(false);
	const { copied, copy } = useCopyFeedback(1500);
	const [loadedDetails, setLoadedDetails] = useState<Record<string, unknown>>({});

	const extracted = useMemo(
		() => extractTurnDetails(message, sealedToolCallIds),
		[message, sealedToolCallIds],
	);

	// Lazily hydrate >16 KB out-of-band toolResult details only when DevTurnTrace expands.
	useEffect(() => {
		if (!open || !chatId) return;
		const stubs = extracted.tools.filter((t) => {
			const out = t.output as { __lhHeavyDetail?: boolean; detailKey?: string } | undefined;
			return out?.__lhHeavyDetail === true && typeof out.detailKey === "string" && !(out.detailKey in loadedDetails);
		});
		if (stubs.length === 0) return;
		let alive = true;
		for (const stub of stubs) {
			const detailKey = (stub.output as { detailKey: string }).detailKey;
			void fetch(`/api/chats/${encodeURIComponent(chatId)}/tool-detail/${encodeURIComponent(detailKey)}`)
				.then((r) => (r.ok ? (r.json() as Promise<{ details?: unknown }>) : null))
				.then((body) => {
					if (alive && body && body.details !== undefined) {
						setLoadedDetails((prev) => ({ ...prev, [detailKey]: body.details }));
					}
				})
				.catch(() => {});
		}
		return () => {
			alive = false;
		};
	}, [open, chatId, extracted.tools, loadedDetails]);

	if (!devMode && !forceShow) return null;

	const { reasoning, tools, practiceMeta, hasSealed } = extracted;
	const hasAcpContext =
		typeof acpContextTokens === "number" && Number.isFinite(acpContextTokens) && acpContextTokens > 0;
	const hasAcpSpan =
		typeof acpUsageStepSpan === "number" && Number.isFinite(acpUsageStepSpan) && acpUsageStepSpan > 1;
	const hasContent = reasoning.length > 0 || tools.length > 0 || Boolean(turnUsage) || hasAcpContext;
	if (!hasContent) return null;

	const costText = turnUsage
		? turnUsage.model.startsWith(`${CLAUDE_CODE_PROVIDER}:`)
			? "CLI"
			: (subscriptionLabel(turnUsage.model) ??
				(typeof turnCost === "number" ? formatUsd(turnCost) : null))
		: null;

	const totals = turnUsage?.steps.reduce(
		(acc, s) => ({
			inTok: acc.inTok + (s.inputTokens ?? 0),
			outTok: acc.outTok + (s.outputTokens ?? 0),
			cacheRead: acc.cacheRead + (s.cacheReadTokens ?? 0),
		}),
		{ inTok: 0, outTok: 0, cacheRead: 0 },
	);
	const isZeroAcpToolStep = Boolean(
		hasAcpContext && (!totals || (totals.inTok === 0 && totals.outTok === 0)),
	);

	const copyJson = () => {
		const payload = {
			turn: turnNumber,
			messageId: message.id,
			usage: turnUsage ?? null,
			...(hasAcpContext ? { acpContextTokens } : {}),
			...(typeof acpUsageStepSpan === "number" ? { acpUsageStepSpan } : {}),
			reasoning: hasSealed && !revealSpoilers ? "[sealed until answered]" : reasoning,
			tools: tools.map((t) => ({
				id: t.id,
				name: t.name,
				state: t.state,
				input: t.isSealed && !revealSpoilers ? redactSpoilerFields(t.input) : t.input,
				output: t.isSealed && !revealSpoilers ? redactSpoilerFields(t.output) : t.output,
				...(t.errorText ? { errorText: t.errorText } : {}),
			})),
		};
		void copy(JSON.stringify(payload, null, 2));
	};

	return (
		<div
			data-testid="dev-turn-trace"
			className="mt-2 rounded-xl border border-dashed border-[var(--line)] bg-[var(--board-deep)] text-xs text-[var(--dust)]"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
				<button
					type="button"
					data-testid="dev-turn-trace-toggle"
					aria-expanded={open}
					onClick={(e) => {
						blurAfterPointerClick(e);
						setOpen((v) => !v);
					}}
					className="lh-code inline-flex min-h-6 flex-1 cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-0.5 text-left text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
				>
					<ChevronRightIcon
						aria-hidden="true"
						className={cn(
							"size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
							open && "rotate-90",
						)}
					/>
					<span className="font-semibold text-[var(--caution)]">turn #{turnNumber}</span>
					{turnUsage && <span className="text-[var(--chalk-soft)]">{prettyModel(turnUsage.model)}</span>}
					{reasoning.length > 0 && <span>{reasoning.length} reasoning</span>}
					{tools.length > 0 && (
						<span>
							{tools.length} {tools.length === 1 ? "tool" : "tools"}
						</span>
					)}
					{turnUsage && (
						<span>
							{turnUsage.steps.length} {turnUsage.steps.length === 1 ? "step" : "steps"}
						</span>
					)}
					{costText && <span className="text-[var(--chalk-soft)]">{costText}</span>}
				</button>

				<button
					type="button"
					data-testid="dev-turn-copy-json"
					onClick={(e) => {
						blurAfterPointerClick(e);
						copyJson();
					}}
					className="inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
				>
					{copied ? (
						<>
							<CheckIcon aria-hidden="true" className="size-3 text-[var(--tick)]" />
							<span>Copied</span>
						</>
					) : (
						<>
							<CopyIcon aria-hidden="true" className="size-3" />
							<span>Copy JSON</span>
						</>
					)}
				</button>
			</div>

			{open && (
				<div
					data-testid="dev-turn-trace-body"
					className="space-y-3 border-t border-[var(--line)] px-3 py-3 lh-code"
				>
					{hasSealed && !revealSpoilers && (
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 py-1.5 font-ui text-xs text-[var(--dust)]">
							<span>Active prompt spoiler fields are masked until answered.</span>
							<button
								type="button"
								data-testid="dev-reveal-spoilers"
								onClick={() => setRevealSpoilers(true)}
								className="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[var(--ink)] hover:bg-[var(--ink-wash)]"
							>
								<EyeIcon aria-hidden="true" className="size-3" />
								<span>Reveal spoilers</span>
							</button>
						</div>
					)}

					{(totals || hasAcpContext) && (
						<div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dust)]">
							{isZeroAcpToolStep ? (
								<span data-testid="dev-turn-acp-context">
									ctx {formatTokens(acpContextTokens!)} · ACP tool step (usage reported on turn completion)
								</span>
							) : (
								<>
									{totals && <span>in {formatTokens(totals.inTok)}</span>}
									{totals && <span>out {formatTokens(totals.outTok)}</span>}
									{totals && totals.cacheRead > 0 && <span>cache read {formatTokens(totals.cacheRead)}</span>}
									{hasAcpContext && (
										<span data-testid="dev-turn-acp-context">ctx {formatTokens(acpContextTokens!)}</span>
									)}
									{hasAcpSpan && (
										<span data-testid="dev-turn-acp-span">
											(sum across {acpUsageStepSpan} ACP steps)
										</span>
									)}
								</>
							)}
							{costText && <span>cost {costText}</span>}
						</div>
					)}

					{practiceMeta.length > 0 && (
						<div className="space-y-1">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Practice metadata
							</div>
							{practiceMeta.map((pm, idx) => (
								<div key={idx} className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--chalk-soft)]">
									{pm.mode && <span>mode: {pm.mode}</span>}
									{pm.outcome && <span>outcome: {pm.outcome}</span>}
									{pm.rung && <span>rung: {pm.rung}</span>}
									{pm.missClass && <span>miss: {pm.missClass}</span>}
									{pm.retest !== undefined && <span>retest: {pm.retest ? "yes" : "no"}</span>}
									{pm.target && pm.target.length > 0 && <span>target: {pm.target.join(", ")}</span>}
								</div>
							))}
						</div>
					)}

					{reasoning.length > 0 && (
						<div className="space-y-1.5">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Model reasoning ({reasoning.length})
							</div>
							{hasSealed && !revealSpoilers ? (
								<div className="rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 py-2 font-ui italic text-[var(--dust)]">
									Masked while active prompt is unanswered.
								</div>
							) : (
								reasoning.map((text, idx) => (
									<pre
										key={idx}
										className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--board)] p-2.5 text-xs leading-relaxed text-[var(--chalk-soft)]"
									>
										{text}
									</pre>
								))
							)}
						</div>
					)}

					{tools.length > 0 && (
						<div className="space-y-2">
							<div className="font-ui text-xs font-medium text-[var(--dust-faint)]">
								Tool calls ({tools.length})
							</div>
							{tools.map((tool) => {
								const rawStub = tool.output as { __lhHeavyDetail?: boolean; detailKey?: string } | undefined;
								const resolvedOutput =
									rawStub?.__lhHeavyDetail === true && typeof rawStub.detailKey === "string" && rawStub.detailKey in loadedDetails
										? loadedDetails[rawStub.detailKey]
										: tool.output;
								const shownInput =
									tool.isSealed && !revealSpoilers ? redactSpoilerFields(tool.input) : tool.input;
								const shownOutput =
									tool.isSealed && !revealSpoilers ? redactSpoilerFields(resolvedOutput) : resolvedOutput;
								return (
									<div
										key={tool.id}
										className="space-y-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] p-2.5"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-semibold text-[var(--caution)]">{tool.name}</span>
											<span className="text-[var(--dust-faint)]">
												{tool.state} · {tool.id}
											</span>
										</div>
										{shownInput !== undefined && (
											<pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-[var(--dust)]">
												in: {prettyJson(shownInput)}
											</pre>
										)}
										{tool.errorText && (
											<pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all text-xs text-[var(--miss)]">
												err: {tool.errorText}
											</pre>
										)}
										{shownOutput !== undefined && (
											<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs text-[var(--chalk-soft)]">
												out: {prettyJson(shownOutput)}
											</pre>
										)}
									</div>
								);
							})}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

/**
 * Live in-memory native ACP tool activity readout shown right under TeacherPresence
 * while Developer Mode is ON.
 */
export function DevLiveAcpStrip({
	activities,
	forceShow = false,
}: {
	activities: readonly TurnActivityEvent[];
	forceShow?: boolean;
}) {
	const devMode = useDeveloperMode();
	if ((!devMode && !forceShow) || activities.length === 0) return null;
	return (
		<div
			data-testid="dev-live-acp"
			className="lh-code my-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[var(--line)] bg-[var(--board-deep)] px-3 py-1.5 text-xs text-[var(--dust)]"
		>
			<span className="font-semibold text-[var(--caution)]">acp</span>
			{activities.map((act) => (
				<span
					key={act.id}
					className={cn(
						"rounded px-1.5 py-0.5",
						act.status === "running"
							? "bg-[var(--ink-wash)] text-[var(--ink)]"
							: act.status === "error"
								? "text-[var(--miss)]"
								: "text-[var(--dust-faint)]",
					)}
				>
					{act.kind}
					{act.name ? `:${act.name}` : ""}
					{act.path ? `(${act.path})` : ""} · {act.status}
				</span>
			))}
		</div>
	);
}
