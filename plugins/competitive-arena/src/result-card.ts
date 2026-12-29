import type { PluginFrontendContext, PluginToolRenderProps } from "learnharness-plugin-api";
import {
	el,
	formatClock,
	mountActionButton,
	mountNativeBadge,
	openNewArenaSession,
	stashSessionOpeningPrompt,
	verdictBadgeColor,
} from "./frontend-utils.ts";
import { createMarkSvg, createUiIcon, shortProblemLabel, verdictLabel, verdictMarkKind } from "./marks.ts";
import { type ArenaResultPayload, type ArenaResultProblem, errorMessage } from "./types.ts";

function isArenaResultPayload(value: unknown): value is ArenaResultPayload {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.title === "string" && Array.isArray(rec.problems) && typeof rec.rating_before === "number";
}

function formatMinutes(seconds: number): string {
	const mins = Math.max(1, Math.round(seconds / 60));
	return `${mins} min`;
}

export interface ArenaResultRenderOptions {
	signal?: AbortSignal;
	showHeader?: boolean;
	totalDurationLabel?: string;
	onTeach?: (problem: ArenaResultProblem) => void | Promise<void>;
	onUpsolve?: (problem: ArenaResultProblem) => void | Promise<void>;
}

/**
 * Classroom Result view (REVAMP-SPEC §6.2 Item 8, `arena-result.png`).
 * Shared between completed `arena_run` cards and `/dev/showcase#arena-result`.
 */
