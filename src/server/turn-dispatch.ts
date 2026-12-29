/**
 * Turn preflight, model/engine resolution, submission-image preparation, and
 * session-mode agent construction extracted from `src/server/chat-handler.ts`.
 */
import {
	createCurriculumArchitectAgent,
	createLessonAgent,
	createPluginModeAgent,
	createPracticeAgent,
	type AgentBuildOptions,
	type TeachingAgent,
} from "../agent/teacher-agent.ts";
import { resolveBackgroundRoleCacheRetention } from "../core/cache-metrics.ts";
import { computeUnitDisplayCoords } from "../core/curriculum-layout.ts";
import { initialSkipVerifiedRevisit } from "../core/curriculum-revisit.ts";
import { browserOnlyMode } from "./desktop-access.ts";
import {
	agentPromptKind,
	buildPromptCompositionContext,
	compactionKindFor,
	estimatePreConstructPrefixTokens,
	foregroundStrongRetention,
	isRichCodeBlocksEnabledSync,
	measureAgentPrefixTokens,
} from "./prompt-context.ts";
export {
	agentPromptKind,
	buildPromptCompositionContext,
	compactionKindFor,
	estimatePreConstructPrefixTokens,
	foregroundStrongRetention,
	isRichCodeBlocksEnabledSync,
	measureAgentPrefixTokens,
};
import {
	createSkipChallengePassedTool,
	type CurriculumInspectContext,
	type CurriculumSourceMetaInspectSummary,
} from "../agent/tools/curriculum.ts";
import type { CurriculumMaterialContext, CurriculumMaterialRecord } from "../agent/tools/curriculum-material.ts";
import type { SessionEvidenceContext } from "../agent/tools/session-evidence.ts";
import { extractPlainText, extractSideMessagePlainText } from "../store/sqlite/chat-codec.ts";
import { emit } from "../core/events.ts";
import { proposeDraftStructure, stageCurriculumPatch } from "./curricula.ts";
import { readUnitSessionInspectSummaries } from "./curriculum-delta.ts";
import { buildLiveStepProgressEcho, reconcileCurriculumCompletion } from "./curriculum-sync.ts";
import type { PracticeGate, PracticeGateConclusion } from "../agent/tools/practice.ts";
import type { ChatRecord } from "../core/contracts/chat.ts";
import { isBuiltinSessionMode } from "../core/session-modes.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import {
	connectionBackgroundAllowed as subscriptionBackgroundAllowed,
	isSubscriptionProvider,
} from "../agent/subscription-connections.ts";
import { nativeSubscriptionError } from "../agent/subscription-stream.ts";
import { chatGPTStreamError } from "../agent/chatgpt-stream.ts";
import type { SubscriptionDispatchLifecycle } from "../agent/subscription-request-cycle.ts";
import type { ModelRole } from "../../config.ts";
import { deliverJobResult } from "./jobs.ts";
import { effectiveSettings, stores } from "./stores.ts";
import {
	ensureCorpusSourceIndexed,
	listChatSources,
	readCorpusChunks,
	readCorpusSourcePdfBytes,
} from "../store/corpus-chunks.ts";
import {
	countExtractedProblems,
	countTranscribedVisionPages,
	ensureCorpusStructureBuilt,
	getCorpusSection,
	getCorpusSourceDossier,
	getVisionPageMap,
	listCorpusSectionsPaginated,
	listExtractedProblems,
} from "../store/corpus-compilation.ts";
import { getSkyEvidenceSummaries } from "../store/sky-evidence.ts";
import {
	collectCleanConcludeCalls,
	isCleanPracticeSolve,
	type FoldedProblemStats,
} from "../core/curriculum-mastery.ts";
import { isSessionBeforeReset } from "../core/curriculum-watermarks.ts";
import { getCurriculumProblem, recordCurriculumProblemAttempt, syncUnitProblemPracticeStats } from "../store/curriculum-problems.ts";
import { countLinkedSkyStarsForNotesSource } from "./curricula-context.ts";
import { refreshLocalCorpusSource } from "./corpus-refresh.ts";
import { enqueueLazyVisionTranscription } from "./corpus-vision.ts";
import { embeddingService } from "./embeddings.ts";
import { enquiryService } from "./enquiry.ts";
import { searchAvailable } from "./search.ts";
import {
	prepareProblemSubmissionImageChannels,
	prepareSubmissionImageChannels,
	prepareSubmissionImages,
} from "./submission-images.ts";
import { providerKeyPresent } from "./keys.ts";
import { CLAUDE_CODE_PROVIDER } from "../core/contracts/claude-code.ts";
import { ANTIGRAVITY_PROVIDER } from "../core/contracts/antigravity.ts";
import { ensureAntigravityCatalogLoaded } from "./antigravity.ts";
import { refreshLiveProviderModels } from "./live-models.ts";
import { graphToolsEnabled, resolveRoleSpec } from "../core/settings-resolution.ts";
import { ROLE_SLOT, type ModelSlotName } from "../core/settings.ts";
import type { DemoInput, PdfInput, ResearchInput, VisualInput } from "../agent/tools/jobs.ts";
import type { TurnInput } from "../core/input-events.ts";

