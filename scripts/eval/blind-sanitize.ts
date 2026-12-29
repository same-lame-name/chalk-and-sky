/**
 * Canonical transcript normalizer & metadata stripper for Layer 3 (Blinded Pairwise A/B Judge)
 * and Layer 4 (Owner Blind Spot-Check Packet) (`IMP-0` / `P-WS6a`).
 *
 * Guarantees zero leakage of commit SHAs, model/provider IDs, timestamps, system headers,
 * or opaque DB hashes (`chat_*`, `curr_*`, `unit_*`, `uprob_*`, `csrc_*`, `obj_*`).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { LhMessage, SideChatThread } from "../../src/core/index.ts";
import type {
	EvalPairId,
	SanitizedTranscript,
	SanitizedTranscriptBundle,
	SanitizedTranscriptTurn,
} from "./types.ts";

const OPAQUE_ID_PATTERNS: ReadonlyArray<{ readonly re: RegExp; readonly prefix: string }> = [
	{ re: /\bchat_[A-Za-z0-9_-]{4,}\b/g, prefix: "session" },
	{ re: /\bcurr_[A-Za-z0-9_-]{4,}\b/g, prefix: "path" },
	{ re: /\bunit_[A-Za-z0-9_-]{4,}\b/g, prefix: "step" },
	{ re: /\buprob_[A-Za-z0-9_-]{4,}\b/g, prefix: "prob" },
	{ re: /\bcsrc_[A-Za-z0-9_-]{4,}\b/g, prefix: "source" },
	{ re: /\bobj_[A-Za-z0-9_-]{4,}\b/g, prefix: "obj" },
	{ re: /\btc_[A-Za-z0-9_-]{4,}\b/g, prefix: "call" },
	{ re: /\bskev_[A-Za-z0-9_-]{4,}\b/g, prefix: "ev" },
];

const METADATA_PATTERNS: ReadonlyArray<{ readonly re: RegExp; readonly replacement: string }> = [
	{ re: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g, replacement: "[timestamp]" },
	{ re: /\b(?:HEAD\s+|commit\s+|sha256[:=]\s*)[0-9a-f]{7,64}\b/gi, replacement: "[revision]" },
	{ re: /\b[0-9a-f]{40}\b/gi, replacement: "[revision]" },
	{
		re: /\b(?:deepseek|anthropic|openai|google|gemini|claude|gpt|qwen|llama|mistral|xai|grok|openrouter|antigravity):[A-Za-z0-9._/-]+\b/gi,
		replacement: "[model]",
	},
	{
		re: /\b(?:deepseek-(?:flash|chat|reasoner|v\d+)|claude-(?:sonnet|opus|haiku)-[0-9.-]+|gemini-4-[a-z0-9-]+|gemini-(?:helium|hydrogen|argon|neon|carbon)|gemini-\d+(?:\.\d+)?-(?:pro|flash|lite|neon|carbon|helium|hydrogen|argon)|gpt-[45][A-Za-z0-9.-]*)\b/gi,
		replacement: "[model]",
	},
	{ re: /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]{64,}/gi, replacement: "[Drawing Pad PNG attached]" },
];

class NeutralIdMapper {
	private readonly maps = new Map<string, Map<string, string>>();

	normalize(text: string): string {
		let out = text;
		for (const { re, replacement } of METADATA_PATTERNS) {
			out = out.replace(re, replacement);
		}
		for (const { re, prefix } of OPAQUE_ID_PATTERNS) {
			let table = this.maps.get(prefix);
			if (!table) {
				table = new Map<string, string>();
				this.maps.set(prefix, table);
			}
			out = out.replace(re, (match) => {
				const existing = table!.get(match);
				if (existing) return existing;
				const next = `${prefix}_${table!.size + 1}`;
				table!.set(match, next);
				return next;
			});
		}
		return out.replace(/\r\n?/g, "\n").trim();
	}
}

function summarizeToolCall(name: string, argsRaw: unknown, mapper: NeutralIdMapper): SanitizedTranscriptTurn | null {
	const args = (argsRaw && typeof argsRaw === "object" ? argsRaw : {}) as Record<string, unknown>;

	if (name === "quiz" || name === "probe" || name === "explain" || name === "recall") {
		const q = typeof args.question === "string" ? args.question : "";
		const opts = Array.isArray(args.options)
			? args.options
					.map((o, idx) => {
						const rec = (o && typeof o === "object" ? o : {}) as { label?: unknown };
						return `${String.fromCharCode(65 + idx)}. ${String(rec.label ?? "")}`;
					})
					.join(" | ")
			: "";
		const line = opts ? `${q}\nOptions: ${opts}` : q;
		return { role: "posed_check", text: mapper.normalize(`[${name}] ${line}`) };
	}

	if (name === "ask_user_question") {
		const formatSingle = (qObj: Record<string, unknown>): string => {
			const q = typeof qObj.question === "string" ? qObj.question.trim() : "";
			const details = typeof qObj.details === "string" ? qObj.details.trim() : "";
			const opts = Array.isArray(qObj.options)
				? qObj.options
						.map((o, idx) => {
							const rec = (o && typeof o === "object" ? o : {}) as { label?: unknown; description?: unknown };
							const lbl = String(rec.label ?? "").trim();
							const desc = typeof rec.description === "string" && rec.description.trim() ? ` (${rec.description.trim()})` : "";
							return `${String.fromCharCode(65 + idx)}. ${lbl}${desc}`;
						})
						.join(" | ")
				: "";
			return [q, details, opts ? `Options: ${opts}` : ""].filter(Boolean).join("\n");
		};
		const body = Array.isArray(args.questions)
			? args.questions
					.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
					.map((item) => formatSingle(item))
					.filter(Boolean)
					.join("\n---\n")
			: formatSingle(args);
		if (!body) return null;
		return { role: "posed_check", text: mapper.normalize(`[ask_user_question] ${body}`) };
	}

	if (name === "problem" || name === "coding_problem") {
		const title = typeof args.title === "string" ? args.title : "Problem";
		const stmt = typeof args.statement === "string" ? args.statement : "";
		return { role: "posed_check", text: mapper.normalize(`[${name}: ${title}] ${stmt}`) };
	}

	if (name === "conclude" || name === "record_lesson_evidence" || name === "skip_challenge_passed") {
		const summaryParts: string[] = [name];
		if (typeof args.outcome === "string") summaryParts.push(`outcome=${args.outcome}`);
		if (typeof args.rung === "string") summaryParts.push(`rung=${args.rung}`);
		if (typeof args.status === "string") summaryParts.push(`status=${args.status}`);
		if (typeof args.modality === "string") summaryParts.push(`modality=${args.modality}`);
		if (typeof args.verdict === "string") summaryParts.push(`verdict="${args.verdict}"`);
		if (typeof args.evidenceSummary === "string") summaryParts.push(`summary="${args.evidenceSummary}"`);
		return { role: "verdict", text: mapper.normalize(summaryParts.join(" | ")) };
	}

	if (name === "curriculum_propose_draft" || name === "curriculum_patch") {
		const summary = typeof args.summary === "string" ? args.summary : typeof args.title === "string" ? args.title : "";
		const units = Array.isArray(args.units) ? `${args.units.length} units` : "";
		const ops = Array.isArray(args.operations) ? `${args.operations.length} ops` : "";
		const detail = [summary, units, ops].filter(Boolean).join(" — ");
		return { role: "draft_or_patch", text: mapper.normalize(`[${name}] ${detail || "(structured payload)"}`) };
	}

	return null;
}

const QUESTION_TOOL_SET = new Set(["probe", "quiz", "explain", "recall", "ask_user_question"]);

function parseQuestionAnswerPayload(msg: Extract<LhMessage, { role: "toolResult" }>): Record<string, unknown> | null {
	const merged: Record<string, unknown> = {};
	const textContent = Array.isArray(msg.content)
		? msg.content
				.filter((b): b is { type: "text"; text: string } => b.type === "text" && typeof b.text === "string")
				.map((b) => b.text)
				.join("\n")
				.trim()
		: "";
	if (textContent) {
		const firstLine = textContent.split("\n")[0]?.trim() ?? "";
		for (const candidate of [textContent, firstLine]) {
			if (!candidate.startsWith("{")) continue;
			try {
				const parsed = JSON.parse(candidate) as unknown;
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					Object.assign(merged, parsed as Record<string, unknown>);
					break;
				}
			} catch {
				/* try next candidate */
			}
		}
	}
	if (msg.details && typeof msg.details === "object" && !Array.isArray(msg.details)) {
		// Merge details without clobbering richer compact JSON answers (e.g. lettered options) with empty arrays.
		for (const [k, v] of Object.entries(msg.details as Record<string, unknown>)) {
			if (v === undefined) continue;
			if (k === "answers" && Array.isArray(merged.answers) && merged.answers.length > 0) {
				if (!Array.isArray(v) || v.length === 0) continue;
				const mergedHasLetters = merged.answers.some(
					(item) => Boolean(item && typeof item === "object" && typeof (item as { letter?: unknown }).letter === "string"),
				);
				if (mergedHasLetters) continue;
			}
			merged[k] = v;
		}
	}
	return Object.keys(merged).length > 0 ? merged : null;
}

