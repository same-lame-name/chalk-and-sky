import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createAssistantMessageEventStream, type Api, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import { ChatRoomProvider } from "../components/room/chat-room-context.tsx";
import { TurnErrorBanner } from "../components/room/turn-error-banner.tsx";
import { withInlineProviderErrorGuard } from "../src/agent/models.ts";
import {
	classifyProviderError,
	detectInlineProviderErrorNotice,
	isRetryableProviderError,
	sanitizeClassifiedProviderError,
	truncateErrorMessage,
} from "../src/core/provider-errors.ts";
import { resolveSessionMode } from "../src/core/session-modes.ts";

function renderWithRoom(
	node: React.ReactNode,
	overrides?: {
		globalStrongModel?: { readonly provider: string; readonly id: string; readonly thinkingLevel?: string } | null;
	},
) {
	return renderToStaticMarkup(
		<ChatRoomProvider
			state={{
				chatId: "c1",
				kind: "teach",
				sessionModeSpec: resolveSessionMode("teach"),
				sessionPhase: "teach",
				modeReadOnly: false,
				busy: false,
				compacting: false,
				hasPlan: false,
				planTree: null,
				hasActiveCheck: false,
				practiceEnded: false,
				globalStrongModel: overrides?.globalStrongModel ?? null,
			}}
			actions={{
				openPlan: () => {},
				openSetup: () => {},
				openSettingsRooms: () => {},
				openSettingsProviders: () => {},
				openRoomModelPicker: () => {},
				useGlobalModel: async () => true,
				syncFromServer: async () => {},
				sendText: () => {},
			}}
			meta={{
				scrollContextRef: { current: null },
				sessionFindScopeRef: { current: null },
				composerInputRef: { current: null },
				transcriptColumnRef: { current: null },
			}}
		>
			{node}
		</ChatRoomProvider>,
	);
}

const dummyModel: Model<Api> = {
	id: "gpt-5",
	name: "GPT-5",
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://api.openai.com/v1",
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	reasoning: false,
	contextWindow: 128_000,
	maxTokens: 8_192,
};

function doneMessage(text: string): AssistantMessage {
	return {
		role: "assistant",
		api: dummyModel.api,
		provider: dummyModel.provider,
		model: dummyModel.id,
		content: [{ type: "text", text }],
		stopReason: "stop",
		timestamp: Date.now(),
		usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	};
}