/** Fresh check only at new background-run admission; never cancel a run
 *  already in progress when the opt-in is switched off. */
export function connectionBackgroundAllowed(provider: string): boolean {
	return (
		subscriptionBackgroundAllowed(provider) &&
		(provider !== CLAUDE_CODE_PROVIDER || providerKeyPresent(provider)) &&
		(provider !== ANTIGRAVITY_PROVIDER || providerKeyPresent(provider))
	);
}

export function resolveStageProvider(role: ModelRole): string | undefined {
	return resolveRoleSpec(role, stores.settingsStore.readSettings())?.provider;
}

export function retentionForSlot(slot: ModelSlotName) {
	return () => stores.settingsStore.readSettings()?.models?.[slot]?.cacheRetention;
}

const ONE_SHOT_CACHE_NONE = () => "none" as const;
const CAPPED_SUBAGENT_ROLES: ReadonlySet<ModelRole> = new Set(["visualMaker", "demoBuilder"]);
const HIGH_INHERITED_THINKING_LEVELS: ReadonlySet<string> = new Set(["high", "xhigh", "max"]);

export function resolveEngine(role: ModelRole): PiEngine | undefined {
	const record = stores.settingsStore.readSettings();
	const rawSpec = resolveRoleSpec(role, record);
	if (!rawSpec) return undefined;
	const explicitOverrideLevel = CAPPED_SUBAGENT_ROLES.has(role)
		? record?.agent?.models?.[role as "visualMaker" | "demoBuilder"]?.thinkingLevel
		: undefined;
	const spec =
		CAPPED_SUBAGENT_ROLES.has(role) &&
		explicitOverrideLevel === undefined &&
		rawSpec.thinkingLevel !== undefined &&
		HIGH_INHERITED_THINKING_LEVELS.has(rawSpec.thinkingLevel)
			? { ...rawSpec, thinkingLevel: "medium" as const }
			: rawSpec;
	const slot = ROLE_SLOT[role];
	const retention = () =>
		resolveBackgroundRoleCacheRetention(role, stores.settingsStore.readSettings()?.models?.[slot]?.cacheRetention);
	return piEngineForSpec(spec, true, undefined, retention);
}

/** Resolve conversation + compaction engines with one cold-boot catalog hydration fallback. */
export async function resolveConversationEngines(
	conversation: NonNullable<ReturnType<typeof resolveRoleSpec>>,
	callPurpose: { background: boolean },
	lifecycle: SubscriptionDispatchLifecycle,
	chatId?: string,
): Promise<{ ok: true; conversationEngine: PiEngine; compactionEngine: PiEngine } | { ok: false; response: Response }> {
	const build = () => {
		let resolvedModel: { provider: string; api: string; id: string } | undefined;
		const conversationEngine = piEngineForSpec(
			conversation,
			() => callPurpose.background,
			lifecycle,
			foregroundStrongRetention(chatId, () => resolvedModel),
		);
		resolvedModel = {
			provider: conversationEngine.model.provider,
			api: conversationEngine.model.api,
			id: conversationEngine.model.id,
		};
		return {
			conversationEngine,
			// Compaction is a 1-shot non-reusable summarization call — never pay cache-write surcharges.
			compactionEngine: piEngineForSpec(conversation, true, undefined, ONE_SHOT_CACHE_NONE),
		};
	};
	try {
		return { ok: true, ...build() };
	} catch {
		try {
			if (conversation.provider === ANTIGRAVITY_PROVIDER) {
				await ensureAntigravityCatalogLoaded(false);
			} else if (conversation.provider !== "chatgpt" && !isSubscriptionProvider(conversation.provider)) {
				await refreshLiveProviderModels({ provider: conversation.provider });
			}
			return { ok: true, ...build() };
		} catch {
			const error =
				conversation.provider === "chatgpt"
					? chatGPTStreamError("model catalog")
					: isSubscriptionProvider(conversation.provider)
						? nativeSubscriptionError(conversation.provider, "model catalog")
						: "The selected model is unavailable.";
			return { ok: false, response: Response.json({ error }, { status: 503 }) };
		}
	}
}

