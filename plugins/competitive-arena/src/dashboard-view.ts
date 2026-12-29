import type { PluginFrontendContext } from "learnharness-plugin-api";
import { el, formatClock, lifetime, openNewArenaSession } from "./frontend-utils.ts";
import { createMarkSvg, createTitleUnderlineSvg, createUiIcon, describeEnvIssues, shortProblemLabel, verdictLabel, verdictMarkKind } from "./marks.ts";
import { mountRatingChart } from "./rating-chart.ts";
import { type ArenaDashboardState, CANONICAL_DOMAINS, errorMessage } from "./types.ts";

export type ArenaPaneId = "domains" | "rating" | "recent" | "rounds";
export type ArenaLobbyTab = "next" | "strengths" | "history";

export interface ArenaMountOptions {
	initialMode?: "focus" | "wide";
	initialPanes?: ArenaPaneId[];
	initialTab?: ArenaLobbyTab;
	/** Pin the round clock to a fixed instant for deterministic showcase rendering. */
	fixedNowMs?: number;
	/** Skip localStorage persistence (used by `/dev/showcase`). */
	skipStorage?: boolean;
}

const TAB_STORAGE_KEY = "ca:arena-lobby-tab";

function readStoredTab(skipStorage?: boolean): ArenaLobbyTab {
	if (skipStorage) return "next";
	try {
		const raw = globalThis.localStorage?.getItem(TAB_STORAGE_KEY);
		if (raw === "strengths" || raw === "history") return raw;
		return "next";
	} catch {
		return "next";
	}
}

function writeStoredTab(tab: ArenaLobbyTab, skipStorage?: boolean) {
	if (skipStorage) return;
	try {
		globalThis.localStorage?.setItem(TAB_STORAGE_KEY, tab);
	} catch {
		// ignore storage quota errors
	}
}