export function renderArenaResultView(
	container: HTMLElement,
	data: ArenaResultPayload,
	options: ArenaResultRenderOptions = {},
): void {
	const signal = options.signal;
	container.replaceChildren();

	const root = el("div", "ca-root ca-result-flat ca-result-card");
	const col = options.showHeader ? el("div", "ca-col") : root;

	if (options.showHeader) {
		const dash = el("div", "ca-dashboard");
		const header = el("header", "ca-dash-header");
		const wrap = el("div", "ca-dash-title-wrap");
		wrap.append(el("h1", "ca-dash-title", "Round finished"));
		const totalSec = data.problems.reduce((sum, p) => sum + Math.max(0, Number(p.duration_seconds || 0)), 0);
		const whenText = options.totalDurationLabel ?? `${data.title}${totalSec > 0 ? ` · ${formatClock(totalSec)}` : ""}`;
		wrap.append(el("p", "ca-dash-sub", whenText));
		header.append(wrap);
		dash.append(header, col);
		root.append(dash);
	}

	// Mono rating change line: 1580 -> 1594 +14
	const deltaSign = data.rating_delta >= 0 ? "+" : "";
	const deltaCls = data.rating_delta < 0 ? "d neg" : "d";
	const rateP = el("p", "ca-rate");
	rateP.setAttribute("aria-label", `Rating ${data.rating_before} to ${data.rating_after}, ${data.rating_delta >= 0 ? "up" : "down"} ${Math.abs(data.rating_delta)}`);
	const rateArrow = el("span", "a");
	rateArrow.append(createUiIcon("arrowRight", 14));
	rateP.append(
		el("span", "a", String(data.rating_before)),
		rateArrow,
		el("span", "b", String(data.rating_after)),
		el("span", deltaCls, `${deltaSign}${data.rating_delta}`),
	);
	col.append(rateP);

	// Per-problem verdicts with teacher marks (tick / not-yet / caution)
	const ol = el("ol", "ca-probs result");
	ol.setAttribute("aria-label", "Problems");

	for (const p of data.problems) {
		const li = document.createElement("li");
		const kind = verdictMarkKind(p.verdict);
		if (kind === "none") {
			const dash = el("span", "ca-dash-mark", "–");
			dash.setAttribute("aria-hidden", "true");
			li.append(dash);
		} else {
			li.append(createMarkSvg(kind, 22));
		}

		const nm = el("span", "nm");
		if (p.url) {
			const a = document.createElement("a");
			a.href = p.url;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			a.textContent = p.title || p.id;
			nm.append(a);
		} else {
			nm.append(document.createTextNode(p.title || p.id));
		}

		const subParts: string[] = [];
		if (typeof p.difficulty === "number") subParts.push(`CF ${p.difficulty}`);
		if (p.wrong_attempts > 0) {
			subParts.push(`${p.wrong_attempts} wrong attempt${p.wrong_attempts === 1 ? "" : "s"}`);
		}
		if (subParts.length > 0) {
			nm.append(el("small", undefined, subParts.join(" · ")));
		}
		li.append(nm);

		const st = el("span", "st");
		const word = el("b", kind === "tick" ? "ca-tk" : kind === "not-yet" ? "ca-ms" : kind === "caution" ? "ca-ca" : undefined, verdictLabel(p.verdict));
		if (kind === "none") word.style.color = "var(--dust)";
		st.append(word);

		const metaBits: string[] = [];
		if (p.duration_seconds > 0) metaBits.push(formatClock(p.duration_seconds));
		if (p.local_judge) {
			if (p.local_judge.failedCase) {
				metaBits.push(p.local_judge.failedCase);
			} else if (typeof p.local_judge.passed === "number" && typeof p.local_judge.total === "number") {
				metaBits.push(`hidden ${p.local_judge.passed}/${p.local_judge.total}`);
			}
		}
		if (metaBits.length > 0) {
			st.append(document.createTextNode(metaBits.join(" · ")));
		}
		li.append(st);
		ol.append(li);
	}
	col.append(ol);

	// Thinking vs coding split bar (from real thinking_seconds data)
	const splitTarget =
		[...data.problems].reverse().find((p) => typeof p.thinking_seconds === "number" && p.duration_seconds > 0 && p.thinking_seconds > 0) ??
		data.problems.find((p) => typeof p.thinking_seconds === "number" && p.duration_seconds > 0);
	if (splitTarget && typeof splitTarget.thinking_seconds === "number") {
		const total = Math.max(1, splitTarget.duration_seconds);
		const think = Math.max(0, Math.min(total, Math.round(splitTarget.thinking_seconds)));
		const code = Math.max(0, total - think);
		const thinkPct = Math.round((think / total) * 100);
		const codePct = 100 - thinkPct;
		const short = shortProblemLabel(splitTarget.title || splitTarget.id, splitTarget.id);

		const splitWrap = el("div", "ca-split");
		splitWrap.setAttribute(
			"aria-label",
			`On ${short}: ${formatMinutes(think)} thinking, ${formatMinutes(code)} coding`,
		);
		const bar = el("div", "ca-split-bar");
		bar.setAttribute("aria-hidden", "true");
		const iEl = document.createElement("i");
		iEl.style.width = `${thinkPct}%`;
		const sEl = document.createElement("s");
		sEl.style.width = `${codePct}%`;
		bar.append(iEl, sEl);

		const lg = el("div", "ca-split-lg");
		lg.append(
			el("span", undefined, `On ${short}: ${formatMinutes(think)} thinking`),
			el("span", undefined, `${formatMinutes(code)} coding`),
		);
		splitWrap.append(bar, lg);
		col.append(splitWrap);
	}

	// Highlighted problem to teach / upsolve: prioritize failed problem with approach note, else first unsolved, else last attempted
	const unsolved = data.problems.find((p) => verdictMarkKind(p.verdict) === "not-yet" || verdictMarkKind(p.verdict) === "caution");
	const focusProblem = unsolved ?? data.problems.find((p) => p.approach?.trim()) ?? data.problems[0];
	const approachProblem =
		(unsolved && unsolved.approach?.trim() ? unsolved : undefined) ??
		data.problems.find((p) => p.approach?.trim());

	if (approachProblem?.approach?.trim()) {
		const mine = el("div", "ca-mine");
		const short = shortProblemLabel(approachProblem.title || approachProblem.id, approachProblem.id);
		mine.append(el("span", "ca-inklabel", `your approach on ${short}`), el("p", undefined, approachProblem.approach.trim()));
		col.append(mine);
	}

	// Actions row + folded code/diff drawer ("Look closer")
	const hasDetails = data.problems.some(
		(p) => Boolean(p.final_code?.trim()) || (Array.isArray(p.attempt_diffs) && p.attempt_diffs.length > 0) || Boolean(p.reflection?.trim()),
	);
	const closerPanel = el("div", "ca-closer-panel");
	closerPanel.hidden = true;
	if (hasDetails) {
		for (const p of data.problems) {
			const hasCode = Boolean(p.final_code?.trim());
			const hasDiffs = Array.isArray(p.attempt_diffs) && p.attempt_diffs.length > 0;
			const hasRefl = Boolean(p.reflection?.trim());
			if (!hasCode && !hasDiffs && !hasRefl) continue;

			const block = el("div");
			block.append(el("strong", undefined, p.title || p.id));
			if (hasRefl) block.append(el("p", "ca-muted", p.reflection.trim()));
			if (hasDiffs) {
				for (const d of p.attempt_diffs) {
					const det = document.createElement("details");
					det.className = "ca-code-details";
					det.append(el("summary", undefined, `Diff: ${d.from} to ${d.to}`));
					const pre = el("pre", "ca-code-block");
					pre.textContent = d.diff;
					det.append(pre);
					block.append(det);
				}
			}
			if (hasCode) {
				const det = document.createElement("details");
				det.className = "ca-code-details";
				det.append(el("summary", undefined, `Final code (${p.id}.cpp)`));
				const pre = el("pre", "ca-code-block");
				pre.textContent = p.final_code.trim();
				det.append(pre);
				block.append(det);
			}
			closerPanel.append(block);
		}
	} else {
		closerPanel.append(el("p", "ca-muted", "No saved code or attempt diffs were recorded for this round."));
	}

	const row = el("div", "ca-row");
	row.style.marginTop = "22px";
	const focusShort = focusProblem ? shortProblemLabel(focusProblem.title || focusProblem.id, focusProblem.id) : "this round";
	const teachBtn = el("button", "ca-btn ink", `Teach me the idea behind ${focusShort}`);
	teachBtn.type = "button";
	teachBtn.addEventListener("click", () => {
		if (focusProblem && options.onTeach) void options.onTeach(focusProblem);
	}, signal ? { signal } : undefined);
	row.append(teachBtn);

	const lookBtn = el("button", "ca-btn quiet", "Look closer");
	lookBtn.type = "button";
	lookBtn.setAttribute("aria-expanded", "false");
	lookBtn.addEventListener("click", () => {
		const nextOpen = closerPanel.hidden;
		closerPanel.hidden = !nextOpen;
		lookBtn.setAttribute("aria-expanded", String(nextOpen));
	}, signal ? { signal } : undefined);
	row.append(lookBtn);

	row.append(el("span", "ca-sp"));

	const upsolveTarget = data.problems.find((p) => verdictMarkKind(p.verdict) === "not-yet" || verdictMarkKind(p.verdict) === "caution");
	if (upsolveTarget) {
		const upShort = shortProblemLabel(upsolveTarget.title || upsolveTarget.id, upsolveTarget.id);
		const upBtn = el("button", "ca-link", `Upsolve ${upShort} later`);
		upBtn.type = "button";
		upBtn.addEventListener("click", () => {
			if (options.onUpsolve) void options.onUpsolve(upsolveTarget);
		}, signal ? { signal } : undefined);
		row.append(upBtn);
	}

	col.append(row, closerPanel);
	container.append(root);
}