describe("Centralized provider error classification (all providers)", () => {
	it("classifies quota_exhausted, rate_limit, billing, auth, context_length, incomplete_generation, network, and generic failures uniformly across providers", () => {
		assert.deepEqual(
			classifyProviderError("Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s."),
			{ kind: "quota_exhausted", resetLabel: "23h 49m" },
		);
		assert.deepEqual(classifyProviderError("insufficient_quota: You have no credits remaining"), {
			kind: "quota_exhausted",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("HTTP 429 Too Many Requests: rate_limit_exceeded"), {
			kind: "rate_limit",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("RESOURCE_EXHAUSTED: quota exceeded. Resets in 45s."), {
			kind: "rate_limit",
			resetLabel: "45s",
		});
		// Gemini transient RPM 429 must stay retryable rate_limit, NEVER permanent quota_exhausted!
		assert.deepEqual(
			classifyProviderError("429 RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan. Please retry in 41.6s."),
			{ kind: "rate_limit", resetLabel: null },
		);
		// Bare word "billing" on a 503 must classify as transient network, NEVER permanent billing!
		assert.deepEqual(classifyProviderError("503 Service Unavailable: billing service temporarily down"), {
			kind: "network",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("Your credit balance is too low to access the Anthropic API."), {
			kind: "billing",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("HTTP 402 Payment Required — insufficient credits"), {
			kind: "billing",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("401 Unauthorized: invalid_api_key"), { kind: "auth", resetLabel: null });
		assert.deepEqual(classifyProviderError("Your ChatGPT session expired. Reconnect in Providers."), {
			kind: "auth",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("context_length_exceeded: maximum context length is 128000 tokens"), {
			kind: "context_length",
			resetLabel: null,
		});
		assert.deepEqual(classifyProviderError("ECONNRESET while reading stream"), { kind: "network", resetLabel: null });
		assert.deepEqual(classifyProviderError("TypeError: cannot read properties of undefined"), {
			kind: "generic",
			resetLabel: null,
		});

		assert.equal(isRetryableProviderError("rate_limit"), true);
		assert.equal(isRetryableProviderError("network"), true);
		assert.equal(isRetryableProviderError("quota_exhausted"), false);
		assert.equal(isRetryableProviderError("billing"), false);
		assert.equal(isRetryableProviderError("auth"), false);
		assert.equal(isRetryableProviderError("context_length"), false);
		assert.equal(isRetryableProviderError("incomplete_generation"), false);
	});

	it("sanitizes classified loop-level errors without exposing stack traces, secrets, network, or generic internals", () => {
		assert.equal(
			sanitizeClassifiedProviderError(new Error("HTTP 429 rate limit exceeded\n    at fetch (/app/x.ts:1)")),
			"HTTP 429 rate limit exceeded",
		);
		assert.equal(sanitizeClassifiedProviderError(new Error("ECONNRESET while reading stream")), null);
		assert.equal(sanitizeClassifiedProviderError(new Error("TypeError: cannot read properties of undefined")), null);
		assert.equal(
			truncateErrorMessage("Auth failed with key sk-proj-secret1234567890\n    at run (/app/x.ts:9)", 80),
			"Auth failed with key [redacted]",
		);
	});

	it("detects inline provider error notices across gateways while ignoring ordinary educational prose", () => {
		assert.equal(
			detectInlineProviderErrorNotice("### ⚠ Individual quota reached. Resets in 23h49m27s."),
			"Individual quota reached. Resets in 23h49m27s.",
		);
		assert.equal(
			detectInlineProviderErrorNotice("⚠ Rate limit exceeded for free tier. Upgrade your subscription to increase your limits."),
			"Rate limit exceeded for free tier. Upgrade your subscription to increase your limits.",
		);
		assert.equal(
			detectInlineProviderErrorNotice("A quota is an upper bound on how much of a resource a process may consume during a time window."),
			null,
		);
	});

	it("withInlineProviderErrorGuard intercepts inline quota prose on any provider and passes normal turns verbatim", async () => {
		const rawQuota = createAssistantMessageEventStream();
		const quotaMsg = doneMessage("### ⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s.");
		rawQuota.push({ type: "done", reason: "stop", message: quotaMsg });
		rawQuota.end();

		const intercepted = await withInlineProviderErrorGuard(rawQuota, dummyModel).result();
		assert.equal(intercepted.stopReason, "error");
		assert.deepEqual(intercepted.content, []);
		assert.equal(
			intercepted.errorMessage,
			"Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s.",
		);

		const rawNormal = createAssistantMessageEventStream();
		const normalMsg = doneMessage("Let's prove the invariant using modular arithmetic.");
		rawNormal.push({ type: "done", reason: "stop", message: normalMsg });
		rawNormal.end();

		const passed = await withInlineProviderErrorGuard(rawNormal, dummyModel).result();
		assert.equal(passed, normalMsg, "normal turns preserve exact message & usage object identity");
	});
});

describe("TurnErrorBanner — explicit Operate variants across all providers", () => {
	it("renders quota exhaustion with Lucide ClockIcon, tabular countdown, and Switch model recovery", () => {
		const html = renderWithRoom(
			<TurnErrorBanner
				message="Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s."
				retryable={true}
				onRetry={() => {}}
				detailsOpen={false}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(html, /data-error-variant="quota_exhausted"/);
		assert.match(html, /role="alert"/);
		assert.match(html, /Usage limit reached/);
		assert.match(html, /Resets in 23h 49m/);
		assert.match(html, /tabular-nums/);
		assert.match(html, /lucide-clock/);
		assert.match(html, /data-testid="turn-error-switch-model"/);
		assert.match(html, /Switch model/);
		assert.match(html, /data-testid="retry-failed-turn"/);
		assert.ok(!html.includes("⚠"), "never render raw Unicode warning glyphs");
	});

	it("renders billing exhaustion and auth failures with dedicated Operate variants and Switch model recovery", () => {
		const billingHtml = renderWithRoom(
			<TurnErrorBanner
				message="Your credit balance is too low to access the Anthropic API."
				retryable={false}
				onRetry={() => {}}
				detailsOpen={false}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(billingHtml, /data-error-variant="billing"/);
		assert.match(billingHtml, /Provider credits exhausted/);
		assert.match(billingHtml, /lucide-credit-card/);
		assert.match(billingHtml, /data-testid="turn-error-switch-model"/);

		const authHtml = renderWithRoom(
			<TurnErrorBanner
				message="401 Unauthorized: invalid_api_key"
				retryable={true}
				onRetry={() => {}}
				detailsOpen={false}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(authHtml, /data-error-variant="auth"/);
		assert.match(authHtml, /Provider sign-in required/);
		assert.match(authHtml, /lucide-key-round/);
		assert.match(authHtml, /data-testid="turn-error-switch-model"/);
		assert.match(authHtml, /data-testid="turn-error-reconnect-provider"/);
		assert.match(authHtml, /Reconnect provider/);
	});

	it("offers a 1-click Use <GlobalModel> action on quota/billing banners when this room differs from the healthy global strong slot", () => {
		const html = renderWithRoom(
			<TurnErrorBanner
				message="HTTP 429 Too Many Requests: rate_limit_exceeded"
				retryable={true}
				onRetry={() => {}}
				detailsOpen={false}
				onToggleDetails={() => {}}
			/>,
			{ globalStrongModel: { provider: "deepseek", id: "deepseek-chat" } },
		);
		assert.match(html, /data-testid="turn-error-use-global-model"/);
		assert.match(html, /Use deepseek-chat/);
		assert.match(html, /data-testid="turn-error-switch-model"/);
	});

	it("transitions a retryable quota/billing/auth banner to a calm model-switched recovery bar after switching models", () => {
		const html = renderWithRoom(
			<TurnErrorBanner
				message="HTTP 429 Too Many Requests: rate_limit_exceeded"
				retryable={true}
				switchedModelId="deepseek-chat"
				onRetry={() => {}}
				onDismiss={() => {}}
				detailsOpen={false}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(html, /data-error-variant="model-switched"/);
		assert.match(html, /Switched this room to deepseek-chat/);
		assert.match(html, /data-testid="retry-failed-turn"/);
		assert.match(html, /data-testid="turn-error-dismiss"/);
	});

	it("preserves the calm teacher voice for network and generic transient turn errors", () => {
		const netHtml = renderWithRoom(
			<TurnErrorBanner
				message="upstream 502 bad gateway"
				retryable={true}
				onRetry={() => {}}
				detailsOpen={true}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(netHtml, /data-error-variant="network"/);
		assert.match(netHtml, /I lost my train of thought for a moment\./);
		assert.match(netHtml, /data-testid="turn-error-details"/);
		assert.match(netHtml, /upstream 502 bad gateway/);
		assert.ok(!netHtml.includes("turn-error-switch-model"));

		const genericHtml = renderWithRoom(
			<TurnErrorBanner
				message="unexpected runtime hiccup"
				retryable={true}
				onRetry={() => {}}
				detailsOpen={true}
				onToggleDetails={() => {}}
			/>,
		);
		assert.match(genericHtml, /data-error-variant="generic"/);
		assert.match(genericHtml, /I lost my train of thought for a moment\./);
		assert.ok(!genericHtml.includes("turn-error-switch-model"));
	});
});