function shortDayLabel(iso: string | undefined): string {
	if (!iso) return "";
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function createArenaDashboardMount(
	ctx: PluginFrontendContext,
	observe: (fn: (state: ArenaDashboardState | null, error?: string) => void, signal: AbortSignal) => void,
	publishState: (state: ArenaDashboardState) => void,
	_triggerRefresh: () => void,
	options: ArenaMountOptions = {},
) {
	return function mountArenaDashboard(container: HTMLElement, hostSignal: AbortSignal): () => void {
		const scope = lifetime(hostSignal, ctx.signal);
		const signal = scope.signal;
		const hostChrome =
			container.dataset.hostChrome === "true" || container.closest("[data-host-chrome='true']") !== null;

		const root = el("div", "ca-root ca-dashboard");
		const header = el("header", "ca-dash-header lh-drag");
		const titleWrap = el("div", "ca-dash-title-wrap");
		const titleBlock = el("div", "ca-dash-title-block");
		const titleEl = el("h1", "ca-dash-title", "Arena");
		titleBlock.append(titleEl, createTitleUnderlineSvg());
		const subEl = el("p", "ca-dash-sub");
		titleWrap.append(titleBlock, subEl);

		const headerRight = el("div", "ca-header-right");
		header.append(titleWrap, headerRight);

		const errorEl = el("p", "ca-error");
		errorEl.setAttribute("role", "alert");

		const body = el("div", "ca-body-host");
		if (hostChrome) {
			root.append(errorEl, body);
		} else {
			root.append(header, errorEl, body);
		}
		container.append(root);

		let latestState: ArenaDashboardState | null = null;
		let tab: ArenaLobbyTab =
			options.initialTab ??
			(options.initialMode === "wide" ? "strengths" : readStoredTab(options.skipStorage));
		let fixOpen = false;
		let confirmEndRound = false;
		let ledgeDraft = "";
		let ledgeBusy = false;

		let clockTimer: ReturnType<typeof setInterval> | null = null;
		const stopClock = () => {
			if (clockTimer !== null) {
				clearInterval(clockTimer);
				clockTimer = null;
			}
		};
		signal.addEventListener("abort", stopClock, { once: true });

		let renderScope = lifetime(signal);

		function setTab(nextTab: ArenaLobbyTab) {
			tab = nextTab;
			writeStoredTab(nextTab, options.skipStorage);
			renderAll();
		}

		function emitHostHeader(title: string, subtitle: string, hasActiveRound: boolean) {
			if (!hostChrome) return;
			globalThis.dispatchEvent(
				new CustomEvent("lh:plugin-view-header", {
					detail: { title, subtitle, hideComposer: hasActiveRound },
				}),
			);
		}

		function renderHeader(state: ArenaDashboardState) {
			headerRight.replaceChildren();
			const active = state.active;
			let nextTitle = "Arena";
			let nextSub = "";
			if (active) {
				nextTitle = active.title;
				nextSub = active.attached ? "Arena — Your editor is connected" : "Arena — Waiting for your editor";
			} else {
				const g = state.standing?.global;
				const l = state.ladder;
				const tier = g?.tier || "Unrated";
				const level = l?.level ?? 1;
				const up = l?.pending_upsolve;
				const upsolveText = up ? `upsolve owed: ${up.title || up.problem_id}` : "no upsolve owed";
				nextSub = `${tier} — ThemeCP level ${level} (${upsolveText})`;
			}
			titleEl.textContent = nextTitle;
			subEl.textContent = nextSub;
			emitHostHeader(nextTitle, nextSub, Boolean(active));
		}

		function renderRoundBoard(state: ArenaDashboardState) {
			stopClock();
			const active = state.active!;
			const col = el("div", "ca-col");

			const clockRow = el("div", "ca-clock");
			clockRow.setAttribute("role", "timer");
			const elapsedEl = el("span", "ca-clock t");
			const ofEl = active.totalTimeBudgetSeconds > 0 ? el("span", "of", `of ${formatClock(active.totalTimeBudgetSeconds)}`) : null;
			const updateClock = () => {
				const now = options.fixedNowMs ?? Date.now();
				const elapsedSec = Math.max(0, Math.floor((now - active.startedAtMs) / 1000));
				elapsedEl.textContent = formatClock(elapsedSec);
			};
			updateClock();
			if (options.fixedNowMs === undefined) {
				clockTimer = setInterval(updateClock, 1000);
			}
			clockRow.append(elapsedEl);
			if (ofEl) clockRow.append(ofEl);

			col.append(clockRow);
			col.append(el("p", "ca-aside", "The problems are on your desk in your editor. I'll keep time."));

			const trimmedEvent = active.lastEventText?.trim();
			if (trimmedEvent && !trimmedEvent.toLowerCase().includes("waiting for attach") && active.attached) {
				// Show at most one aside line for editor activity when attached.
				const note = el("p", "ca-aside");
				note.textContent = `(${trimmedEvent})`;
				col.append(note);
			}

			const ol = el("ol", "ca-probs round");
			ol.setAttribute("aria-label", "Problems in this round");
			active.problems.forEach((p, idx) => {
				const li = document.createElement("li");
				const isCurrent = active.activeProblemId === p.id || p.live.state === "working";
				const markKind = verdictMarkKind(p.live.verdict);
				if (isCurrent && markKind !== "tick") li.className = "now";

				if (markKind !== "none") {
					li.append(createMarkSvg(markKind, 22));
				} else if (isCurrent) {
					const dot = el("span", "ca-dot ink");
					dot.setAttribute("aria-hidden", "true");
					li.append(dot);
				} else {
					const dot = el("span", "ca-dot");
					dot.setAttribute("aria-hidden", "true");
					li.append(dot);
				}

				li.append(el("span", "slot", `P${idx + 1}`));

				const nm = el("span", "nm");
				nm.append(document.createTextNode(p.title || p.id));
				const subBits: string[] = [];
				if (typeof p.difficulty === "number") subBits.push(`CF ${p.difficulty}`);
				if (p.live.approach) subBits.push("approach noted");
				if (subBits.length > 0) {
					nm.append(el("small", undefined, subBits.join(", ")));
				}
				li.append(nm);

				const st = el("span", "st");
				if (markKind === "tick") {
					st.classList.add("ca-tk");
					st.textContent = verdictLabel(p.live.verdict);
				} else if (isCurrent) {
					const samp =
						typeof p.live.samplesPassed === "number" && typeof p.live.samplesTotal === "number"
							? `, samples ${p.live.samplesPassed}/${p.live.samplesTotal}`
							: "";
					st.textContent = `working${samp}`;
				} else if (p.live.verdict) {
					if (markKind === "not-yet") st.classList.add("ca-ms");
					st.textContent = verdictLabel(p.live.verdict);
				} else {
					st.textContent = "not opened";
				}
				li.append(st);
				ol.append(li);
			});
			col.append(ol);

			const foot = el("div", "ca-row");
			const focusProb = active.problems.find((p) => p.id === active.activeProblemId) ?? active.problems[0];
			if (focusProb?.url) {
				const link = document.createElement("a");
				link.className = "ca-link";
				link.href = focusProb.url;
				link.target = "_blank";
				link.rel = "noopener noreferrer";
				link.textContent = `Open ${shortProblemLabel(focusProb.title || focusProb.id, focusProb.id)} in the browser`;
				foot.append(link);
			} else {
				const launchBtn = el("button", "ca-link", "Open in editor");
				launchBtn.type = "button";
				launchBtn.addEventListener("click", async () => {
					const res = await ctx.call<{ launched: boolean; message: string }>("launch-editor");
					if (!signal.aborted && !res.launched) errorEl.textContent = res.message;
				}, { signal: renderScope.signal });
				foot.append(launchBtn);
			}
			foot.append(el("span", "ca-sp"));

			if (confirmEndRound) {
				const cancelBtn = el("button", "ca-link", "Keep going");
				cancelBtn.type = "button";
				cancelBtn.addEventListener("click", () => {
					confirmEndRound = false;
					renderAll();
				}, { signal: renderScope.signal });
				const confirmBtn = el("button", "ca-btn quiet", "Abandon & settle");
				confirmBtn.type = "button";
				confirmBtn.addEventListener("click", async () => {
					confirmBtn.disabled = true;
					try {
						const next = await ctx.call<ArenaDashboardState>("abandon-active");
						if (!signal.aborted) {
							confirmEndRound = false;
							publishState(next);
						}
					} catch (err) {
						if (!signal.aborted) errorEl.textContent = errorMessage(err);
						confirmBtn.disabled = false;
					}
				}, { signal: renderScope.signal });
				foot.append(cancelBtn, confirmBtn);
			} else {
				const endBtn = el("button", "ca-btn quiet", "End the round early");
				endBtn.type = "button";
				endBtn.addEventListener("click", () => {
					confirmEndRound = true;
					renderAll();
				}, { signal: renderScope.signal });
				foot.append(endBtn);
			}
			col.append(foot);
			const scroll = el("div", "ca-body-scroll");
			scroll.append(col);
			body.append(scroll);
		}

		function renderBottomLedge() {
			const ledgeWrap = el("div", "ca-ledge-wrap");
			const form = el("form", "ca-ledge");
			form.setAttribute("aria-label", "Solve a problem");
			const holder = el("span", "ca-holder");
			holder.setAttribute("role", "status");
			holder.append(createUiIcon("chalk", 15), document.createTextNode("The chalk is with you"));

			const input = document.createElement("input");
			input.type = "text";
			input.value = ledgeDraft;
			input.placeholder = "Paste a problem link, or tell me what you'd like to practise…";
			input.setAttribute("aria-label", "Paste a problem link, or tell me what you'd like to practise");

			const sendBtn = document.createElement("button");
			sendBtn.type = "submit";
			sendBtn.className = "ca-ledge-send";
			sendBtn.setAttribute("aria-label", "Start Arena session");
			sendBtn.disabled = !ledgeDraft.trim() || ledgeBusy;
			sendBtn.append(createUiIcon("send", 15));

			input.addEventListener("input", () => {
				ledgeDraft = input.value;
				sendBtn.disabled = !ledgeDraft.trim() || ledgeBusy;
			}, { signal: renderScope.signal });

			form.addEventListener("submit", async (e) => {
				e.preventDefault();
				const raw = ledgeDraft.trim();
				if (!raw || ledgeBusy || signal.aborted) return;
				ledgeBusy = true;
				input.disabled = true;
				sendBtn.disabled = true;
				errorEl.textContent = "";
				try {
					const isUrl = /^https?:\/\//i.test(raw);
					await openNewArenaSession(ctx, {
						title: isUrl ? "Arena Problem" : "Arena Practice",
						openingPrompt: isUrl ? `Let's solve this problem in the Arena: ${raw}` : raw,
					});
					if (!signal.aborted) {
						ledgeDraft = "";
						input.value = "";
					}
				} catch (err) {
					if (!signal.aborted) errorEl.textContent = errorMessage(err);
				} finally {
					ledgeBusy = false;
					if (!signal.aborted) {
						input.disabled = false;
						sendBtn.disabled = !ledgeDraft.trim();
					}
				}
			}, { signal: renderScope.signal });

			form.append(holder, input, sendBtn);
			ledgeWrap.append(form);
			body.append(ledgeWrap);
		}

		function renderLobby(state: ArenaDashboardState) {
			const col = el("div", "ca-col");

			col.append(
				el(
					"p",
					"ca-lobby-intro",
					"Welcome back to the floor. Four problems, one sitting — solve in your editor while I keep time.",
				),
			);

			// Single-stage underline tabs replacing Widen
			const tablist = el("div", "ca-tabs");
			tablist.setAttribute("role", "tablist");
			tablist.setAttribute("aria-label", "Arena stage");
			const tabs: ReadonlyArray<[ArenaLobbyTab, string]> = [
				["next", "Next round"],
				["strengths", "Strengths"],
				["history", "History"],
			];
			for (const [id, label] of tabs) {
				const btn = document.createElement("button");
				btn.type = "button";
				btn.className = "ca-tab";
				btn.setAttribute("role", "tab");
				btn.setAttribute("data-testid", `arena-tab-${id}`);
				btn.setAttribute("aria-selected", String(tab === id));
				btn.textContent = label;
				btn.addEventListener("click", () => setTab(id), { signal: renderScope.signal });
				tablist.append(btn);
			}
			col.append(tablist);

			if (tab === "next") {
				renderNextRoundTab(col, state);
			} else if (tab === "strengths") {
				renderStrengthsTab(col, state);
			} else {
				renderHistoryTab(col, state);
			}

			const scroll = el("div", "ca-body-scroll");
			scroll.append(col);
			body.append(scroll);
			if (!hostChrome) renderBottomLedge();
		}

		function renderNextRoundTab(col: HTMLElement, state: ArenaDashboardState) {
			const g = state.standing?.global;
			const l = state.ladder;
			const up = l?.pending_upsolve;
			const recent: any[] = Array.isArray(state.standing?.recent_history) ? state.standing.recent_history : [];
			const lastRated = [...recent].reverse().find((r) => r?.rated);
			const envDesc = describeEnvIssues(state.environment?.items || []);

			// Standing line
			const standingP = el("p", "ca-standing");
			standingP.append(el("span", "ca-standing-r", String(g?.rating ?? 1200)));
			if (lastRated) {
				const delta = Number(lastRated.rating_delta || 0);
				const sign = delta >= 0 ? "+" : "";
				const dEl = el("span", `ca-standing-d${delta < 0 ? " neg" : ""}`, `${sign}${delta}`);
				const day = shortDayLabel(lastRated.timestamp);
				const tail = `after ${lastRated.title || lastRated.problem_id}${day ? `, ${day}` : ""}`;
				standingP.append(dEl, el("span", undefined, tail));
			} else {
				standingP.append(el("span", undefined, `${g?.tier || "Unrated"}, ready to begin`));
			}
			col.append(standingP);

			// Primary raised patch
			const patch = el("section", "ca-patch");
			if (up) {
				patch.append(
					el("h2", "ca-prompt", `You owe yourself one: ${up.title || up.problem_id}`),
					el("p", "ca-frame", "Clear this upsolve to unlock your next rated ThemeCP round."),
				);
			} else {
				const slots: number[] = Array.isArray(l?.slots) && l.slots.length > 0 ? l.slots : [1000, 1200, 1400, 1500];
				patch.append(
					el("h2", "ca-prompt", `Your next round: ThemeCP level ${l?.level ?? 1}`),
					el("p", "ca-frame", "Four problems, one sitting. You solve in your editor; I keep time and check the hidden tests."),
				);
				const grid = el("div", "ca-slots");
				slots.slice(0, 4).forEach((cf, idx) => {
					const card = el("div", "ca-slot");
					card.append(el("span", undefined, `P${idx + 1}`), el("b", undefined, `CF ${cf}`));
					grid.append(card);
				});
				patch.append(grid);
			}

			if (envDesc) {
				const block = el("div", "ca-block");
				block.setAttribute("role", "status");
				const icon = createUiIcon("warning", 18);
				icon.classList.add("ca-block-icon");
				const copy = document.createElement("span");
				copy.append(el("b", undefined, envDesc.headline), document.createTextNode(` ${envDesc.body}`));
				block.append(icon, copy);
				patch.append(block);

				if (fixOpen) {
					const sheet = el("div", "ca-fix-sheet");
					const shHead = el("div", "ca-fix-head");
					shHead.append(el("strong", undefined, "How to get the room ready"));
					const closeFix = el("button", "ca-icon-x");
					closeFix.type = "button";
					closeFix.setAttribute("aria-label", "Hide instructions");
					closeFix.append(createUiIcon("close", 15));
					closeFix.addEventListener("click", () => {
						fixOpen = false;
						renderAll();
					}, { signal: renderScope.signal });
					shHead.append(closeFix);
					sheet.append(shHead);

					for (const cmd of envDesc.commands) {
						const row = el("div", "ca-fix-cmd-row");
						row.append(el("span", undefined, cmd.label), el("code", undefined, cmd.command));
						sheet.append(row);
					}
					const shFoot = el("div", "ca-row");
					if (envDesc.needsPointerSync) {
						const syncBtn = el("button", "ca-btn ca-btn-sm quiet", "Sync editor pointer");
						syncBtn.type = "button";
						syncBtn.addEventListener("click", async () => {
							const res = await ctx.call<{ state: ArenaDashboardState }>("sync-pointer");
							if (!signal.aborted && res?.state) publishState(res.state);
						}, { signal: renderScope.signal });
						shFoot.append(syncBtn);
					}
					const settingsBtn = el("button", "ca-btn ca-btn-sm quiet", "Open Arena settings");
					settingsBtn.type = "button";
					settingsBtn.addEventListener("click", () => ctx.app.openSettings(), { signal: renderScope.signal });
					shFoot.append(settingsBtn);
					sheet.append(shFoot);
					patch.append(sheet);
				}
			}

			const row = el("div", "ca-row");
			if (envDesc) {
				const fixBtn = el("button", "ca-btn quiet", fixOpen ? "Hide setup help" : "Show me how to fix it");
				fixBtn.type = "button";
				fixBtn.addEventListener("click", () => {
					fixOpen = !fixOpen;
					renderAll();
				}, { signal: renderScope.signal });
				row.append(fixBtn);
			} else if (up) {
				const waiveBtn = el("button", "ca-btn quiet", "Waive upsolve");
				waiveBtn.type = "button";
				waiveBtn.addEventListener("click", async () => {
					waiveBtn.disabled = true;
					try {
						const next = await ctx.call<ArenaDashboardState>("waive-upsolve", { reason: "Waived from Arena Focus" });
						if (!signal.aborted) publishState(next);
					} catch (err) {
						if (!signal.aborted) errorEl.textContent = errorMessage(err);
						waiveBtn.disabled = false;
					}
				}, { signal: renderScope.signal });
				row.append(waiveBtn);
			}

			row.append(el("span", "ca-sp"));

			const startBtn = el("button", "ca-btn ink", up ? "Revisit it" : "Begin round");
			startBtn.type = "button";
			startBtn.disabled = Boolean(envDesc?.blocking);
			startBtn.addEventListener("click", async () => {
				startBtn.disabled = true;
				try {
					if (up) {
						await openNewArenaSession(ctx, {
							title: `Upsolve ${up.title || up.problem_id}`,
							openingPrompt: `Help me solve and clear my pending ThemeCP upsolve: ${up.problem_id}${up.url ? ` (${up.url})` : ""}.`,
						});
					} else {
						await openNewArenaSession(ctx, {
							title: "ThemeCP Round",
							openingPrompt: "Check my ThemeCP ladder status and upsolve gate, then start my next ThemeCP round.",
						});
					}
				} catch (err) {
					if (!signal.aborted) errorEl.textContent = errorMessage(err);
					startBtn.disabled = false;
				}
			}, { signal: renderScope.signal });
			row.append(startBtn);
			patch.append(row);
			col.append(patch);
		}

		function renderStrengthsTab(col: HTMLElement, state: ArenaDashboardState) {
			const stack = el("div", "ca-stage-stack");

			// Domains vs current rating
			const domSection = el("section", "ca-stage-section");
			domSection.append(
				el("h2", "ca-stage-heading", "Domains"),
				el("p", "ca-note", "Average difficulty you've solved, against your rating (the line). Furthest first — click any domain to launch a calibrated drill."),
			);
			const learnerRating = Number(state.standing?.global?.rating ?? 1200);
			const domains = state.standing?.domains || {};
			const attempted: { name: string; avg: number }[] = [];
			const untouched: string[] = [];

			for (const dom of CANONICAL_DOMAINS) {
				const st = domains[dom];
				if (st && st.attempted && st.solved > 0 && st.avg_solved_difficulty > 0) {
					attempted.push({ name: dom, avg: Number(st.avg_solved_difficulty) });
				} else {
					untouched.push(dom);
				}
			}
			attempted.sort((a, b) => a.avg - b.avg);

			const minAvg = attempted.length > 0 ? Math.min(800, ...attempted.map((d) => d.avg)) : 800;
			const maxRef = Math.max(learnerRating + 50, minAvg + 200, ...attempted.map((d) => d.avg));
			const pctFor = (val: number) => Math.max(0, Math.min(100, Math.round(((val - minAvg) / (maxRef - minAvg)) * 100)));
			const ratingLinePct = pctFor(learnerRating);

			for (const item of attempted) {
				const rowBtn = document.createElement("button");
				rowBtn.type = "button";
				rowBtn.className = "ca-dom";
				rowBtn.title = `Practise ${item.name}`;
				const bar = el("span", "ca-dom-bar");
				const dot = document.createElement("i");
				dot.style.left = `${pctFor(item.avg)}%`;
				const tick = document.createElement("b");
				tick.style.left = `${ratingLinePct}%`;
				bar.append(dot, tick);
				rowBtn.append(
					el("span", "ca-dom-n", item.name === "Algorithmic Techniques (except DP)" ? "Algorithmic techniques" : item.name),
					bar,
					el("span", "ca-dom-v", String(Math.round(item.avg))),
				);
				rowBtn.addEventListener("click", async () => {
					await openNewArenaSession(ctx, {
						title: `Drill: ${item.name}`,
						openingPrompt: `Stage a rated ${item.name} drill calibrated to my current Arena standing and recent performance.`,
					});
				}, { signal: renderScope.signal });
				domSection.append(rowBtn);
			}

			if (attempted.length === 0) {
				domSection.append(el("p", "ca-note", "No rated solves in any domain yet."));
			} else if (untouched.length > 0) {
				domSection.append(el("p", "ca-note", `${untouched[0]}: nothing solved yet.`));
			}
			stack.append(domSection);

			// Rating curve
			const ratingSection = el("section", "ca-stage-section");
			ratingSection.append(el("h2", "ca-stage-heading", "Rating"));
			const chartHost = el("div");
			mountRatingChart(chartHost, state.ratingSeries || [], renderScope.signal, { hideTitle: true });
			ratingSection.append(chartHost);
			const pts = state.ratingSeries || [];
			const rated = state.standing?.global?.rated_solved ?? pts.filter((p) => p.rated).length;
			const peak = state.standing?.global?.max_rating ?? (pts.length > 0 ? Math.max(...pts.map((p) => p.ratingAfter)) : 1200);
			const nowRating = state.standing?.global?.rating ?? 1200;
			ratingSection.append(
				el("p", "ca-note", `${rated} rated problem${rated === 1 ? "" : "s"}, peak ${peak}${peak === nowRating ? " (now)" : ""}`),
			);
			stack.append(ratingSection);

			col.append(stack);
		}

		function renderHistoryTab(col: HTMLElement, state: ArenaDashboardState) {
			const stack = el("div", "ca-stage-stack");

			// Recent rated problems
			const recentSection = el("section", "ca-stage-section");
			recentSection.append(el("h2", "ca-stage-heading", "Recent problems"));
			const recent: any[] = Array.isArray(state.standing?.recent_history)
				? [...state.standing.recent_history].reverse()
				: [];
			if (recent.length === 0) {
				recentSection.append(el("p", "ca-note", "No Arena submissions recorded yet."));
			} else {
				const tw = el("div", "ca-table-wrap");
				const tbl = el("table", "ca-table");
				const thead = document.createElement("thead");
				const hr = document.createElement("tr");
				hr.append(el("th", undefined, "Problem"), el("th", "m", "CF"), el("th", "m", "Time"), el("th", "m", "Δ"));
				thead.append(hr);
				const tbody = document.createElement("tbody");
				for (const e of recent.slice(0, 12)) {
					const tr = document.createElement("tr");
					tr.className = "clickable";
					const delta = Number(e.rating_delta || 0);
					const sign = delta >= 0 ? "+" : "";
					const dCell = el("td", `m ${delta >= 0 ? "ca-tk" : "ca-ms"}`, e.rated ? `${sign}${delta}` : "—");
					const nameCell = document.createElement("td");
					const nameWrap = document.createElement("span");
					nameWrap.style.display = "inline-flex";
					nameWrap.style.alignItems = "center";
					nameWrap.style.gap = "8px";
					const mk = verdictMarkKind(e.verdict ?? (e.solved ? "AC" : undefined));
					if (mk !== "none") nameWrap.append(createMarkSvg(mk, 14));
					nameWrap.append(document.createTextNode(String(e.title || e.problem_id || "—")));
					nameCell.append(nameWrap);
					tr.append(
						nameCell,
						el("td", "m", typeof e.difficulty === "number" ? String(e.difficulty) : "—"),
						el("td", "m", formatClock(Number(e.duration_seconds || 0))),
						dCell,
					);
					tr.addEventListener("click", async () => {
						await openNewArenaSession(ctx, {
							title: `Revisit ${e.title || e.problem_id}`,
							openingPrompt: `Let's review and upsolve ${e.title || e.problem_id}${e.url ? ` (${e.url})` : ""}.`,
						});
					}, { signal: renderScope.signal });
					tbody.append(tr);
				}
				tbl.append(thead, tbody);
				tw.append(tbl);
				recentSection.append(tw, el("p", "ca-note", "Click any row to upsolve or review it."));
			}
			stack.append(recentSection);

			// ThemeCP rounds
			const rounds: any[] = state.ladderRounds || [];
			if (rounds.length > 0) {
				const roundsSection = el("section", "ca-stage-section");
				roundsSection.append(el("h2", "ca-stage-heading", "ThemeCP rounds"));
				const tw = el("div", "ca-table-wrap");
				const tbl = el("table", "ca-table");
				const thead = document.createElement("thead");
				const hr = document.createElement("tr");
				hr.append(el("th", undefined, "Level"), el("th", undefined, "Theme"), el("th", "m", "Solved"), el("th", "m", "Verdict"));
				thead.append(hr);
				const tbody = document.createElement("tbody");
				for (const r of rounds.slice(0, 10)) {
					const solvedCount = Array.isArray(r.problems)
						? r.problems.filter((p: { solved?: unknown }) => Boolean(p?.solved)).length
						: Array.isArray(r.solved_in_time)
							? r.solved_in_time.length
							: 0;
					const totalCount = Array.isArray(r.problems) ? r.problems.length : 4;
					const tr = document.createElement("tr");
					const stText = r.ak ? "AK" : r.closed_at ? "Drop" : "Open";
					const stClass = r.ak ? "m ca-tk" : r.closed_at ? "m ca-ms" : "m";
					tr.append(
						el("td", undefined, `L${r.level ?? "?"}`),
						el("td", undefined, String(r.theme || "mixed")),
						el("td", "m", `${solvedCount}/${totalCount}`),
						el("td", stClass, stText),
					);
					tbody.append(tr);
				}
				tbl.append(thead, tbody);
				tw.append(tbl);
				roundsSection.append(tw);
				stack.append(roundsSection);
			}

			col.append(stack);
		}

		function renderAll() {
			stopClock();
			renderScope.abort();
			renderScope = lifetime(signal);
			body.replaceChildren();
			if (!latestState) {
				headerRight.replaceChildren();
				subEl.textContent = "Loading…";
				emitHostHeader("Arena", "Loading…", false);
				return;
			}
			renderHeader(latestState);
			if (latestState.active) {
				renderRoundBoard(latestState);
			} else {
				renderLobby(latestState);
			}
		}

		observe((state, loadError) => {
			if (signal.aborted) return;
			if (loadError) {
				errorEl.textContent = loadError;
				return;
			}
			if (!state) return;
			errorEl.textContent = "";
			latestState = state;
			renderAll();
		}, signal);

		return () => {
			stopClock();
			scope.abort();
			root.remove();
		};
	};
}