function renderStagedCard(
	ctx: PluginFrontendContext,
	container: HTMLElement,
	props: PluginToolRenderProps,
): void {
	const signal = props.signal;
	const details = (props.result?.details || props.output) as
		| {
				status?: string;
				error?: string;
				title?: string;
				purpose?: string;
				gradingPolicy?: string;
				timerMode?: string;
				totalTimeBudgetSeconds?: number;
				practiceDir?: string;
				autoLaunched?: boolean;
				launchNote?: string;
				problems?: { id: string; title: string; difficulty?: number; domain?: string; hasTests?: boolean }[];
		  }
		| undefined;

	const card = el("div", "ca-card ca-staged-card");
	container.append(card);

	if (details?.status === "unavailable" || details?.error) {
		card.append(el("div", "ca-card-title", "Arena staging failed"));
		card.append(el("p", "ca-error", details.error || props.errorText || "Unavailable"));
		return;
	}

	const inputRec = (props.input && typeof props.input === "object" ? props.input : {}) as {
		title?: string;
		purpose?: string;
		problems?: { id?: string; title?: string }[];
	};

	const title = details?.title || inputRec.title || "Arena Session";
	const header = el("div", "ca-card-header");
	const titleGroup = el("div", "ca-card-title-group");
	titleGroup.append(el("span", "ca-card-title", title));
	header.append(titleGroup);

	const pills = el("div", "ca-pills");
	if (details?.purpose || inputRec.purpose) {
		mountNativeBadge(ctx, pills, String(details?.purpose || inputRec.purpose), "var(--ink)", signal);
	}
	if (details?.timerMode && details.timerMode !== "stopwatch" && details.totalTimeBudgetSeconds) {
		mountNativeBadge(ctx, pills, `Budget ${formatClock(details.totalTimeBudgetSeconds)}`, undefined, signal);
	} else {
		mountNativeBadge(ctx, pills, "Waiting for editor", undefined, signal);
	}
	header.append(pills);
	card.append(header);

	const probList = details?.problems || inputRec.problems || [];
	if (probList.length > 0) {
		const listEl = el("ul", "ca-problem-list");
		for (const p of probList) {
			const li = el("li", "ca-problem-item");
			li.append(el("strong", "ca-problem-name", p.title || p.id || "Problem"));
			if (p.id) li.append(el("code", "ca-code-inline", `${p.id}.cpp`));
			if (typeof (p as { difficulty?: number }).difficulty === "number") {
				mountNativeBadge(ctx, li, `CF ${(p as { difficulty?: number }).difficulty}`, undefined, signal);
			}
			if ((p as { hasTests?: boolean }).hasTests) {
				mountNativeBadge(ctx, li, "Hidden tests", "var(--tick)", signal);
			}
			listEl.append(li);
		}
		card.append(listEl);
	}

	const keyHint = el(
		"div",
		"ca-key-strip",
		"Neovim keys: <leader>ma dashboard · <leader>mc card · <leader>mt samples · <leader>mj hidden judge · <leader>mh hint · <leader>mv submit/verdict",
	);
	card.append(keyHint);

	const actions = el("div", "ca-card-actions");
	const statusMsg = el("span", "ca-muted ca-inline-status", details?.launchNote || "");
	mountActionButton(
		ctx,
		actions,
		"Launch Editor",
		async () => {
			statusMsg.textContent = "Launching…";
			try {
				const res = await ctx.call<{ launched: boolean; message: string }>("launch-editor");
				if (!signal.aborted) statusMsg.textContent = res.message;
			} catch (err) {
				if (!signal.aborted) statusMsg.textContent = errorMessage(err);
			}
		},
		signal,
	);
	mountActionButton(
		ctx,
		actions,
		"Open Arena Dashboard",
		() => {
			ctx.app.openView("arena-dashboard");
		},
		signal,
		{ variant: "ghost" },
	);
	actions.append(statusMsg);
	card.append(actions);
}

