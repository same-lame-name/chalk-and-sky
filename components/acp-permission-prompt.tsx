"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRightIcon, EyeIcon } from "lucide-react";
import { CautionUnderline } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import type {
	AntigravityPermissionDecisionAction,
	AntigravityPermissionPrompt,
} from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * THE "MAY I…" CARD (revamp 2026-11-20, EXPERIENCE-PLAN "Permission prompts").
 * Uses ACP's explicit `kind` and `safeRead` when present, falling back to
 * tool-name classification for older prompts.
 */
type Risk = "read" | "run" | "change" | "other";
export function riskOf(toolName: string, kind?: string, safeRead?: boolean): Risk {
	if (safeRead) return "read";
	const k = kind?.toLowerCase() ?? "";
	if (k === "read" || k === "search" || k === "fetch") return "read";
	if (k === "execute") return "run";
	if (k === "edit" || k === "delete" || k === "move") return "change";
	const n = toolName.toLowerCase();
	if (/(bash|shell|exec|run|command|terminal|spawn)/.test(n)) return "run";
	if (/(write|edit|patch|delete|remove|create|move|rename|apply)/.test(n)) return "change";
	if (/(read|view|list|ls|grep|glob|find|search|fetch|get|open)/.test(n)) return "read";
	return "other";
}
const ASK: Record<Risk, string> = {
	read: VOICE.permission.askRead,
	run: VOICE.permission.askRun,
	change: VOICE.permission.askChange,
	other: VOICE.permission.askOther,
};
const CAUTION: Partial<Record<Risk, string>> = {
	run: VOICE.permission.riskRun,
	change: VOICE.permission.riskChange,
	other: VOICE.permission.riskOther,
};

export function AcpPermissionPromptCard({
	chatId,
	initialPrompts,
	onPendingChange,
}: {
	chatId?: string;
	/** SSR-seeded pending prompts: skips eager mount fetch when supplied. */
	initialPrompts?: AntigravityPermissionPrompt[];
	onPendingChange?: (pending: boolean) => void;
}) {
	const [prompts, setPrompts] = useState<AntigravityPermissionPrompt[]>(() => initialPrompts ?? []);
	const [submittingId, setSubmittingId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const seededRef = useRef(initialPrompts !== undefined);

	useEffect(() => {
		onPendingChange?.(prompts.length > 0);
	}, [prompts.length, onPendingChange]);

	useEffect(() => () => {
		onPendingChange?.(false);
	}, [onPendingChange]);

	const refresh = useCallback(async () => {
		if (!chatId) {
			setPrompts([]);
			return;
		}
		try {
			const res = await fetch(`/api/antigravity/permissions?chatId=${encodeURIComponent(chatId)}`, {
				cache: "no-store",
			});
			if (!res.ok) return;
			const data = (await res.json()) as { pending?: AntigravityPermissionPrompt[] };
			if (Array.isArray(data.pending)) {
				setPrompts(data.pending);
			}
		} catch {
			// Best-effort refresh; server resync or next event heals.
		}
	}, [chatId]);

	useEffect(() => {
		if (seededRef.current) {
			seededRef.current = false;
			return;
		}
		void refresh();
	}, [refresh]);

	useServerEvent("acp-permission-changed", (payload) => {
		if (chatId && payload.chatId === chatId) {
			void refresh();
		}
	});

	useServerResync(() => {
		void refresh();
	});

	const decide = async (id: string, decision: AntigravityPermissionDecisionAction) => {
		setSubmittingId(id);
		setError(null);
		try {
			const res = await fetch("/api/antigravity/permissions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id, decision }),
			});
			if (!res.ok) {
				const errBody = (await res.json().catch(() => ({}))) as { error?: string };
				throw new Error(errBody.error || "Failed to send decision");
			}
			setPrompts((prev) => prev.filter((item) => item.id !== id));
		} catch (e: unknown) {
			setError(e instanceof Error ? e.message : "Could not submit decision");
		} finally {
			setSubmittingId((cur) => (cur === id ? null : cur));
		}
	};

	const active = prompts[0];
	if (!chatId || !active) return null;
	return (
		<PermissionCardView
			prompt={active}
			waiting={prompts.length - 1}
			busy={submittingId === active.id}
			error={error}
			onDecide={(decision) => void decide(active.id, decision)}
		/>
	);
}

/** The presentational "May I…" card: no fetching, so the dev showcase and
 *  tests render it from props. The container above owns the data. */
