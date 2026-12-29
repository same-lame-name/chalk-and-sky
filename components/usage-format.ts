import { CLAUDE_CODE_PROVIDER, type cliContextWindowOf } from "@/src/core";

/**
 * Money/token presentation helpers (wave-4 observability UI) — shared by the
 * activity dock, session controls, and stats bar. Pure; exported for tests.
 */

export function formatContextMeasurement(tokens: number | null, limit: number | null): string {
	const numerator = tokens === null ? "?" : formatTokens(tokens);
	return limit === null ? numerator : `${numerator} / ${formatTokens(limit)}`;
}

/** CLI aliases have no global catalog limit: only this session's matching
 * response can supply a denominator. Other providers keep their catalog join. */
export function contextLimitForModel(
	model: string | undefined,
	limits: ReadonlyMap<string, number> | undefined,
	cliWindow: ReturnType<typeof cliContextWindowOf> = null,
): number | null {
	if (!model) return null;
	if (model.startsWith(`${CLAUDE_CODE_PROVIDER}:`)) return cliWindow?.model === model ? cliWindow.tokens : null;
	return limits?.get(model) ?? null;
}

/** USD for cent-scale money: >= $1 keeps two decimals, smaller keeps four. */
export function formatUsd(c: number): string {
	return c >= 1 ? `$${c.toFixed(2)}` : `$${c.toFixed(4)}`;
}

export function planCostLabel(dollars: number | null, subscription: boolean | string | readonly string[] | undefined, format = formatUsd): string {
	const labels = subscription === true ? ["ChatGPT"] : typeof subscription === "string" ? [subscription] : Array.isArray(subscription) ? [...new Set(subscription)] : [];
	return [...(dollars === null ? [] : [format(dollars)]), ...labels].join(" + ") || "—";
}

/** 38000 → "38k", 1234567 → "1.2M" — trimmed, never "38.0k". */
export function formatTokens(n: number): string {
	if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
	if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
	return String(n);
}

/** Split a provider-qualified stamp "provider:id" (the usage contracts'
 *  qualification, model-slots wave 2026-09-20) into its two coordinates.
 *  No colon = no provider qualification (a bare catalog id). */
export function splitQualified(id: string): { provider: string | null; id: string } {
	const colon = id.indexOf(":");
	if (colon === -1) return { provider: null, id };
	return { provider: id.slice(0, colon), id: id.slice(colon + 1) };
}

/** Model-only labels omit the vendor path, never versions, dates or variants.
 * Only usage callers pass `qualified`: a bare catalog id's colon belongs to
 * the model (e.g. :free), not a provider. Usage retains its provider suffix. */
export function prettyModel(id: string, qualified = false): string {
	const { provider, id: bare } = qualified ? splitQualified(id) : { provider: null, id };
	const short = bare.includes("/") ? bare.slice(bare.lastIndexOf("/") + 1) : bare;
	return provider ? `${short} · ${provider}` : short;
}

const KNOWN_BRAND_TOKENS: Readonly<Record<string, string>> = {
	claude: "Claude",
	deepseek: "DeepSeek",
	gemini: "Gemini",
	gpt: "GPT",
	openai: "OpenAI",
	qwen: "Qwen",
	llama: "Llama",
	mistral: "Mistral",
	mixtral: "Mixtral",
	grok: "Grok",
	kimi: "Kimi",
	glm: "GLM",
	minimax: "MiniMax",
	sonnet: "Sonnet",
	opus: "Opus",
	haiku: "Haiku",
	flash: "Flash",
	pro: "Pro",
	lite: "Lite",
	mini: "Mini",
	nano: "Nano",
	turbo: "Turbo",
	codex: "Codex",
	preview: "Preview",
};

/** Calm classroom display name for a model ID (Locked Decision Q2):
 *  - "anthropic/claude-sonnet-4-20250514" -> "Claude Sonnet 4"
 *  - "deepseek/deepseek-flash"            -> "DeepSeek Flash"
 *  - "gemini-2.5-pro"                     -> "Gemini 2.5 Pro"
 *  - "gpt-5"                              -> "GPT-5"
 *  - "o3-mini"                            -> "o3-mini"
 */
export function humanModelLabel(modelId: string | undefined): string {
	if (!modelId?.trim()) return "Teacher";
	const short = prettyModel(modelId)
		.replace(/:(?:free|thinking|latest|beta)$/i, "")
		.replace(/-(?:20\d{2}-?\d{2}-?\d{2}|20\d{6})$/, "")
		.trim();
	if (!short) return "Teacher";
	if (/^o[1-9](?:-|$)/i.test(short)) return short.toLowerCase();
	const tokens = short.split(/[-_]+/).filter(Boolean);
	if (tokens.length === 0) return "Teacher";
	const out: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const raw = tokens[i]!;
		const low = raw.toLowerCase();
		if (low === "gpt" && i + 1 < tokens.length && /^\d/.test(tokens[i + 1]!)) {
			out.push(`GPT-${tokens[i + 1]!}`);
			i++;
			continue;
		}
		if (Object.hasOwn(KNOWN_BRAND_TOKENS, low)) {
			out.push(KNOWN_BRAND_TOKENS[low]!);
		} else if (/^\d+(?:\.\d+)*$/.test(raw)) {
			out.push(raw);
		} else {
			out.push(raw[0]!.toUpperCase() + raw.slice(1));
		}
	}
	return out.join(" ");
}