function renderCompletedResultCard(
	ctx: PluginFrontendContext,
	container: HTMLElement,
	props: PluginToolRenderProps,
): void {
	const signal = props.signal;
	const data = props.output;

	if (!isArenaResultPayload(data)) {
		const fallbackFlat = el("div", "ca-result-flat");
		container.append(fallbackFlat);
		if (props.errorText) {
			fallbackFlat.append(el("p", "ca-error", props.errorText));
			return;
		}
		const mdSlot = el("div");
		fallbackFlat.append(mdSlot);
		const text = typeof data === "string" ? data : JSON.stringify(data ?? {}, null, 2);
		ctx.ui.mountMarkdown(mdSlot, { text }, { signal });
		return;
	}

	renderArenaResultView(container, data, {
		signal,
		showHeader: false,
		onTeach: async (problem) => {
			await openNewArenaSession(ctx, {
				title: `Concept: ${problem.title || problem.id}`,
				kind: "teach",
				openingPrompt: `Teach me the core idea behind ${problem.title || problem.id}${problem.approach ? `. My approach in the round was: ${problem.approach}` : "."}`,
			});
		},
		onUpsolve: async (problem) => {
			await openNewArenaSession(ctx, {
				title: `Upsolve ${problem.title || problem.id}`,
				openingPrompt: `Help me upsolve ${problem.title || problem.id}${problem.url ? ` (${problem.url})` : ""}.`,
			});
		},
	});
}

export function registerArenaToolRenderers(ctx: PluginFrontendContext): () => void {
	const offArena = ctx.registerToolRenderer({
		toolName: "arena_run",
		backgroundPresentation: "card",
		mount(container, props) {
			container.replaceChildren();
			if (props.background) {
				renderCompletedResultCard(ctx, container, props);
			} else {
				renderStagedCard(ctx, container, props);
			}
			return () => {
				container.replaceChildren();
			};
		},
	});

	const offBridge = ctx.registerToolRenderer({
		toolName: "bridge_to_teaching",
		mount(container, props) {
			container.replaceChildren();
			const payload = (props.result?.details || props.output) as
				| {
						id?: string;
						title?: string;
						openingPrompt?: string;
						propositionIds?: string[];
						error?: string;
				  }
				| undefined;

			const card = el("div", "ca-card ca-bridge-card");
			container.append(card);

			if (payload?.error || !payload?.id) {
				card.append(el("div", "ca-card-title", "Teaching Bridge"));
				card.append(el("p", "ca-error", payload?.error || props.errorText || "Session link unavailable."));
				return () => container.replaceChildren();
			}

			const header = el("div", "ca-card-header");
			header.append(el("span", "ca-card-title", `Teaching Session Ready: ${payload.title || "Concept Review"}`));
			if (Array.isArray(payload.propositionIds) && payload.propositionIds.length > 0) {
				mountNativeBadge(ctx, header, `${payload.propositionIds.length} linked nodes`, "var(--ink)", props.signal);
			}
			card.append(header);

			const actions = el("div", "ca-card-actions");
			mountActionButton(
				ctx,
				actions,
				"Open Teaching Session",
				() => {
					if (payload.openingPrompt) {
						stashSessionOpeningPrompt(payload.id!, payload.openingPrompt);
					}
					ctx.app.openSession(payload.id!);
				},
				props.signal,
				{ variant: "default" },
			);
			card.append(actions);
			return () => container.replaceChildren();
		},
	});

	return () => {
		offBridge();
		offArena();
	};
}

export { verdictBadgeColor };