export function PermissionCardView({
	prompt: active,
	waiting = 0,
	busy = false,
	error = null,
	autoFocus = true,
	onDecide,
}: {
	prompt: AntigravityPermissionPrompt;
	waiting?: number;
	busy?: boolean;
	error?: string | null;
	autoFocus?: boolean;
	onDecide: (decision: AntigravityPermissionDecisionAction) => void;
}) {
	const [exact, setExact] = useState(false);
	const noRef = useRef<HTMLButtonElement>(null);
	const allowRef = useRef<HTMLButtonElement>(null);
	const risk = riskOf(active.toolName, active.kind, active.safeRead);
	// Focus starts on "No" for anything that writes or executes.
	useEffect(() => {
		setExact(false);
		if (!autoFocus) return;
		(risk === "read" ? allowRef : noRef).current?.focus();
	}, [active.id, risk, autoFocus]);

	const caution = CAUTION[risk];
	const detail = active.argsPreview;

	return (
		<div
			data-testid="acp-permission-prompt"
			role="alertdialog"
			aria-label={ASK[risk]}
			onKeyDown={(e) => {
				if (e.key === "Escape" && !busy) {
					e.stopPropagation();
					onDecide("deny");
				}
			}}
			className="lh-card-lift mx-auto mb-2 flex w-full max-w-[540px] flex-col gap-3.5 rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] px-[26px] pb-[22px] pt-[26px] text-[var(--chalk)] shadow-[0_2px_4px_rgba(0,0,0,0.25),0_30px_60px_-28px_rgba(0,0,0,0.85)]"
		>
			<h2 className="font-prose text-[22px] font-semibold leading-[1.3] text-[var(--chalk)]">
				{ASK[risk]}
				{waiting > 0 && <span className="ml-2 font-ui text-sm font-normal text-[var(--dust)]">{VOICE.permission.moreWaiting(waiting)}</span>}
			</h2>
			{active.title && (
				<p data-testid="acp-permission-reason" className="-mt-1 font-prose text-lg leading-[1.55] text-[var(--chalk-soft)]">
					{active.title}
				</p>
			)}
			{detail && (
				<pre
					data-testid="acp-permission-detail"
					className="max-h-36 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[10px] border border-[var(--line)] bg-[var(--board-deep)] px-3.5 py-3 font-mono text-sm leading-[1.6] text-[var(--chalk)]"
				>
					{detail}
				</pre>
			)}
			{caution ? (
				<p className="text-sm text-[var(--chalk-soft)]" data-testid="acp-permission-caution">
					<CautionUnderline>{caution}</CautionUnderline>
				</p>
			) : (
				<p className="flex items-center gap-2 text-sm text-[var(--dust)]" data-testid="acp-permission-readonly">
					<EyeIcon aria-hidden className="size-4 shrink-0 text-[var(--dust)]" />
					<span>{VOICE.permission.readOnly}</span>
				</p>
			)}
			<button
				type="button"
				aria-expanded={exact}
				data-testid="acp-permission-what-exactly"
				onClick={() => setExact((v) => !v)}
				className="flex w-fit items-center gap-2 text-sm text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
			>
				<ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 transition-transform duration-200", exact && "rotate-90")} />
				<span>{VOICE.permission.whatExactly}</span>
			</button>
			{exact && (
				<div className="space-y-2 text-sm text-[var(--chalk-soft)]" data-testid="acp-permission-exact">
					<p>
						Asking to use <code className="font-mono text-[var(--chalk)]">{active.toolName}</code>
						{active.kind && <span className="ml-1.5 text-xs text-[var(--dust)]">({active.kind})</span>}.
					</p>
					{active.args && Object.keys(active.args).length > 0 && (
						<pre
							data-testid="acp-permission-full-args"
							className="max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border border-[var(--line)] bg-[var(--board-deep)] px-3 py-2 font-mono text-xs leading-relaxed text-[var(--chalk)]"
						>
							{JSON.stringify(active.args, null, 2)}
						</pre>
					)}
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--line)] pt-3.5">
				<Button
					ref={noRef}
					type="button"
					variant="quiet"
					size="board"
					disabled={busy}
					data-testid="acp-permission-deny"
					onClick={() => onDecide("deny")}
				>
					{VOICE.permission.no}
				</Button>
				<span className="flex-1" />
				<Button
					type="button"
					variant="quiet"
					size="board"
					disabled={busy}
					data-testid="acp-permission-allow-session"
					onClick={() => onDecide("allow_session")}
				>
					{VOICE.permission.allowLesson}
				</Button>
				<Button
					ref={allowRef}
					type="button"
					disabled={busy}
					data-testid="acp-permission-allow-once"
					variant="ink"
					size="board"
					onClick={() => onDecide("allow_once")}
				>
					{VOICE.permission.allowOnce}
				</Button>
			</div>
			<p className="text-sm text-[var(--dust-faint)]" data-testid="acp-permission-hint">
				{risk === "read" ? VOICE.permission.hintRead : VOICE.permission.hintRisky}
			</p>
			{error && (
				<p role="alert" className="text-sm text-[var(--miss)]">
					{error}
				</p>
			)}
		</div>
	);
}
