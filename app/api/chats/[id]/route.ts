import { compactionInFlight, deleteChatSession, getChatForView, getChatMessagePeek, getChatMeta, getChatTail, getCurriculumByArchitectChatId, isTurnRunning, sessionCoverage, sessionCost, stores, turnFailure, type ChatDeleteMode, pluginQuestionAvailabilityOf, reconcilePluginQuestionCompatibility, type QuestionTypeResolver, getPluginQuestionTypeResolver, getPluginHost, pluginProblemAvailabilityOf, type ProblemTypeResolver } from "@/src/server";
import { activeProblemOf, formatSearchSnippet, pendingPluginQuestionOf } from "@/src/core";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const url = new URL(req.url);
	if (url.searchParams.get("view") === "meta") {
		// Lightweight metadata lookup: zero message decoding (< 0.5 ms).
		const meta = getChatMeta(id);
		if (!meta) return Response.json({ error: "Not found" }, { status: 404 });
		const resolvedCurriculumId =
			meta.curriculumId ??
			(meta.kind === "curriculum-architect" ? getCurriculumByArchitectChatId(id)?.id ?? null : null);
		const wantPeek = url.searchParams.get("peek") === "1" || Boolean(url.searchParams.get("messageId"));
		if (!wantPeek) {
			return Response.json({
				id: meta.id,
				title: meta.title,
				kind: meta.kind,
				curriculumId: resolvedCurriculumId,
				curriculumUnitId: meta.curriculumUnitId ?? null,
			});
		}
		const messageId = url.searchParams.get("messageId") || undefined;
		const peek = getChatMessagePeek(id, messageId);
		const curriculumTitle = resolvedCurriculumId
			? (stores.curriculumStore.getCurriculum(resolvedCurriculumId)?.title ?? null)
			: null;
		return Response.json({
			id: meta.id,
			title: meta.title,
			kind: meta.kind,
			curriculumId: resolvedCurriculumId,
			curriculumTitle,
			curriculumUnitId: meta.curriculumUnitId ?? null,
			updatedAt: meta.updatedAt,
			messageCount: peek.messageCount,
			excerpt: peek.excerpt ? formatSearchSnippet(peek.excerpt) : null,
			excerptRole: peek.excerptRole,
			matchedMessage: peek.matchedMessage,
		});
	}
	if (url.searchParams.get("view") === "stats") {
		// Stats refreshes don't adopt history or need plugin availability.
		const chat = getChatForView(id);
		return chat
			? Response.json({ turns: chat.turns, pricing: sessionCost(chat) })
			: Response.json({ error: "Not found" }, { status: 404 });
	}
	await reconcilePluginQuestionCompatibility(stores.chatStore, id);
	let chat = getChatForView(id);
	if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	const needsQuestionResolver = Boolean(pendingPluginQuestionOf(chat.messages));
	const needsProblemResolver = Boolean(activeProblemOf(chat.messages)?.pluginProblem);
	let questionResolver: QuestionTypeResolver | undefined;
	let problemResolver: ProblemTypeResolver | undefined;
	if (needsQuestionResolver || needsProblemResolver) {
		[questionResolver, problemResolver] = await Promise.all([
			needsQuestionResolver ? getPluginQuestionTypeResolver().catch(() => undefined) : Promise.resolve(undefined),
			needsProblemResolver ? getPluginHost().then((host) => host.resolveProblemType).catch(() => undefined) : Promise.resolve(undefined),
		]);
		// No awaited plugin startup may separate this read from the response projection.
		chat = getChatForView(id);
		if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	}

	const tailLimitRaw = url.searchParams.get("tailLimit");
	const parsedTailLimit =
		tailLimitRaw !== null && /^\d+$/.test(tailLimitRaw)
			? Math.max(1, Math.min(Number(tailLimitRaw), 500))
			: null;
	// Compute SkySyncPill coverage strictly over the full transcript even when
	// transmitting only a bounded tail window over HTTP JSON.
	const coverage = sessionCoverage(id, chat);
	const pricing = sessionCost(chat);
	const pluginQuestionAvailability = pluginQuestionAvailabilityOf(chat, questionResolver);
	const pluginProblemAvailability = pluginProblemAvailabilityOf(chat, problemResolver);

	if (parsedTailLimit !== null) {
		const tail = getChatTail(id, {
			limit: parsedTailLimit,
			rehydrateBlobs: false,
			rehydrateHeavyDetails: true,
		});
		if (tail) {
			const { imageSnapshots: _imageSnapshots, ...tailRecord } = tail.record;
			return Response.json({
				...tailRecord,
				messages: tail.record.messages,
				oldestSeq: tail.oldestSeq,
				hasMore: tail.hasMore,
				totalMessages: tail.totalMessages,
				pluginQuestionAvailability,
				pluginProblemAvailability,
				pricing,
				turnInFlight: isTurnRunning(id),
				turnError: turnFailure(id),
				compacting: compactionInFlight(id),
				coverage,
			});
		}
	}

	const { imageSnapshots: _imageSnapshots, ...record } = chat;
	return Response.json({
		...record,
		messages: chat.messages,
		pluginQuestionAvailability,
		pluginProblemAvailability,
		pricing,
		turnInFlight: isTurnRunning(id),
		// Also reaches idle views that missed the failing turn's stream.
		turnError: turnFailure(id),
		compacting: compactionInFlight(id),
		coverage,
	});
}