function summarizeLearnerAnswer(
	msg: Extract<LhMessage, { role: "toolResult" }>,
	mapper: NeutralIdMapper,
): SanitizedTranscriptTurn | null {
	if (msg.isError || !QUESTION_TOOL_SET.has(msg.toolName)) return null;
	const payload = parseQuestionAnswerPayload(msg);
	if (!payload) return null;

	const isDismissed = payload.dismissed === true;
	const parts: string[] = [];
	if (isDismissed) {
		parts.push("[Dismissed via Esc]");
	} else if (payload.dontKnow === true) {
		parts.push("I don't know");
	} else {
		const answers = Array.isArray(payload.answers)
			? payload.answers
					.map((a) => {
						if (!a || typeof a !== "object") return "";
						const rec = a as { label?: unknown; letter?: unknown };
						const label = typeof rec.label === "string" ? rec.label.trim() : "";
						if (!label) return "";
						const letter = typeof rec.letter === "string" && rec.letter.trim() ? `${rec.letter.trim()}. ` : "";
						return `${letter}${label}`;
					})
					.filter(Boolean)
			: [];
		if (answers.length > 0) parts.push(answers.join(" | "));
		if (typeof payload.other === "string" && payload.other.trim()) {
			parts.push(`Other: ${payload.other.trim()}`);
		}
		if (typeof payload.text === "string" && payload.text.trim()) {
			parts.push(payload.text.trim());
		}
	}

	const meta: string[] = [];
	if (!isDismissed && typeof payload.correct === "boolean") {
		meta.push(`correct=${payload.correct}`);
	}
	if (!isDismissed && typeof payload.confidence === "number" && Number.isFinite(payload.confidence)) {
		meta.push(`confidence=${payload.confidence}%`);
	}
	const metaLine = meta.length > 0 ? `(${meta.join(", ")})` : "";
	const thinkingRaw =
		typeof payload.thinking === "string" && payload.thinking.trim()
			? payload.thinking.trim()
			: typeof payload.note === "string" && payload.note.trim()
				? payload.note.trim()
				: "";
	const readingRaw =
		typeof payload.readingThinking === "string" && payload.readingThinking.trim()
			? payload.readingThinking.trim()
			: typeof payload.thinkingWhileReading === "string" && payload.thinkingWhileReading.trim()
				? payload.thinkingWhileReading.trim()
				: "";

	const headerLine = [parts.join(" | "), metaLine].filter(Boolean).join(" ").trim();
	const lines: string[] = [];
	if (headerLine) lines.push(headerLine);
	if (thinkingRaw) lines.push(`Thinking: ${thinkingRaw}`);
	if (readingRaw) lines.push(`Reading note: ${readingRaw}`);
	const normalized = mapper.normalize(lines.join("\n"));
	if (!normalized) return null;
	return { role: "learner_answer", text: normalized };
}