/** Resize/validate any attached submission images for the active conversation engine. */
export async function prepareTurnInputImages(input: TurnInput, conversationEngine: PiEngine): Promise<TurnInput> {
	switch (input.type) {
		case "text":
		case "thinking":
			return { ...input, images: await prepareSubmissionImages(input.images, conversationEngine) };
		case "answer":
			return {
				...input,
				answer: { ...input.answer, images: await prepareSubmissionImageChannels(input.answer.images, conversationEngine) },
			};
		case "plugin-problem-submission":
			return { ...input, images: await prepareProblemSubmissionImageChannels(input.images, conversationEngine) };
		case "plugin-question-answer":
			return { ...input, images: await prepareSubmissionImageChannels(input.images, conversationEngine) };
		default:
			return input;
	}
}

export async function resolveCorpusPdfSource(
	sourceId: string,
	filePath?: string,
): Promise<{ bytes: Uint8Array; label: string }> {
	const src = stores.curriculumStore.getCorpusSource(sourceId);
	if (!src) {
		throw new Error(`No corpus material found with sourceId "${sourceId}".`);
	}
	return readCorpusSourcePdfBytes(src, { filePath });
}

export function createCurriculumMaterialContext(
	curriculumId: string | null,
	chatId?: string,
	options?: { supportsImages?: boolean },
): CurriculumMaterialContext {
	const toRecords = (): CurriculumMaterialRecord[] => {
		const byId = new Map<string, CurriculumMaterialRecord>();
		const pushSource = (src: {
			id: string;
			title: string;
			format: CurriculumMaterialRecord["format"];
			pageCount?: number | null;
			outline: CurriculumMaterialRecord["outline"];
			localPath?: string | null;
			notesSourceId?: string | null;
			extractedMarkdown?: string | null;
			sourceMeta?: CurriculumMaterialRecord["sourceMeta"];
		}) => {
			if (byId.has(src.id)) return;
			const md = src.extractedMarkdown ?? null;
			const chunkCount = ensureCorpusSourceIndexed(src);
			const sections = ensureCorpusStructureBuilt(src.id);
			const dossier = getCorpusSourceDossier(src.id);
			const extractedProblemCount = dossier?.extractedProblemCount ?? countExtractedProblems(src.id);
			const transcribedPageCount =
				src.sourceMeta?.transcribedPageCount ?? countTranscribedVisionPages(src.id);
			const linkedSkyStarCount = countLinkedSkyStarsForNotesSource(src.notesSourceId).count;
			byId.set(src.id, {
				sourceId: src.id,
				title: src.title,
				format: src.format,
				pageCount: src.pageCount ?? null,
				outline: src.outline,
				hasExtractedText: Boolean(md) || chunkCount > 0,
				totalLines: md ? md.split(/\r?\n/).length : 0,
				charCount: md ? md.length : 0,
				chunkCount,
				localPath: src.localPath,
				sourceMeta: src.sourceMeta,
				compileStatus: dossier?.compileStatus ?? "not_needed",
				sectionCount: sections.length,
				extractedProblemCount,
				transcribedPageCount,
				linkedSkyStarCount,
				extractedMarkdown: md,
			});
		};

		if (curriculumId) {
			const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
			if (snap) {
				for (const att of snap.sources) {
					if (att.contextMode === "off") continue;
					pushSource(att.source);
				}
			}
		}
		if (chatId) {
			for (const src of listChatSources(chatId)) {
				pushSource(src);
			}
		}
		return [...byId.values()];
	};
	return {
		supportsImages: options?.supportsImages,
		listMaterials: toRecords,
		getMaterial: (sourceId) => toRecords().find((m) => m.sourceId === sourceId) ?? null,
		refreshLocalSources: async ({ sourceId, force, signal }) => {
			const targets = sourceId
				? toRecords().filter((m) => m.sourceId === sourceId)
				: toRecords();
			let checked = 0;
			let updated = 0;
			for (const mat of targets) {
				if (!mat.localPath) continue;
				checked++;
				const res = await refreshLocalCorpusSource(mat.sourceId, {
					force,
					minIntervalMs: force ? 0 : 30_000,
					signal,
				});
				if (res.changed) updated++;
			}
			return { checked, updated };
		},
		getOverview: (sourceId, opts) => {
			ensureCorpusStructureBuilt(sourceId);
			const dossier = getCorpusSourceDossier(sourceId);
			const page = listCorpusSectionsPaginated(sourceId, {
				...(opts.parentSectionId !== undefined ? { parentSectionId: opts.parentSectionId } : {}),
				...(opts.dirPrefix !== undefined ? { dirPrefix: opts.dirPrefix } : {}),
				offset: opts.offset,
				limit: opts.limit,
			});
			const src = stores.curriculumStore.getCorpusSource(sourceId);
			const linkedSkyStarCount = countLinkedSkyStarsForNotesSource(src?.notesSourceId).count;
			return {
				dossier,
				sections: page.sections,
				totalSections: page.total,
				hasMore: page.hasMore,
				extractedProblemCount: dossier?.extractedProblemCount ?? countExtractedProblems(sourceId),
				linkedSkyStarCount,
			};
		},
		listProblems: (sourceId, opts) => {
			const dossier = getCorpusSourceDossier(sourceId);
			const page = listExtractedProblems(sourceId, opts);
			return {
				problems: page.problems,
				total: page.total,
				hasMore: page.hasMore,
				compileStatus: dossier?.compileStatus ?? "not_needed",
			};
		},
		getSection: (sourceId, sectionId) => {
			ensureCorpusStructureBuilt(sourceId);
			return getCorpusSection(sourceId, sectionId);
		},
		searchChunks: async ({ query, sourceIds, filePath, limit, signal }) => {
			// Ensure every visible source is lazily indexed before FTS5/hybrid search.
			const visible = toRecords();
			const allowedIds = sourceIds && sourceIds.length > 0 ? sourceIds : visible.map((m) => m.sourceId);
			return embeddingService.searchCorpusChunksHybrid(query, { sourceIds: allowedIds, filePath, limit, signal });
		},
		readChunks: (sourceId, opts) => {
			const rec = toRecords().find((m) => m.sourceId === sourceId);
			if (!rec) return { chunks: [], totalChunks: 0 };
			return readCorpusChunks(sourceId, opts);
		},
		readPdfBytes: async (sourceId, filePath) => {
			const allowed = toRecords().some((m) => m.sourceId === sourceId);
			if (!allowed) {
				throw new Error(`Material "${sourceId}" is not attached to this session or curriculum.`);
			}
			return resolveCorpusPdfSource(sourceId, filePath);
		},
		getCachedVisionPages: (sourceId, filePath, pages) => getVisionPageMap(sourceId, filePath ?? "", pages),
		queueVisionTranscription: (sourceId, filePath, pages) => {
			enqueueLazyVisionTranscription(sourceId, filePath, pages);
		},
	};
}

