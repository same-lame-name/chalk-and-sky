import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ChatFromSeed } from "@/components/chat";
import {
	extractPrefixSittingSummary,
	serializeSessionSeed,
	type SittingSummaryRow,
} from "@/components/session-seed";
import {
	activeProblemOf,
	COMPANION_OPEN_COOKIE,
	computePlanPrefixSeed,
	parseCompanionOpenCookie,
	parseSidebarWidthCookie,
	pendingPluginQuestionOf,
	phaseAt3Lh,
	sidebarWidthCookieName,
	slotsConfigured,
	type LhMessage,
	type Phase3,
} from "@/src/core";
import {
	compactionInFlight,
	getChatCurriculumBreadcrumb,
	getChatForView,
	getCurriculumByArchitectChatId,
	getPluginHost,
	getPluginQuestionTypeResolver,
	getUnitRoomSnapshot,
	isTurnRunning,
	pendingAcpPermissions,
	pluginProblemAvailabilityOf,
	pluginQuestionAvailabilityOf,
	readSettingsRecordCached,
	resolveSessionModeGate,
	sessionCost,
	stores,
	turnFailure,
} from "@/src/server";
import type { PlanFallbackSeed } from "@/components/plan-block";

export const dynamic = "force-dynamic";

/** Tail-first SSR window size: keeps heavy 50–100+ turn lessons fast to SSR and
 *  paint while older messages load smoothly on scroll/click or FTS5 search. */
const SSR_TAIL_LIMIT = 20;

/** Choose a clean turn boundary at or slightly before `messages.length - targetLimit`
 *  so we never split an assistant `toolCall` from its following `toolResult`. */
function chooseTailStartIndex(messages: readonly LhMessage[], targetLimit: number): number {
	if (messages.length <= targetLimit) return 0;
	let start = messages.length - targetLimit;
	const floor = Math.max(0, start - 10);
	// Prefer starting at a user message boundary.
	for (let i = start; i >= floor; i--) {
		const role = (messages[i] as { role?: string }).role;
		if (role === "user") return i;
	}
	// Fallback: never start on a dangling toolResult.
	while (start > 0 && (messages[start] as { role?: string }).role === "toolResult") {
		start--;
	}
	return start;
}