const ROLE_HEADER: Readonly<Record<SanitizedTranscriptTurn["role"], string>> = {
	learner: "[Learner]",
	learner_answer: "[Learner Answer]",
	tutor: "[Tutor]",
	posed_check: "[Posed Check / Problem]",
	verdict: "[Verdict / Conclude]",
	draft_or_patch: "[Draft Summary / Staged Patch]",
	sketch: "[Drawing Pad Sketch Description]",
};

export function renderCanonicalTranscriptMarkdown(turns: readonly SanitizedTranscriptTurn[]): string {
	return turns.map((t) => `${ROLE_HEADER[t.role]}\n${t.text}`).join("\n\n");
}

/**
 * Convert raw `LhMessage[]` into a blind-safe canonical `SanitizedTranscript`
 * with zero metadata, timestamps, model names, or opaque DB IDs.
 */
export function sanitizeMessagesToTranscript(params: {
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly room: string;
	readonly scenarioSummary: string;
	readonly messages: readonly LhMessage[];
}): SanitizedTranscript {
	const mapper = new NeutralIdMapper();
	const turns: SanitizedTranscriptTurn[] = [];

	for (const msg of params.messages) {
		if (msg.role === "custom") {
			if (msg.customType === "practice-thinking" && msg.content.trim()) {
				turns.push({ role: "learner", text: mapper.normalize(msg.content) });
			}
			continue;
		}
		if (msg.role === "toolResult") {
			const ansTurn = summarizeLearnerAnswer(msg, mapper);
			if (ansTurn) turns.push(ansTurn);
			continue;
		}
		if (msg.role === "user") {
			const content = msg.content;
			if (typeof content === "string") {
				const clean = mapper.normalize(content);
				if (clean) turns.push({ role: "learner", text: clean });
			} else if (Array.isArray(content)) {
				const textParts: string[] = [];
				let hasImg = false;
				for (const b of content) {
					if (b.type === "text" && b.text.trim()) textParts.push(b.text.trim());
					else if (b.type === "image") hasImg = true;
				}
				if (hasImg) {
					turns.push({ role: "sketch", text: "[Drawing Pad PNG attached]" });
				}
				const clean = mapper.normalize(textParts.join("\n"));
				if (clean) turns.push({ role: "learner", text: clean });
			}
			continue;
		}
		if (msg.role === "assistant" && Array.isArray(msg.content)) {
			let proseParts: string[] = [];
			const flushProse = () => {
				if (proseParts.length === 0) return;
				const clean = mapper.normalize(proseParts.join("\n"));
				if (clean) turns.push({ role: "tutor", text: clean });
				proseParts = [];
			};
			for (const b of msg.content) {
				if (b.type === "text" && b.text.trim()) {
					proseParts.push(b.text.trim());
				} else if (b.type === "toolCall") {
					flushProse();
					const tcTurn = summarizeToolCall(b.name, b.arguments, mapper);
					if (tcTurn) turns.push(tcTurn);
				}
			}
			flushProse();
		}
	}

	return {
		pairId: params.pairId,
		title: params.title,
		room: params.room,
		scenarioSummary: mapper.normalize(params.scenarioSummary),
		turns,
		markdown: renderCanonicalTranscriptMarkdown(turns),
	};
}

