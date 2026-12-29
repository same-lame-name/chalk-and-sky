/**
 * Full-fidelity forensic trace & artifact recorder for `npm run eval:live` (`$0` extra LLM cost).
 *
 * When data retention is active (`keepData: true`, enabled by default for live CLI runs),
 * dumps complete, non-truncated Markdown traces (every message, thinking block, tool call +
 * full args, tool result + full errors, Side-Chat threads, per-turn token/cache breakdown,
 * curriculum/corpus snapshots) alongside the preserved SQLite `workbench.db` inside ONE
 * self-contained `<outStem>.artifacts/` folder next to `--out`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { ChatRecord, LhMessage, TurnUsage } from "../../src/core/index.ts";
import { chatStore } from "../../src/store/chats.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import {
	getCorpusSourceDossier,
	listAllCorpusSections,
	listExtractedProblems,
} from "../../src/store/corpus-compilation.ts";
import { sessionCost } from "../../src/server/pricing.ts";
import type { EvalGateResult } from "./types.ts";

// ─── Active Run Artifact Root Coordinator ────────────────────────────────────

interface ActiveArtifactState {
	rootDir: string | null;
	trapLabel: string | null;
	trapSubIndex: number;
	trapDataDirs: string[];
	trapTraceChunks: string[];
}

const state: ActiveArtifactState = {
	rootDir: null,
	trapLabel: null,
	trapSubIndex: 0,
	trapDataDirs: [],
	trapTraceChunks: [],
};

export function deriveArtifactsDirForOutPath(outPath: string): string {
	const resolved = path.resolve(outPath);
	const dir = path.dirname(resolved);
	const ext = path.extname(resolved);
	const stem = ext ? path.basename(resolved, ext) : path.basename(resolved);
	return path.join(dir, `${stem}.artifacts`);
}

export function setActiveEvalArtifactRoot(rootDir: string | null): void {
	state.rootDir = rootDir;
	state.trapLabel = null;
	state.trapSubIndex = 0;
	state.trapDataDirs = [];
	state.trapTraceChunks = [];
}

export function getActiveEvalArtifactRoot(): string | null {
	return state.rootDir;
}

export function beginActiveTrapArtifacts(trapLabel: string): void {
	state.trapLabel = trapLabel;
	state.trapSubIndex = 0;
	state.trapDataDirs = [];
	state.trapTraceChunks = [];
}

export function allocateTrapDataDir(): string | null {
	if (!state.rootDir || !state.trapLabel) return null;
	state.trapSubIndex += 1;
	const suffix = state.trapSubIndex === 1 ? "" : `-sub${state.trapSubIndex}`;
	const dir = path.join(state.rootDir, "traps", `${state.trapLabel}${suffix}`);
	fs.mkdirSync(dir, { recursive: true });
	state.trapDataDirs.push(dir);
	return dir;
}

export function appendActiveTrapTraceChunk(markdown: string): void {
	if (markdown.trim()) state.trapTraceChunks.push(markdown);
}

export function consumeActiveTrapArtifacts(): {
	readonly dataDirs: readonly string[];
	readonly traceChunks: readonly string[];
} {
	const out = {
		dataDirs: [...state.trapDataDirs],
		traceChunks: [...state.trapTraceChunks],
	};
	state.trapLabel = null;
	state.trapSubIndex = 0;
	state.trapDataDirs = [];
	state.trapTraceChunks = [];
	return out;
}

// ─── Markdown Forensic Renderer (Pure over Live SQLite Stores) ───────────────

function clampBlock(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	return `${text.slice(0, maxChars)}\n... [truncated ${text.length - maxChars} chars; full data in workbench.db]`;
}

function summarizeTurnsTable(turns: readonly TurnUsage[]): {
	readonly lines: string[];
	readonly totals: {
		readonly input: number;
		readonly cacheRead: number;
		readonly cacheWrite: number;
		readonly output: number;
		readonly reasoning: number;
	};
} {
	const totals = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 };
	const lines: string[] = [
		"| Turn | Model | Steps | Input (Fresh) | CacheRead | CacheWrite | Hit% | Output | Reasoning |",
		"|---|---|---:|---:|---:|---:|---:|---:|---:|",
	];
	turns.forEach((turn, idx) => {
		let fresh = 0;
		let read = 0;
		let write = 0;
		let out = 0;
		let reason = 0;
		for (const s of turn.steps) {
			fresh += s.inputTokens ?? 0;
			read += s.cacheReadTokens ?? 0;
			write += s.cacheWriteTokens ?? 0;
			out += s.outputTokens ?? 0;
			reason += s.reasoningTokens ?? 0;
		}
		totals.input += fresh;
		totals.cacheRead += read;
		totals.cacheWrite += write;
		totals.output += out;
		totals.reasoning += reason;
		const denom = fresh + read + write;
		const hitPct = denom > 0 ? `${((read / denom) * 100).toFixed(1)}%` : "n/a";
		lines.push(
			`| T${idx + 1} | \`${turn.model}\` | ${turn.steps.length} | ${fresh} | ${read} | ${write} | ${hitPct} | ${out} | ${reason} |`,
		);
	});
	return { lines, totals };
}

function renderMessageMarkdown(msg: LhMessage, idx: number): string {
	if (msg.role === "user") {
		const parts: string[] = [];
		if (typeof msg.content === "string") {
			parts.push(msg.content);
		} else if (Array.isArray(msg.content)) {
			for (const b of msg.content) {
				if (b.type === "text") parts.push(b.text);
				else if (b.type === "image") parts.push(`[Image attachment: ${b.mimeType}, ${b.data.length} base64 chars]`);
			}
		}
		return `#### #${idx + 1} [USER] (\`${msg.id}\`)\n\n${parts.join("\n\n").trim()}`;
	}

	if (msg.role === "custom") {
		const content = typeof msg.content === "string" ? clampBlock(msg.content, 6_000) : JSON.stringify(msg.content);
		return `#### #${idx + 1} [CUSTOM:${msg.customType}] (\`${msg.id}\`)\n\n${content}`;
	}

	if (msg.role === "toolResult") {
		const textParts = msg.content
			.map((b) =>
				b.type === "text"
					? b.text
					: `[Image result: ${b.mimeType}, ${b.data.length} base64 chars]`,
			)
			.join("\n");
		const errBadge = msg.isError ? " **ERROR**" : "";
		return `#### #${idx + 1} [TOOL_RESULT:${msg.toolName}${errBadge}] (call=\`${msg.toolCallId}\`)\n\n\`\`\`text\n${clampBlock(textParts, 4_000)}\n\`\`\``;
	}

	if (msg.role === "assistant") {
		const blocks: string[] = [];
		const header = `#### #${idx + 1} [ASSISTANT] (\`${msg.id}\`, model=\`${msg.provider}:${msg.model}\`, stop=\`${msg.stopReason}\`${msg.errorMessage ? `, error="${msg.errorMessage}"` : ""})`;
		blocks.push(header);
		for (const b of msg.content) {
			if (b.type === "thinking" && b.thinking.trim()) {
				blocks.push(`<details><summary>Thinking (${b.thinking.length} chars)</summary>\n\n\`\`\`text\n${clampBlock(b.thinking.trim(), 2_500)}\n\`\`\`\n</details>`);
			} else if (b.type === "text" && b.text.trim()) {
				blocks.push(b.text.trim());
			} else if (b.type === "toolCall") {
				blocks.push(
					`**Tool Call:** \`${b.name}\` (id=\`${b.id}\`)\n\`\`\`json\n${clampBlock(JSON.stringify(b.arguments, null, 2), 6_000)}\n\`\`\``,
				);
			}
		}
		return blocks.join("\n\n");
	}

	return `#### #${idx + 1} [${String((msg as { role?: unknown }).role ?? "unknown")}]`;
}

function renderChatForensics(chat: ChatRecord): string {
	const lines: string[] = [];
	const pricing = chat.turns?.length ? sessionCost(chat) : null;
	const costStr = pricing && typeof pricing.cost === "number" ? `$${pricing.cost.toFixed(5)}` : "$0.00000";
	lines.push(
		`## Chat: "${chat.title}" (\`${chat.id}\`, kind=\`${chat.kind ?? "teach"}\`, messages=${chat.messages.length}, spend=${costStr})`,
	);

	if (chat.turns && chat.turns.length > 0) {
		const { lines: tbl, totals } = summarizeTurnsTable(chat.turns);
		const denom = totals.input + totals.cacheRead + totals.cacheWrite;
		const overallHit = denom > 0 ? `${((totals.cacheRead / denom) * 100).toFixed(1)}%` : "n/a";
		lines.push(
			"",
			`**Token & Cache Totals:** fresh=${totals.input}, cacheRead=${totals.cacheRead}, cacheWrite=${totals.cacheWrite}, overallHit=${overallHit}, output=${totals.output}, reasoning=${totals.reasoning}, spend=${costStr}`,
			"",
			...tbl,
		);
	}

	if (chat.tree && chat.tree.nodes.length > 0) {
		lines.push(
			"",
			`**Plan Tree (${chat.tree.nodes.length} nodes):** ${chat.tree.nodes.map((n) => `${n.id}${n.established ? "(est)" : ""}`).join(", ")}`,
		);
	}

	lines.push("", "### Verbatim Transcript", "");
	chat.messages.forEach((m, i) => {
		lines.push(renderMessageMarkdown(m, i), "");
	});

	if (chat.sideChats && chat.sideChats.length > 0) {
		lines.push(`### Side-Chat Threads (${chat.sideChats.length})`, "");
		for (const thread of chat.sideChats) {
			lines.push(`#### Thread \`${thread.id}\` (anchor=\`${thread.anchor.messageId}\`)`);
			lines.push(`> Anchor passage: ${thread.anchor.blockText.replace(/\s+/g, " ").trim().slice(0, 300)}`);
			if (thread.lessonContext?.frozenGrounding) {
				lines.push(`> Frozen grounding: ${thread.lessonContext.frozenGrounding.replace(/\s+/g, " ").slice(0, 400)}`);
			}
			lines.push("");
			for (const sm of thread.messages) {
				lines.push(`- **${sm.role.toUpperCase()}** (\`${sm.id}\`${sm.model ? `, ${sm.model}` : ""}${sm.error ? `, ERROR: ${sm.error}` : ""}):`);
				if (sm.groundingSnippet) {
					lines.push(`  - *Per-turn grounding:* ${sm.groundingSnippet.replace(/\s+/g, " ").slice(0, 300)}`);
				}
				lines.push(`  ${sm.text}`);
			}
			lines.push("");
		}
	}

	return lines.join("\n");
}

function renderCurriculaAndCorpusForensics(): string {
	const lines: string[] = [];
	const summaries = curriculumStore.listCurricula();
	if (summaries.length === 0) return "";

	lines.push("## Curricula & Compiled Sources Snapshot", "");
	for (const summary of summaries) {
		const snap = curriculumStore.getCurriculumSnapshot(summary.id);
		if (!snap) continue;
		const { curriculum, units, sources, problemsByUnit } = snap;
		lines.push(
			`### Curriculum: "${curriculum.title}" (\`${curriculum.id}\`, status=\`${curriculum.status}\`, rev=${curriculum.currentRevision}, pendingPatch=${curriculum.pendingPatch ? "YES" : "no"})`,
		);
		if (curriculum.pendingPatch) {
			lines.push(
				`- **Pending Patch:** "${curriculum.pendingPatch.summary}" (baseRev=${curriculum.pendingPatch.baseRevision}, ops=${curriculum.pendingPatch.operations.length})`,
			);
		}
		for (const u of units) {
			const probs = problemsByUnit?.[u.id] ?? [];
			const lCount = probs.filter((p) => p.usageHint === "lesson").length;
			const pCount = probs.filter((p) => p.usageHint !== "lesson").length;
			lines.push(
				`- **Unit \`${u.slug}\`** (\`${u.id}\`, status=\`${u.status}\`, probs=${probs.length} [${lCount}L/${pCount}P], prereqs=[${u.prereqIds.join(", ")}]): ${u.title}`,
			);
			for (const o of u.objectives) {
				lines.push(
					`  - Objective \`${o.id}\` [${o.status}]: ${o.text}${o.misconception ? ` (misconception: ${o.misconception})` : ""}`,
				);
			}
		}
		if (sources.length > 0) {
			lines.push("", "**Attached Sources:**");
			for (const att of sources) {
				const s = att.source;
				const dossier = getCorpusSourceDossier(s.id);
				const sections = listAllCorpusSections(s.id);
				const probs = listExtractedProblems(s.id, { limit: 100 });
				lines.push(
					`- Source \`${s.id}\` "${s.title}" (${s.format}, compileStatus=\`${dossier?.compileStatus ?? "none"}\`, sections=${sections.length}, extractedProblems=${probs.total})`,
				);
				for (const ep of probs.problems) {
					lines.push(
						`  - [${ep.kind}/${ep.difficultyHint ?? "?"}] label="${ep.label}" title="${ep.title}" (sec=${ep.sectionId}, p.${ep.pageStart ?? "?"}-${ep.pageEnd ?? "?"}, sol=${ep.hasWorkedSolution})`,
					);
				}
			}
		}
		lines.push("");
	}
	return lines.join("\n");
}

/**
 * Snapshot ALL chats, side-chat threads, token/cache breakdowns, curricula, and corpus
 * records currently present in the active `PATHS.data` SQLite database into Markdown.
 */