export function createSessionEvidenceContext(
	defaultCurriculumId?: string,
	callerChatId?: string,
): SessionEvidenceContext {
	const allowedArchitectChatId = (curriculumId?: string): string | null => {
		const targetCid = curriculumId ?? defaultCurriculumId;
		if (!targetCid) return null;
		return stores.curriculumStore.getCurriculum(targetCid)?.architectChatId ?? null;
	};
	return {
		...(defaultCurriculumId ? { defaultCurriculumId } : {}),
		search: async ({ query, curriculumId, scope, limit, signal }) => {
			const fetchLimit = Math.min(30, Math.max(limit * 3, 12));
			let res: Awaited<ReturnType<typeof enquiryService.enquire>> | null = null;
			if (scope !== "all" && curriculumId) {
				const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
				if (snap) {
					const scopedRes = await enquiryService.enquire(
						{
							query,
							targets: ["chat", "side_note"],
							scope: { curriculumId, includeArchitect: true },
							limit: fetchLimit,
							useSemantic: false,
						},
						{ signal },
					);
					if (scopedRes.hits.length > 0 || snap.sessions.length > 0) {
						res = scopedRes;
					}
					// Brand-new curricula with 0 linked sessions and 0 matching Discuss messages
					// fall back cleanly to global non-architect sessions rather than returning [].
				}
			}
			if (!res) {
				res = await enquiryService.enquire(
					{
						query,
						targets: ["chat", "side_note"],
						limit: fetchLimit,
						useSemantic: false,
					},
					{ signal },
				);
			}
			const validHits = res.hits.filter((h) => Boolean(h.chatId));
			let ordered = validHits;
			if (callerChatId) {
				const siblingPrimary = validHits.filter((h) => h.target !== "side_note" && h.chatId !== callerChatId);
				const siblingSideNote = validHits.filter((h) => h.target === "side_note" && h.chatId !== callerChatId);
				const callerPrimary = validHits.filter((h) => h.target !== "side_note" && h.chatId === callerChatId);
				const callerSideNote = validHits.filter((h) => h.target === "side_note" && h.chatId === callerChatId);

				const ranked: typeof validHits = [];
				const pushBounded = (items: typeof validHits, cap: number): void => {
					let added = 0;
					for (const item of items) {
						if (ranked.length >= limit || added >= cap) break;
						ranked.push(item);
						added++;
					}
				};
				pushBounded(siblingPrimary, limit);
				pushBounded(siblingSideNote, siblingPrimary.length > 0 ? 2 : limit);
				pushBounded(callerPrimary, limit);
				pushBounded(callerSideNote, ranked.length > 0 ? 1 : limit);
				ordered = ranked;
			} else {
				ordered = validHits.slice(0, limit);
			}
			return ordered.map((h) => ({
				chatId: h.chatId!,
				chatTitle: h.title,
				messageId: h.target === "side_note" ? (h.anchorMessageId || h.messageId || "") : (h.messageId || ""),
				...(h.threadId ? { threadId: h.threadId } : {}),
				role: h.target === "side_note" ? "side_note" : "session",
				snippet: h.snippet,
			}));
		},
		readExcerpt: ({ chatId, aroundMessageId, threadId, window }) => {
			const chat = stores.chatStore.getChat(chatId);
			if (!chat) return null;
			if (chat.kind === "curriculum-architect") {
				const activeArchId = allowedArchitectChatId();
				const permitted =
					Boolean(defaultCurriculumId) &&
					(chat.id === activeArchId || chat.curriculumId === defaultCurriculumId);
				if (!permitted) return null;
			}

			if (threadId) {
				const thread = chat.sideChats?.find((t) => t.id === threadId);
				if (!thread) return null;
				const threadMsgs = thread.messages;
				let centerIdx = threadMsgs.length - 1;
				if (aroundMessageId) {
					const found = threadMsgs.findIndex((m) => m.id === aroundMessageId);
					if (found >= 0) centerIdx = found;
				}
				const half = Math.floor(window / 2);
				const start = Math.max(0, Math.min(centerIdx - half, Math.max(0, threadMsgs.length - window)));
				const end = Math.min(threadMsgs.length, start + window);
				const slice = threadMsgs.slice(start, end);

				const messages: Array<{ messageId: string; role: string; text: string }> = [];
				const anchorText = thread.anchor.blockText?.trim().slice(0, 500) ?? "";
				if (anchorText) {
					messages.push({
						messageId: thread.anchor.messageId,
						role: "tutor_anchor",
						text: anchorText,
					});
				}
				for (const msg of slice) {
					const text = extractSideMessagePlainText(msg);
					if (!text) continue;
					messages.push({
						messageId: msg.id,
						role: msg.role === "user" ? "side_learner" : "side_helper",
						text,
					});
				}
				return messages.length > 0
					? { chatId: chat.id, chatTitle: chat.title, messages }
					: null;
			}

			const readable = chat.messages.filter(
				(m) =>
					m.role === "user" ||
					m.role === "assistant" ||
					(m.role === "custom" && m.customType === "plugin-problem-submission"),
			);
			if (readable.length === 0) return null;
			let centerIdx = readable.length - 1;
			if (aroundMessageId) {
				const found = readable.findIndex((m) => m.id === aroundMessageId);
				if (found >= 0) centerIdx = found;
			}
			const half = Math.floor(window / 2);
			const start = Math.max(0, centerIdx - half);
			const end = Math.min(readable.length, start + window);
			const slice = readable.slice(start, end);
			const isArchitect = chat.kind === "curriculum-architect";
			return {
				chatId: chat.id,
				chatTitle: chat.title,
				messages: slice
					.map((m) => ({
						messageId: m.id,
						role:
							m.role === "custom"
								? "submission"
								: isArchitect
									? m.role === "assistant"
										? "architect"
										: "learner"
									: m.role,
						text: extractPlainText(m),
					}))
					.filter((m) => m.text.length > 0),
			};
		},
	};
}