/**
 * Convert persisted `SideChatThread[]` (actual Margin Side-Chat learner/helper exchanges)
 * into a blind-safe canonical `SanitizedTranscript` for `AB-08`.
 */
export function sanitizeSideChatThreadsToTranscript(params: {
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly room: string;
	readonly scenarioSummary: string;
	readonly threads: readonly SideChatThread[];
}): SanitizedTranscript {
	const mapper = new NeutralIdMapper();
	const turns: SanitizedTranscriptTurn[] = [];

	for (const thread of params.threads) {
		const anchorText = thread.anchor?.blockText?.trim();
		if (anchorText) {
			turns.push({
				role: "posed_check",
				text: mapper.normalize(`[Anchored passage] ${anchorText.slice(0, 320)}`),
			});
		}
		for (const msg of thread.messages) {
			const clean = mapper.normalize(msg.text ?? "");
			if (!clean) continue;
			turns.push({
				role: msg.role === "user" ? "learner" : "tutor",
				text: clean,
			});
		}
	}

	return {
		pairId: params.pairId,
		title: params.title,
		room: params.room,
		scenarioSummary: mapper.normalize(params.scenarioSummary),
		turns,
		markdown: renderCanonicalTranscriptMarkdown(turns),
	};
}

/** Re-sanitize an arbitrary pre-built transcript pair through the exact same canonical normalizer. */
export function sanitizeTranscriptPair(
	oldRaw: SanitizedTranscript,
	newRaw: SanitizedTranscript,
): { readonly oldTranscript: SanitizedTranscript; readonly newTranscript: SanitizedTranscript } {
	const normalizeOne = (t: SanitizedTranscript): SanitizedTranscript => {
		const mapper = new NeutralIdMapper();
		const turns = t.turns.map((turn) => ({
			role: turn.role,
			text: mapper.normalize(turn.text),
		}));
		return {
			pairId: t.pairId,
			title: t.title,
			room: t.room,
			scenarioSummary: mapper.normalize(t.scenarioSummary),
			turns,
			markdown: renderCanonicalTranscriptMarkdown(turns),
		};
	};
	return {
		oldTranscript: normalizeOne(oldRaw),
		newTranscript: normalizeOne(newRaw),
	};
}

export function writeTranscriptBundle(dir: string, bundle: SanitizedTranscriptBundle): string {
	const resolved = path.resolve(dir);
	fs.mkdirSync(resolved, { recursive: true });
	const bundlePath = path.join(resolved, "bundle.json");
	fs.writeFileSync(bundlePath, `${JSON.stringify(bundle, null, "\t")}\n`, "utf8");
	for (const [pairId, transcript] of Object.entries(bundle.transcripts)) {
		fs.writeFileSync(path.join(resolved, `${pairId}.md`), `${transcript.markdown}\n`, "utf8");
	}
	return bundlePath;
}

export function readTranscriptBundle(dir: string): SanitizedTranscriptBundle {
	const bundlePath = path.join(path.resolve(dir), "bundle.json");
	if (!fs.existsSync(bundlePath)) {
		throw new Error(`Transcript bundle not found at ${bundlePath}`);
	}
	return JSON.parse(fs.readFileSync(bundlePath, "utf8")) as SanitizedTranscriptBundle;
}
