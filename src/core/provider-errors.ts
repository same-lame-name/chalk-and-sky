/**
 * Centralized provider error classification & inline error-notice detection.
 *
 * Pure, browser-safe module shared across every transport (built-in pi-ai
 * providers, custom OpenAI-compatible endpoints, ChatGPT, GitHub Copilot, xAI,
 * Claude Code CLI, Antigravity ACP), server settlement, extraction retries,
 * and React UI banners.
 */

export type ProviderErrorKind =
	| "rate_limit"            // Transient 429 / RPM / TPM / Gemini RESOURCE_EXHAUSTED — RETRYABLE
	| "quota_exhausted"       // Permanent insufficient_quota / org spend limit / multi-hour reset — STOP
	| "billing"               // Permanent 402 / credit balance too low / payment required — STOP
	| "auth"                  // Permanent 401/403 / invalid key / expired grant — STOP
	| "context_length"        // Permanent max context / too many tokens / 413 payload too large — STOP
	| "incomplete_generation" // stopReason === "length" | "max_tokens" or empty after stripping <think> — STOP
	| "network"               // Transient ETIMEDOUT/ECONNRESET/5xx/timeout — RETRYABLE
	| "generic";

export interface ClassifiedProviderError {
	readonly kind: ProviderErrorKind;
	readonly resetLabel: string | null;
}

/** Typed failure thrown when a model truncates output at max_tokens / stopReason === "length". */
export class IncompleteGenerationError extends Error {
	readonly stopReason: string;

	constructor(message = "Model stopped early at output limit (stopReason: length).", stopReason = "length") {
		super(message);
		this.name = "IncompleteGenerationError";
		this.stopReason = stopReason;
	}
}