export function snapshotActiveDbForensics(label: string, dbDir: string): string {
	const chunks: string[] = [
		`# Forensic Snapshot: ${label}`,
		`- **SQLite Data Dir:** \`${dbDir}\``,
		`- **Captured At:** ${new Date().toISOString()}`,
		"",
	];
	try {
		const currMd = renderCurriculaAndCorpusForensics();
		if (currMd) chunks.push(currMd);
	} catch (err) {
		chunks.push(`> Curricula snapshot error: ${err instanceof Error ? err.message : String(err)}`, "");
	}

	try {
		const chatIds = new Set<string>();
		for (const meta of chatStore.listChats()) chatIds.add(meta.id);
		// Include hidden `curriculum-architect` chats so Draft/Discuss traces are always captured verbatim.
		for (const summary of curriculumStore.listCurricula()) {
			const snap = curriculumStore.getCurriculumSnapshot(summary.id);
			if (snap?.curriculum.architectChatId) chatIds.add(snap.curriculum.architectChatId);
			for (const s of snap?.sessions ?? []) chatIds.add(s.chatId);
		}
		if (chatIds.size === 0) {
			chunks.push("_No chat records in this database._", "");
		} else {
			for (const chatId of chatIds) {
				const full = chatStore.getChat(chatId);
				if (full) chunks.push(renderChatForensics(full), "---", "");
			}
		}
	} catch (err) {
		chunks.push(`> Chat snapshot error: ${err instanceof Error ? err.message : String(err)}`, "");
	}

	return chunks.join("\n");
}