export default async function ChatPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ prompt?: string; sideThread?: string }>;
}) {
	const [{ id }, { prompt, sideThread }, cookieStore] = await Promise.all([params, searchParams, cookies()]);
	const ownedCurriculum = getCurriculumByArchitectChatId(id);
	if (ownedCurriculum) {
		const qs = new URLSearchParams({ tab: "discuss" });
		if (typeof sideThread === "string" && sideThread.trim()) {
			qs.set("sideThread", sideThread.trim());
		}
		if (typeof prompt === "string" && prompt.trim()) {
			qs.set("prompt", prompt.trim());
		}
		redirect(`/curricula/${encodeURIComponent(ownedCurriculum.id)}?${qs.toString()}`);
	}
	const initialSideThreadId =
		typeof sideThread === "string" && sideThread.trim() ? sideThread.trim() : undefined;
	const chat = getChatForView(id);
	if (!chat) notFound();
	const curriculumBreadcrumb = getChatCurriculumBreadcrumb(chat.id);
	const initialUnitRoomSnapshot = curriculumBreadcrumb
		? getUnitRoomSnapshot(curriculumBreadcrumb.curriculumId, curriculumBreadcrumb.unitId, chat.id)
		: null;

	const initialCompanionOpen = parseCompanionOpenCookie(cookieStore.get(COMPANION_OPEN_COOKIE)?.value);
	const initialCompanionWidthPx = parseSidebarWidthCookie(
		"right",
		cookieStore.get(sidebarWidthCookieName("right"))?.value,
	);

	const record = readSettingsRecordCached();
	const needsQuestionAvailability = Boolean(pendingPluginQuestionOf(chat.messages));
	const needsProblemAvailability = Boolean(activeProblemOf(chat.messages)?.pluginProblem);
	const [modeGate, questionResolver, problemResolver] = await Promise.all([
		resolveSessionModeGate(chat.kind, "continue"),
		needsQuestionAvailability ? getPluginQuestionTypeResolver().catch(() => undefined) : Promise.resolve(undefined),
		needsProblemAvailability
			? getPluginHost().then((host) => host.resolveProblemType).catch(() => undefined)
			: Promise.resolve(undefined),
	]);
	const initialPluginDisabled = !modeGate.allowed;
	const initialPluginQuestionAvailability = needsQuestionAvailability
		? pluginQuestionAvailabilityOf(chat, questionResolver)
		: undefined;
	const initialPluginProblemAvailability = needsProblemAvailability
		? pluginProblemAvailabilityOf(chat, problemResolver)
		: undefined;

	// Tail-first SSR slicing for long sessions (preserves exact phase, plan & sitting summary state).
	const totalMessages = chat.messages.length;
	const startIdx = chooseTailStartIndex(chat.messages, SSR_TAIL_LIMIT);
	let initialMessages = chat.messages;
	let initialHasMore = false;
	let initialOldestSeq = 0;
	let initialPrefixPhase: Phase3 = "probe";
	let initialPlanFallback: PlanFallbackSeed | null = null;
	let initialSittingSummary: SittingSummaryRow[] | undefined;

	if (startIdx > 0) {
		initialMessages = chat.messages.slice(startIdx);
		initialHasMore = true;
		initialOldestSeq = startIdx;
		initialPrefixPhase = phaseAt3Lh(chat.messages, Math.max(0, initialOldestSeq - 1));
		if (chat.tree && Array.isArray(chat.tree.nodes) && chat.tree.nodes.length > 0) {
			const prefixSeed = computePlanPrefixSeed(chat.tree, chat.messages, initialOldestSeq);
			initialPlanFallback = {
				tree: chat.tree,
				visited: [...prefixSeed.visited],
				established: [...prefixSeed.established],
				current: prefixSeed.current,
				prefixNodeStates: prefixSeed.prefixNodeStates,
				prefixOpenChecksByCallId: prefixSeed.prefixOpenChecksByCallId,
				prefixMaxTopoIndex: prefixSeed.prefixMaxTopoIndex,
				initialComplete: prefixSeed.initialComplete,
				...(prefixSeed.prefixPendingQuestionIds
					? { prefixPendingQuestionIds: prefixSeed.prefixPendingQuestionIds }
					: {}),
				...(prefixSeed.prefixPendingEvidenceByCallId
					? { prefixPendingEvidenceByCallId: prefixSeed.prefixPendingEvidenceByCallId }
					: {}),
				...(prefixSeed.prefixSubstantiveExplainIds
					? { prefixSubstantiveExplainIds: prefixSeed.prefixSubstantiveExplainIds }
					: {}),
				...(prefixSeed.prefixLatestCheckCallIdByNode
					? { prefixLatestCheckCallIdByNode: prefixSeed.prefixLatestCheckCallIdByNode }
					: {}),
			};
		}
		if (chat.kind === "practice") {
			const prefixRows = extractPrefixSittingSummary(chat.messages, initialOldestSeq);
			if (prefixRows.length > 0) initialSittingSummary = prefixRows;
		}
	}

	const initialTurns = chat.turns ?? [];
	const initialPricing = sessionCost(chat);
	const initialSideChats = chat.sideChats ?? [];
	const initialJobs = stores.jobStore.listJobs(chat.id);
	const initialPendingPermissions = pendingAcpPermissions(chat.id);

	const seedJson = serializeSessionSeed({
		chatId: chat.id,
		title: chat.title,
		kind: chat.kind ?? "teach",
		initialPluginDisabled,
		initialPluginQuestionAvailability,
		initialPluginProblemAvailability,
		initialMessages,
		initialHasMore,
		initialOldestSeq,
		initialTotalMessages: totalMessages,
		initialPrefixPhase,
		initialPlanFallback,
		...(initialSittingSummary ? { initialSittingSummary } : {}),
		initialTurns,
		initialPricing,
		initialSideChats,
		initialJobs,
		initialPendingPermissions,
		initialError: turnFailure(chat.id),
		initialConfigured: slotsConfigured(record?.models),
		initialModels: record?.models,
		initialChatSettings: chat.settings,
		initialChatSettingsSeeded: true,
		initialPrompt: prompt,
		initialSideThreadId,
		initiallyInFlight: isTurnRunning(chat.id),
		initiallyCompacting: compactionInFlight(chat.id),
		initialCompanionOpen,
		initialCompanionWidthPx,
		curriculumBreadcrumb,
		initialUnitRoomSnapshot,
	});

	return <ChatFromSeed key={chat.id} seedJson={seedJson} />;
}