/**
 * Rename (2026-09-17): the header's click-to-edit title commits here.
 * Validation is a single rule — a non-empty string after trim (the store's
 * "Untitled session" floor is never reached from this route). updatedAt is
 * deliberately NOT bumped: a rename must not reorder the sidebar (same
 * rule as the settings PUT).
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChatMeta(id)) return Response.json({ error: "Not found" }, { status: 404 });
	const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
	if (typeof body?.title !== "string" || body.title.trim() === "") {
		return Response.json({ error: "title must be a non-empty string" }, { status: 400 });
	}
	const title = body.title.trim();
	const record = stores.chatStore.renameChat(id, title);
	return Response.json({ title: record.title });
}

/**
 * DELETE /api/chats/[id]?mode=preserve-graph|delete-nodes — session deletion
 * (wave 6, owner rulings 2026-09-22/23). The mode is REQUIRED and explicit:
 * no default, because the two differ in destructiveness —
 *
 *   preserve-graph  the session record, its jobs, and its extraction
 *                   bookkeeping (coverage/checkpoint rows) die; the graph
 *                   keeps every contribution the session merged.
 *   delete-nodes    "this session never happened": every ledger trace of
 *                   the session goes too — provenance, link lines,
 *                   events, mappings — and orphaned nodes die entirely
 *                   (shared nodes survive automatically, their other
 *                   sessions' content intact).
 *
 * Gates are the server orchestration's (server/chats.ts deleteChatSession):
 * 409 while a turn or background job is running, 503 while the session's
 * extraction is winding down after its abort — both retryable. The
 * response carries what was removed plus the new graphRevision (the
 * version stamp the UI polls to refetch clusters/layout).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const mode = new URL(req.url).searchParams.get("mode");
	if (mode !== "preserve-graph" && mode !== "delete-nodes") {
		return Response.json(
			{
				error: 'mode is required and must be "preserve-graph" or "delete-nodes"',
				code: "bad_mode",
			},
			{ status: 400 },
		);
	}
	const ownedByCurriculum = getCurriculumByArchitectChatId(id);
	if (ownedByCurriculum) {
		return Response.json(
			{
				error: `This conversation belongs to the curriculum "${ownedByCurriculum.title}". Delete the curriculum instead.`,
				code: "curriculum_architect_owned",
				curriculumId: ownedByCurriculum.id,
			},
			{ status: 409 },
		);
	}
	const outcome = await deleteChatSession(id, mode as ChatDeleteMode);
	if (!outcome.ok) {
		return Response.json(
			{
				error: outcome.error,
				code: outcome.code,
				...("jobIds" in outcome ? { jobIds: outcome.jobIds } : {}),
		},
			{ status: outcome.status },
		);
	}
	return Response.json({
		ok: true,
		mode: outcome.mode,
		stats: outcome.stats,
		jobsRemoved: outcome.jobsRemoved,
		graphRevision: outcome.graphRevision,
	});
}