function readSkyEvidenceSummariesForGraph(nodeIds: readonly string[]) {
	return getSkyEvidenceSummaries(
		nodeIds,
		stores.graphStore.resolveCanonicalNodeId
			? (id) => stores.graphStore.resolveCanonicalNodeId!(id)
			: undefined,
	);
}

/**
 * Shared 1-hop `curriculum_inspect` port wired identically across all 3 rooms
 * (`curriculum-architect`, `lesson`, `practice`).
 */
export function createCurriculumInspectContext(curriculumId: string): CurriculumInspectContext {
	return {
		curriculumId,
		getSnapshot: () => stores.curriculumStore.getCurriculumSnapshot(curriculumId),
		getUnitSessionSummaries: (unitId) => readUnitSessionInspectSummaries(curriculumId, unitId),
		getSkyEvidenceSummaries: (nodeIds) => readSkyEvidenceSummariesForGraph(nodeIds),
		spacedRevisitsEnabled: () => effectiveSettings().curricula.spacedRevisits,
		getSourceMetaSummaries: (sourceIds) => {
			const out = new Map<string, CurriculumSourceMetaInspectSummary>();
			for (const sourceId of sourceIds) {
				const dossier = getCorpusSourceDossier(sourceId);
				const extractedProblemCount = dossier?.extractedProblemCount ?? countExtractedProblems(sourceId);
				const transcribedPageCount = countTranscribedVisionPages(sourceId);
				out.set(sourceId, {
					compileStatus: dossier?.compileStatus ?? "not_needed",
					extractedProblemCount,
					transcribedPageCount,
				});
			}
			return out;
		},
	};
}