const MAX_INLINE_NOTICE_CHARS = 360;
const LEADING_NOTICE_CHROME_RE = /^(?:#{1,6}\s*)*(?:[\u26a0\u26a1\ufe0f\u2757\u274c\u{1f6a8}]+\s*)*/u;

const RESET_DURATION_RE = /\bresets in\s+(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?/i;
const MULTI_HOUR_RESET_RE = /\b\d+[dh]\b/;

const AUTH_ERROR_RE =
	/\b(?:invalid[ _-]?api[ _-]?key|incorrect api key|authentication[ _-]?(?:error|failed)|not signed in|session expired|invalid_grant|expired grant|authorization could not be refreshed|permission is missing|unauthorized|forbidden|(?:http|status(?:\s+code)?|code|error)[^\n]{0,20}\b(?:401|403))\b|^\s*(?:401|403)\b/i;

// Never match bare word "billing" ("503 Service Unavailable: billing service temporarily down" is transient network).
const BILLING_ERROR_RE =
	/\b(?:credit balance is too low|insufficient credits?|out of credits?|billing hard limit|billing_not_active|account is not active|payment required|add credits|purchase credits|(?:http|status(?:\s+code)?|code|error)[^\n]{0,20}\b402)\b|^\s*402\b/i;

// Explicit account-level exhaustion only. Never match bare "exceeded your current quota" or "RESOURCE_EXHAUSTED"
// here — Gemini sends those on transient 429 per-minute RPM limits ("Please retry in 41.6s.").
const QUOTA_EXHAUSTED_RE =
	/\b(?:individual quota reached|usage limit reached|subscription_sharing_usage_limit_exceeded|insufficient_quota|no credits remaining|credit_balance_exhausted|organization_usage_limit_exceeded|organization_spend_limit_exceeded|project_spend_limit_exceeded|free tier limit reached|upgrade your subscription to increase your limits)\b/i;

const CONTEXT_LENGTH_RE =
	/\b(?:context[ _-]?length(?:_exceeded)?|maximum context length|prompt is too long|too many tokens|request too large|payload too large|(?:http|status(?:\s+code)?|code|error)[^\n]{0,20}\b413)\b|^\s*413\b/i;

const INCOMPLETE_GENERATION_RE =
	/\b(?:incomplete[ _-]?generation|stop_?reason\s*[:=]\s*["']?(?:length|max_tokens)|finish_?reason\s*[:=]\s*["']?(?:length|max_tokens)|truncated(?:\s+output|\s+response)|hit (?:the )?(?:output|token) limit)\b/i;

const RATE_LIMIT_RE =
	/\b(?:rate[ _-]?limit(?:ed| exceeded)?|too many requests|resource_exhausted|exceeded your current quota|quota exceeded|overloaded|(?:http|status(?:\s+code)?|code|error)[^\n]{0,20}\b429)\b|^\s*429\b/i;

const NETWORK_ERROR_RE =
	/\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network error|connect timeout|read timeout|timed out|timeout|bad gateway|service unavailable|gateway timeout|(?:http|status(?:\s+code)?|code|error)[^\n]{0,20}\b(?:500|502|503|504))\b|^\s*(?:500|502|503|504)\b/i;

const INLINE_PROVIDER_NOTICE_RE =
	/\b(?:individual quota reached|usage limit reached|quota exceeded|rate[ _-]?limit(?:ed| exceeded)?|upgrade your subscription to increase your limits|credit balance is too low|insufficient[_ ]quota|exceeded your current quota|free tier limit reached)\b/i;

const INLINE_ENVELOPE_START_RE =
	/^(?:error\b|api\s+error\b|http\b|status(?:\s+code)?\s*\d{3}\b|(?:402|429|500|502|503|504)\b|\{|you\s+(?:have\s+)?(?:reached|exceeded)\b|your\s+(?:credit\s+balance|quota|usage)\b|individual\s+quota\s+reached\b|usage\s+limit\s+reached\b|free\s+tier\s+limit\s+reached\b|rate[ _-]?limit(?:ed| exceeded)?\b|quota\s+exceeded\b|insufficient[_ ]quota\b|credit\s+balance\s+is\s+too\s+low\b|resource_exhausted\b|subscription_sharing_usage_limit_exceeded\b|organization_(?:usage|spend)_limit_exceeded\b|project_spend_limit_exceeded\b)/i;

const URL_STRIP_RE = /https?:\/\/\S+/gi;

const INLINE_RESET_CONTEXT_RE = /\b(?:quota|limit|subscription|credits?)\b/i;

const SECRET_TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/g;

/** Extract a concise, tabular-friendly reset window (e.g. `23h49m27s` -> `23h 49m`). */
export function parseProviderResetLabel(message: string): string | null {
	if (!message) return null;
	const match = RESET_DURATION_RE.exec(message);
	if (!match) return null;
	const [, d, h, m, s] = match;
	const parts: string[] = [];
	if (d && Number(d) > 0) parts.push(`${Number(d)}d`);
	if (h && Number(h) > 0) parts.push(`${Number(h)}h`);
	if (m && Number(m) > 0) parts.push(`${Number(m)}m`);
	if (parts.length === 0 && s && Number(s) > 0) parts.push(`${Number(s)}s`);
	return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * Classify any provider failure string into an explicit Operate-mode category.
 * Precedence:
 *   1. auth (permanent)
 *   2. billing (permanent; excludes bare word "billing")
 *   3. quota_exhausted (permanent; excludes Gemini transient RPM messages)
 *   4. context_length (permanent)
 *   5. incomplete_generation (permanent)
 *   6. rate_limit (retryable)
 *   7. network (retryable)
 *   8. generic
 */
export function classifyProviderError(message: string): ClassifiedProviderError {
	if (!message) return { kind: "generic", resetLabel: null };
	const resetLabel = parseProviderResetLabel(message);
	if (AUTH_ERROR_RE.test(message)) {
		return { kind: "auth", resetLabel: null };
	}
	if (BILLING_ERROR_RE.test(message)) {
		return { kind: "billing", resetLabel: null };
	}
	if (
		QUOTA_EXHAUSTED_RE.test(message) ||
		(resetLabel !== null && MULTI_HOUR_RESET_RE.test(resetLabel) && INLINE_RESET_CONTEXT_RE.test(message))
	) {
		return { kind: "quota_exhausted", resetLabel };
	}
	if (CONTEXT_LENGTH_RE.test(message)) {
		return { kind: "context_length", resetLabel: null };
	}
	if (INCOMPLETE_GENERATION_RE.test(message)) {
		return { kind: "incomplete_generation", resetLabel: null };
	}
	if (RATE_LIMIT_RE.test(message) || (resetLabel !== null && INLINE_RESET_CONTEXT_RE.test(message))) {
		return { kind: "rate_limit", resetLabel };
	}
	if (NETWORK_ERROR_RE.test(message)) {
		return { kind: "network", resetLabel: null };
	}
	return { kind: "generic", resetLabel: null };
}

/** Classify any thrown error object or string, honoring typed `IncompleteGenerationError`. */
export function classifyProviderFailure(error: unknown): ClassifiedProviderError {
	if (error instanceof IncompleteGenerationError) {
		return { kind: "incomplete_generation", resetLabel: null };
	}
	const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
	return classifyProviderError(raw);
}

/** True ONLY for transient errors safe to retry with exponential backoff. */
export function isRetryableProviderError(kind: ProviderErrorKind): boolean {
	return kind === "rate_limit" || kind === "network";
}

/** Collapse an error to a single sanitized line, stripping stack frames and leaked secret tokens. */
export function truncateErrorMessage(raw: string, maxChars = 200): string {
	if (!raw) return "";
	const withoutStack = raw.split(/\r?\n\s+at\s+/, 1)[0] ?? raw;
	const firstLine = withoutStack.split(/\r?\n/, 1)[0] ?? "";
	const cleaned = firstLine
		.replace(SECRET_TOKEN_RE, "[redacted]")
		.replace(/\s+/g, " ")
		.trim();
	if (!cleaned) return "";
	const cap = Math.max(1, maxChars);
	return cleaned.length > cap ? `${cleaned.slice(0, cap - 1)}…` : cleaned;
}

/**
 * Detect short, standalone provider quota/billing notices emitted as ordinary
 * assistant prose with `stopReason: "stop"` (e.g. ACP Markdown headings like
 * `### ⚠ Individual quota reached...` or proxy error strings). Strips leading
 * Markdown heading hashes and raw warning symbols so callers can convert the
 * turn into a clean transport error without polluting saved transcripts.
 */
export function detectInlineProviderErrorNotice(text: string): string | null {
	const trimmed = text.trim();
	if (!trimmed || trimmed.length > MAX_INLINE_NOTICE_CHARS) return null;
	const cleaned = trimmed
		.replace(LEADING_NOTICE_CHROME_RE, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!cleaned) return null;
	// Require a standalone transport error envelope opening and zero conversational questions
	// so real tutoring prose about HTTP 429 / rate limits / quotas is never censored.
	if (!INLINE_ENVELOPE_START_RE.test(cleaned)) return null;
	if (cleaned.replace(URL_STRIP_RE, "").includes("?")) return null;
	const hasResetSignal = RESET_DURATION_RE.test(cleaned) && INLINE_RESET_CONTEXT_RE.test(cleaned);
	if (!INLINE_PROVIDER_NOTICE_RE.test(cleaned) && !hasResetSignal) {
		return null;
	}
	return cleaned;
}

/**
 * Sanitize a loop-level provider error string for safe UI surfacing (single-line, bounded).
 * Suppresses raw details for `generic` AND `network` so internal socket/stack messages
 * (e.g. `ECONNRESET`, `TypeError`) never leak into user-facing banners.
 */
export function sanitizeClassifiedProviderError(error: unknown): string | null {
	if (error instanceof IncompleteGenerationError) {
		return truncateErrorMessage(error.message, 240);
	}
	const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
	if (!raw) return null;
	const firstLine = truncateErrorMessage(raw, 240);
	if (!firstLine) return null;
	const { kind } = classifyProviderError(firstLine);
	if (kind === "generic" || kind === "network") return null;
	return firstLine;
}
