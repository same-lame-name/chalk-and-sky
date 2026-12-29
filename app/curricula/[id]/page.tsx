import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CurriculumStudio } from "@/components/curricula/curriculum-studio";
import { serializeSessionSeed } from "@/components/session-seed";
import {
	COMPANION_OPEN_COOKIE,
	parseCompanionOpenCookie,
	parseSidebarWidthCookie,
	resolveSettings,
	sidebarWidthCookieName,
	slotsConfigured,
} from "@/src/core";
import {
	compactionInFlight,
	getChatForView,
	getCurriculumSnapshot,
	isTurnRunning,
	pendingAcpPermissions,
	readSettingsRecordCached,
	sessionCost,
	stores,
	turnFailure,
} from "@/src/server";

export const dynamic = "force-dynamic";

export default async function CurriculumStudioPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const [{ id }, cookieStore] = await Promise.all([params, cookies()]);
	const snapshot = getCurriculumSnapshot(id);
	if (!snapshot) notFound();

	const architectChat = getChatForView(snapshot.curriculum.architectChatId);
	if (!architectChat) notFound();

	const initialCompanionOpen = parseCompanionOpenCookie(cookieStore.get(COMPANION_OPEN_COOKIE)?.value);
	const initialCompanionWidthPx = parseSidebarWidthCookie(
		"right",
		cookieStore.get(sidebarWidthCookieName("right"))?.value,
	);

	const record = readSettingsRecordCached();
	const effectiveCurricula = resolveSettings(record ?? null).curricula;
	const architectSeedJson = serializeSessionSeed({
		chatId: architectChat.id,
		title: snapshot.curriculum.title,
		kind: architectChat.kind ?? "curriculum-architect",
		initialPluginDisabled: false,
		initialMessages: architectChat.messages,
		initialHasMore: false,
		initialOldestSeq: 0,
		initialTotalMessages: architectChat.messages.length,
		initialPrefixPhase: "probe",
		initialPlanFallback: null,
		initialTurns: architectChat.turns ?? [],
		initialPricing: sessionCost(architectChat),
		initialSideChats: architectChat.sideChats ?? [],
		initialJobs: stores.jobStore.listJobs(architectChat.id),
		initialPendingPermissions: pendingAcpPermissions(architectChat.id),
		initialError: turnFailure(architectChat.id),
		initialConfigured: slotsConfigured(record?.models),
		initialModels: record?.models,
		initialChatSettings: architectChat.settings,
		initialChatSettingsSeeded: true,
		initiallyInFlight: isTurnRunning(architectChat.id),
		initiallyCompacting: compactionInFlight(architectChat.id),
		initialCompanionOpen,
		initialCompanionWidthPx,
	});

	return (
		<CurriculumStudio
			key={snapshot.curriculum.id}
			initialSnapshot={snapshot}
			architectSeedJson={architectSeedJson}
			initialSpacedRevisits={effectiveCurricula.spacedRevisits}
			initialDefaultView={effectiveCurricula.defaultView}
			initialCurriculaColors={effectiveCurricula.colors}
			initialStepSheetWidthPx={initialCompanionWidthPx}
		/>
	);
}