/** Construct the stateless per-turn agent for Teach (Prober/Teacher), Practice, or any PluginSessionMode. */
export function constructSessionAgent(params: {
	chatId: string;
	record: ChatRecord;
	effective: ReturnType<typeof effectiveSettings>;
	agentOpts: AgentBuildOptions;
	teaching: boolean;
	runJob: (jobId: string, input: ResearchInput | DemoInput | VisualInput | PdfInput) => void;
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean }) => TeachingAgent;
}): TeachingAgent {
	const { chatId, record, effective, agentOpts, teaching, runJob, buildAgent } = params;
	if (buildAgent) return buildAgent({ ...agentOpts, teaching });
	const disableLocalFs = browserOnlyMode();
	const supportsImages = !Array.isArray(agentOpts.engine?.model?.input) || agentOpts.engine!.model.input.includes("image");
	if (record.kind === "curriculum-architect") {
		const curriculum =
			stores.curriculumStore.getCurriculumByArchitectChatId(chatId) ??
			(record.curriculumId ? stores.curriculumStore.getCurriculum(record.curriculumId) : null);
		if (!curriculum) {
			throw new Error("Curriculum not found for this architect session.");
		}
		const resolvedOpts: AgentBuildOptions = {
			...agentOpts,
			promptContext:
				agentOpts.promptContext ??
				buildPromptCompositionContext({ record, effective, disableLocalFs }),
		};
		return createCurriculumArchitectAgent(
			{
				...createCurriculumInspectContext(curriculum.id),
				curriculumId: curriculum.id,
				posture: curriculum.status === "draft" ? "draft" : "active",
				disableLocalFs,
				proposeDraft: (draftInput) => proposeDraftStructure(curriculum.id, draftInput),
				stagePatch: (patchInput) => stageCurriculumPatch(curriculum.id, patchInput),
				jobs: {
					chatId,
					jobStore: stores.jobStore,
					spawn: (job, input) => void runJob(job.id, input),
					searchAvailable,
					resolvePdfSource: resolveCorpusPdfSource,
				},
				...(graphToolsEnabled(effective)
					? {
							graph: {
								chatStore: stores.chatStore,
								graphStore: stores.graphStore,
								enquiry: enquiryService,
								getEvidenceSummaries: readSkyEvidenceSummariesForGraph,
							},
						}
					: {}),
				curriculumMaterials: createCurriculumMaterialContext(curriculum.id, chatId, { supportsImages }),
				sessionEvidence: createSessionEvidenceContext(curriculum.id, chatId),
			},
			resolvedOpts,
		);
	}
	const unitLink = stores.curriculumStore.getUnitSessionByChatId(chatId);
	const resolvedOpts: AgentBuildOptions = {
		...agentOpts,
		promptContext:
			agentOpts.promptContext ??
			buildPromptCompositionContext({ record, unitLink, effective, disableLocalFs }),
	};
	// Always register `read_material` unconditionally from Turn 1 so attaching a
	// file mid-session never mutates the tool array or busts KV caches.
	const materialContext = createCurriculumMaterialContext(unitLink?.curriculumId ?? null, chatId, { supportsImages });
	const evidenceContext = createSessionEvidenceContext(unitLink?.curriculumId, chatId);
	const curriculumInspectContext = unitLink
		? createCurriculumInspectContext(unitLink.curriculumId)
		: undefined;
	const unitObjectivesLookup = unitLink
		? () => stores.curriculumStore.getUnit(unitLink.curriculumId, unitLink.unitId)?.objectives ?? []
		: undefined;
	if (record.kind === "practice") {
		const isSkipChallenge = unitLink?.role === "skip_challenge";
		return createPracticeAgent(
			{
				chatId,
				chatStore: stores.chatStore,
				disableLocalFs,
				graphNodes: () => stores.graphStore.readNodes(),
				jobs: {
					chatId,
					jobStore: stores.jobStore,
					spawn: (job, input) => void runJob(job.id, input),
					searchAvailable,
					resolvePdfSource: resolveCorpusPdfSource,
				},
				...(graphToolsEnabled(effective)
					? {
							graph: {
								chatStore: stores.chatStore,
								graphStore: stores.graphStore,
								enquiry: enquiryService,
								getEvidenceSummaries: readSkyEvidenceSummariesForGraph,
							},
						}
					: {}),
				...(curriculumInspectContext ? { curriculumInspect: curriculumInspectContext } : {}),
				...(unitObjectivesLookup ? { unitObjectives: unitObjectivesLookup } : {}),
				...(unitLink && (unitLink.role === "practice" || unitLink.role === "skip_challenge")
					? {
							formatStepProgressEcho: (gate: PracticeGate, conclusion: PracticeGateConclusion) =>
								buildLiveStepProgressEcho({
									curriculumId: unitLink.curriculumId,
									unitId: unitLink.unitId,
									role: unitLink.role === "skip_challenge" ? "skip_challenge" : "practice",
									chatId,
									gate,
									conclusion,
									spacedRevisitsEnabled: effective.curricula.spacedRevisits,
								}),
						}
					: {}),
				...(unitLink
					? {
							resolveBankedProblem: (problemId: string) => {
								const prob = getCurriculumProblem(problemId);
								if (!prob || prob.curriculumId !== unitLink.curriculumId) {
									return null;
								}
								if (prob.unitId !== unitLink.unitId) {
									const snap = stores.curriculumStore.getCurriculumSnapshot(unitLink.curriculumId);
									const otherUnit = snap?.units.find((u) => u.id === prob.unitId);
									if (!otherUnit) return null;
									const stepCode = snap
										? computeUnitDisplayCoords(snap.curriculum.milestones, snap.units).get(otherUnit.id)?.stepCode
										: undefined;
									return {
										otherUnit: {
											unitId: otherUnit.id,
											unitSlug: otherUnit.slug,
											unitTitle: otherUnit.title,
											...(stepCode ? { stepCode } : {}),
										},
									};
								}
								return { id: prob.id, objectiveIds: prob.objectiveIds };
							},
						}
					: {}),
				curriculumMaterials: materialContext,
				sessionEvidence: evidenceContext,
				...(isSkipChallenge && unitLink
					? {
							skipChallengeMode: true,
							extraTools: (gate) => ({
								skip_challenge_passed: createSkipChallengePassedTool(
									{
										chatId,
										curriculumId: unitLink.curriculumId,
										unitId: unitLink.unitId,
										getMessages: () => stores.chatStore.getChat(chatId)?.messages ?? [],
										getUnit: () => stores.curriculumStore.getUnit(unitLink.curriculumId, unitLink.unitId),
										markSkippedVerified: (objectives) => {
											const nowMs = Date.now();
											const nowIso = new Date(nowMs).toISOString();
											const revisit = initialSkipVerifiedRevisit(nowMs);
											const snap = stores.curriculumStore.getCurriculumSnapshot(unitLink.curriculumId);
											const unit = snap?.units.find((u) => u.id === unitLink.unitId);
											const resetAtMs = unit?.resetAtMs ?? null;
											const prevDiag = unit?.diagnosticState;
											const nextDiagnosticState = {
												...(prevDiag?.lastOutcome ? { lastOutcome: prevDiag.lastOutcome } : { lastOutcome: "solved" }),
												lastAssessedAt: nowIso,
											};
											stores.curriculumStore.updateUnitProgress(unitLink.curriculumId, unitLink.unitId, {
												status: "skipped_verified",
												objectives,
												diagnosticState: nextDiagnosticState,
												revisitStage: revisit.nextStage,
												revisitDueAt: revisit.dueAtIso,
												revisitFlaggedReason: null,
											});
											if (snap) {
												const statsByProblemId = new Map<string, FoldedProblemStats>();
												const links = snap.sessions.filter(
													(s) =>
														s.unitId === unitLink.unitId &&
														(s.role === "practice" || s.role === "skip_challenge") &&
														!isSessionBeforeReset(s.createdAt, resetAtMs),
												);
												for (const l of links) {
													const c = stores.chatStore.getChat(l.chatId);
													if (!c) continue;
													const fallbackMs = Date.parse(c.updatedAt) || nowMs;
													for (const conc of collectCleanConcludeCalls(c.messages, fallbackMs)) {
														if (conc.isSyntheticDismissal || !conc.curriculumProblemId) continue;
														const prev = statsByProblemId.get(conc.curriculumProblemId);
														statsByProblemId.set(conc.curriculumProblemId, {
															attemptsCount: (prev?.attemptsCount ?? 0) + 1,
															solvedCleanCount:
																(prev?.solvedCleanCount ?? 0) + (isCleanPracticeSolve(conc) ? 1 : 0),
															lastOutcome: conc.outcome,
															lastRung: conc.rung,
															lastMissClass: conc.missClass,
															lastAttemptedAt: new Date(conc.atMs || nowMs).toISOString(),
														});
													}
												}
												syncUnitProblemPracticeStats(unitLink.curriculumId, unitLink.unitId, statsByProblemId);
											}
											reconcileCurriculumCompletion(unitLink.curriculumId);
											emit("curriculum-changed", { curriculumId: unitLink.curriculumId });
										},
									},
									gate,
								),
							}),
						}
					: {}),
			},
			resolvedOpts,
		);
	}
	if (record.kind && !isBuiltinSessionMode(record.kind)) {
		return createPluginModeAgent(
			record.kind,
			{
				chatId,
				chatStore: stores.chatStore,
				jobStore: stores.jobStore,
				spawn: (job, input) => void runJob(job.id, input),
				searchAvailable,
				resolvePdfSource: resolveCorpusPdfSource,
				disableLocalFs,
				...(graphToolsEnabled(effective)
					? {
							graphStore: stores.graphStore,
							enquiry: enquiryService,
							getEvidenceSummaries: readSkyEvidenceSummariesForGraph,
						}
					: {}),
				...(materialContext ? { curriculumMaterials: materialContext } : {}),
				sessionEvidence: evidenceContext,
			},
			resolvedOpts,
		);
	}
	// Unified Lesson agent (Prober + Teacher sharing ONE stable KV-cache prefix & tool surface).
	return createLessonAgent(
		{
			chatId,
			chatStore: stores.chatStore,
			deliver: (steer) => void deliverJobResult(steer),
			jobStore: stores.jobStore,
			spawn: (job, input) => void runJob(job.id, input),
			searchAvailable,
			resolvePdfSource: resolveCorpusPdfSource,
			disableLocalFs,
			...(graphToolsEnabled(effective)
				? {
						graphStore: stores.graphStore,
						enquiry: enquiryService,
						getEvidenceSummaries: readSkyEvidenceSummariesForGraph,
					}
				: {}),
			...(curriculumInspectContext ? { curriculumInspect: curriculumInspectContext } : {}),
			...(unitObjectivesLookup ? { unitObjectives: unitObjectivesLookup } : {}),
			...(unitLink
				? {
						validateUnitProblemId: (problemId: string) => {
							const prob = getCurriculumProblem(problemId);
							if (!prob || prob.curriculumId !== unitLink.curriculumId || prob.unitId !== unitLink.unitId) {
								return {
									ok: false as const,
									error: `curriculumProblemId "${problemId}" was not found in this unit's banked problem set.`,
								};
							}
							return { ok: true as const };
						},
						markProblemUsedInLesson: (problemId: string) => {
							const prob = getCurriculumProblem(problemId);
							if (!prob || prob.curriculumId !== unitLink.curriculumId || prob.unitId !== unitLink.unitId) {
								return {
									ok: false as const,
									error: `curriculumProblemId "${problemId}" was not found in this unit's banked problem set.`,
								};
							}
							recordCurriculumProblemAttempt(problemId, { usedInLesson: true });
							emit("curriculum-changed", { curriculumId: unitLink.curriculumId });
							const note =
								prob.usageHint === "practice"
									? `[Note: "${prob.label || prob.title}" is earmarked for cold Practice; marking it worked-in-lesson reduces fresh banked practice problems for this step.]`
									: undefined;
							return note ? { ok: true as const, note } : { ok: true as const };
						},
					}
				: {}),
			...(materialContext ? { curriculumMaterials: materialContext } : {}),
			sessionEvidence: evidenceContext,
			...(unitLink
				? {
						curriculumUnit: {
							curriculumId: unitLink.curriculumId,
							unitId: unitLink.unitId,
							mode: unitLink.role,
						},
					}
				: {}),
		},
		resolvedOpts,
	);
}