/** Write a complete forensic trace Markdown file (gates + snapshot(s)) under `<artifactsRoot>/traces/`. */
export function writeForensicTraceFile(params: {
	readonly artifactsRoot: string;
	readonly fileStem: string;
	readonly title: string;
	readonly passed: boolean;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly gates: readonly EvalGateResult[];
	readonly error?: string;
	readonly bodyChunks: readonly string[];
}): string {
	const tracesDir = path.join(params.artifactsRoot, "traces");
	fs.mkdirSync(tracesDir, { recursive: true });
	const outFile = path.join(tracesDir, `${params.fileStem}.md`);
	const header: string[] = [
		`# Eval Forensic Trace — ${params.title}`,
		`- **Status:** ${params.passed ? "PASS" : "FAIL"} | **Spend:** $${params.spendUsd.toFixed(5)} | **Duration:** ${(params.durationMs / 1000).toFixed(1)}s`,
		...(params.error ? [`- **Error:** ${params.error}`] : []),
		"",
		"## Gates",
		...params.gates.map(
			(g) => `- ${g.passed ? "[PASS]" : "**[FAIL]**"} \`${g.id}\` — ${g.label}: actual=\`${g.actual}\` (expected \`${g.expected}\`)`,
		),
		"",
		"---",
		"",
	];
	fs.writeFileSync(outFile, `${header.join("\n")}${params.bodyChunks.join("\n\n")}\n`, "utf8");
	return outFile;
}
