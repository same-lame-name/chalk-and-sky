/**
 * Storage ports (the hexagonal seams — vision §1 "storage stays swappable").
 *
 * One port per ENTITY, with domain operations — never one generic
 * key/value interface. Core and the service layer that orbits it code
 * against these types only; concrete adapters live in src/store/ (fs
 * JSON/JSONL today, SQLite drop-in later) and are wired exactly once, in
 * the composition root (src/server/stores.ts). Dependencies point one way:
 * adapters may import core; core NEVER imports an adapter.
 */

import type { LhMessage } from "./native-messages.ts";
import type { PluginAgentRecord } from "./plugin-agents.ts";
import type { PluginTaskRecord } from "./plugin-workers.ts";
import type {
	ChatKind,
	ChatRecord,
	ImageSnapshot,
	ChatSettings,
	ChatSummary,
	DeliveryBlockedReason,
	GraphChain,
	GraphNode,
	JobKind,
	JobRecord,
	PluginJobMetadata,
	ExtractionRunUsage,
	PlanTree,
	Position,
	CoverageEntry,
	SessionCheckpoint,
	SideChatThread,
	TurnUsage,
	NotesSource,
	CorpusSource,
	CurriculumMilestone,
	CurriculumObjective,
	CurriculumPedagogicalSpine,
	CurriculumPendingPatch,
	CurriculumProblem,
	CurriculumRecord,
	CurriculumRevision,
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumSourceAttachment,
	CurriculumSourceContextMode,
	CurriculumStatus,
	CurriculumSummary,
	CurriculumUnit,
	CurriculumUnitSessionLink,
	UnitStatus,
} from "./contracts.ts";
import type { UserSettings } from "./settings.ts";
import type { Theme, ThemeFile } from "./themes.ts";

// ─── Plugin sessions — plugin-owned data, separate from core chats ──────────

/** One writer per plugin directory. Failed atomic replacements must throw. */
export interface PluginAgentRecordStore {
	list(): PluginAgentRecord[];
	get(id: string): PluginAgentRecord | null;
	save(record: PluginAgentRecord): void;
}

/** One writer per plugin task directory; accepted results require an atomic save. */
export interface PluginTaskRecordStore {
	list(): PluginTaskRecord[];
	get(id: string): PluginTaskRecord | null;
	save(record: PluginTaskRecord): void;
}

// ─── ChatStore — the session record's home (data/chats) ─────────────────────

/** Optional bounded/filtered query parameters for `ChatStore.listChats()`. */
export interface ListChatsOptions {
	/** Maximum number of sessions to return (positive integer; omitted = all). */
	limit?: number;
	/** Number of leading sessions to skip (non-negative integer; requires `limit`). */
	offset?: number;
	/** Restrict to one session room kind (built-in `"teach" | "practice"` or plugin mode id). */
	kind?: ChatKind;
	/** Include internal built-in session modes (`INTERNAL_SESSION_MODE_IDS`). Defaults to `false`. */
	includeInternal?: boolean;
	/** Optional explicit session kinds to exclude (ignored when an explicit `kind` filter is provided). */
	excludeKinds?: readonly string[];
}

export interface ChatStore {
	/** Create a session record (persisted immediately); non-`"teach"` kinds mark
	 *  built-in practice or plugin-declared session rooms (absent = `"teach"`). */
	createChat(
		title: string,
		kind?: ChatKind,
		options?: { curriculumId?: string; curriculumUnitId?: string },
	): ChatRecord;
	/** The full record, or null if unknown id / corrupt file. */
	getChat(id: string): ChatRecord | null;
	/** Sessions newest activity first (bounded via `options` when only recent rows are needed). */
	listChats(options?: ListChatsOptions): ChatSummary[];
	/** Persist the full native message list (the record IS the agent
	 * state — Wave B, owner-approved 2026-09-26). */
	saveMessages(id: string, messages: LhMessage[]): void;
	/** Save a processed picture once, without changing conversation activity/order. */
	saveImageSnapshot(id: string, snapshotId: string, image: ImageSnapshot): void;
	/** Persist the session plan tree (plan tools call this in execute). */
	saveTree(id: string, tree: PlanTree): void;
	/** Append one usage entry to the record's turn log (the money channel,
	 * 2026-09): idempotent per turn id — each request carries its own, so
	 * a turn persisted twice appends once while continuation turns (which
	 * share a response message id) each keep their usage. */
	appendTurnUsage(id: string, entry: TurnUsage): void;
	/** Append one extraction-run usage entry — idempotent per startedAt. */
	appendExtractionUsage(id: string, entry: ExtractionRunUsage): void;
	/** Persist the per-chat model/thinking settings (the model control).
	 *  Replace-whole: the picker sends the complete settings object. */
	saveSettings(id: string, settings: ChatSettings): void;
	/** Rename a session (the header's click-to-edit title, 2026-09-17).
	 * Like saveSettings: a rename is NOT conversation activity — updatedAt
	 * stays put, so sidebar order never churns on a rename. */
	renameChat(id: string, title: string): ChatRecord;
	/** Delete the session record entirely (session-deletion wave 6, owner
	 *  2026-09-22). False when the id is unknown. The graph-ledger purge and
	 *  job cleanup are the caller's choreography (core/graph-deletion.ts +
	 *  the DELETE route), not the store's. */
	deleteChat(id: string): boolean;
	/** Read-modify-write the record's side-question threads (inline
	 *  clarification threads, 2026-11-02) in one synchronous section — the
	 *  same per-field discipline as the usage logs, so it never clobbers a
	 *  concurrent turn's messages. Returns the stored threads, or null when
	 *  the chat is unknown (deleted mid-answer is not an error). Silent: the
	 *  side-chat service announces its own changes. Not conversation
	 *  activity — updatedAt stays put. */
	updateSideChats(id: string, update: (threads: SideChatThread[]) => SideChatThread[]): SideChatThread[] | null;
	/** Lightweight indexed metadata without reading transcript rows. */
	getChatMeta?(id: string): ChatSummary | null;
	/** View-optimized full record keeping content-addressed `{ blobId }` refs instead of inline base64 bytes. */
	getChatForView?(id: string): ChatRecord | null;
	/** Tail-first paginated read for chat UI / SSR (Phase 2). */
	getChatTail?(
		id: string,
		options?: { limit?: number; beforeSeq?: number; rehydrateBlobs?: boolean; rehydrateHeavyDetails?: boolean },
	): { record: ChatRecord; hasMore: boolean; oldestSeq: number | null; totalMessages: number } | null;
	/** Centered slice around a target message id for deep-links and FTS5 jumps. */
	getChatWindowAround?(
		id: string,
		messageId: string,
		options?: { radius?: number },
	): { record: ChatRecord; hasMoreBefore: boolean; hasMoreAfter: boolean; oldestSeq: number | null; newestSeq: number | null; totalMessages: number } | null;
	/** FTS5 full-text search across all messages of one session. */
	searchMessages?(id: string, query: string, limit?: number): Array<{ messageId: string; seq: number; snippet: string }>;
	/** Cross-session ranked FTS5 search across lesson messages (`bm25 ASC`, optional chatId scope). */
	searchAllMessages?(
		query: string,
		options?: { chatIds?: readonly string[]; limit?: number },
	): Array<{
		chatId: string;
		chatTitle: string;
		messageId: string;
		seq: number;
		role: string;
		snippet: string;
		rank: number;
	}>;
	/** Cross-session ranked FTS5 search across Side Notes (`bm25 ASC`, optional chatId scope). */
	searchSideMessages?(
		query: string,
		options?: { chatIds?: readonly string[]; limit?: number },
	): Array<{
		chatId: string;
		chatTitle: string;
		threadId: string;
		anchorMessageId: string;
		messageId: string;
		snippet: string;
		rank: number;
	}>;
	/** Batched existence check for chat IDs (fail-fast scope validation). */
	existingChatIds?(ids: readonly string[]): Set<string>;
	/** Batched lookup of `plain_text` for `(chatId, messageId)` pairs (used for semantic-only search snippets). */
	getMessageTextsByIds?(pairs: ReadonlyArray<{ chatId: string; messageId: string }>): Map<string, string>;
	/** On-demand read of an out-of-band heavy tool detail (>16 KB). */
	getToolDetail?(id: string, toolCallId: string): unknown | null;
	/** Indexed extraction usage ledger across all sessions (replaces 2x full-chat scan in graphCosts). */
	listExtractionUsage?(): Array<{ chatId: string; title: string; extractions: ExtractionRunUsage[] }>;
	/** Direct snapshot lookup without reading transcript messages. */
	getImageSnapshot?(id: string, snapshotId: string): ImageSnapshot | null;
}

// ─── GraphStore — the append-only evidence ledgers (data/graph) ──────────────
// Chains are the stored truth (owner, 2026-09-30): nodes + reasoning
// chains; edges are a DERIVED view (core/graph.ts) and never touch this
// seam. Reads return the raw append-order lines; merging chain assertions
// by (premises, conclusion) is DERIVED in core/graph.ts — the store never
// decides. The extraction pipeline is the sole writer; this read surface
// stays.

export interface GraphStore {
	/** Append one GraphNode (ids are unique — no merging needed). */
	appendNode(node: GraphNode): void;
	/** Raw node lines in append order. */
	readNodes(): GraphNode[];

	/** Append one chain ASSERTION (a second session asserting the same
	 *  (premises, conclusion) appends another line; readers merge). */
	appendChain(assertion: GraphChain): void;
	readChains(): GraphChain[];

	/** Append one emission checkpoint. */
	appendCheckpoint(checkpoint: SessionCheckpoint): void;
	readCheckpoints(): SessionCheckpoint[];
	/** Message-granular extraction coverage (vision-extraction-coverage.md):
	 *  append-only; one line per covered message. The chat-extraction
	 *  checkpoint — "uncovered" is derived from these, never tracked. */
	appendCoverage(entry: CoverageEntry): void;
	readCoverage(): CoverageEntry[];

	/** Append one cluster-naming run's usage (graph-global money channel) —
	 *  idempotent per startedAt. */

	/** Upsert one imported-notes source record (config.SOURCES_FILE — a
	 *  JSON map, not a ledger; an upsert keeps the existing usage log). */
	upsertSource(source: NotesSource): void;
	/** Every notes source record, by id order-insensitive. */
	readSources(): NotesSource[];
	/** Remove imported-source bookkeeping only; the service removes graph traces first. */
	deleteSources(ids: ReadonlySet<string>): number;
	/** Append one run's usage to a source record — idempotent per
	 *  startedAt, mirroring ChatRecord.extractions. */
	appendSourceUsage(id: string, entry: ExtractionRunUsage): void;

	/** The layout ledger (config.POSITIONS_FILE): nodeId → resting {x,y}.
	 *  WRITTEN ONLY by the incremental settle after a merge (core/layout.ts
	 *  settleGraphLayout) — read-only for everything else. */
	readPositions(): Record<string, Position>;
	/** Replace the whole ledger (the settle is a full-graph computation). */
	writePositions(positions: Record<string, Position>): void;

	/** THE DESTRUCTIVE SEAM (session-deletion wave 6, owner 2026-09-22 —
	 *  the first non-append operation on these ledgers): atomically
	 *  replace the full contents of any subset of the six rewritable
	 *  ledgers. Each provided array is written to a temp file and renamed
	 *  over the ledger (crash-safe: a torn write never replaces the
	 *  original); absent keys leave their ledger untouched. The pure
	 *  computation is core/graph-deletion.ts — the store only makes the
	 *  replacement atomic. */
	rewriteLedgers(next: {
		nodes?: GraphNode[];
		chains?: GraphChain[];
		coverage?: CoverageEntry[];
		checkpoints?: SessionCheckpoint[];
	}): void;
	/** Monotonic revision integer bumped on every graph write. */
	getRevision?(): number;
	/**
	 * Composite cache key isolating revision numbers across data directories
	 * (e.g. `${resolvedDataDir}:${revision}`) so singleton stores never collide
	 * across sequential test `LH_DATA_DIR` folders.
	 */
	getRevisionKey?(): string;
	/** Indexed coverage read scoped to a single session. */
	readCoverageForChat?(chatId: string): CoverageEntry[];
	/** Cheap O(1) existence check (`SELECT 1 FROM graph_node_lines LIMIT 1`). */
	hasAnyNodes?(): boolean;
	/** FTS5 search over graph propositions (ordered by weighted BM25 ASC). */
	searchNodes?(query: string, limit?: number): Array<{ nodeId: string; name: string; statement: string; rank?: number }>;
	/** Resolve a merged/aliased node ID to its canonical surviving ID (or return `id` unchanged). */
	resolveCanonicalNodeId?(id: string): string;
	/** Read all durable `aliasId -> canonicalId` merge redirects. */
	readNodeAliases?(): Record<string, string>;
	/** Record a merge redirect (`aliasId -> canonicalId`) and collapse transitive chains to 1 hop. */
	recordNodeAlias?(aliasId: string, canonicalId: string, mergedAt?: string): void;
	/** Delete alias redirect rows naming any dead node ID (as alias or canonical target). */
	deleteNodeAliasesFor?(deadNodeIds: ReadonlySet<string>): number;
}

/** Separate from graph ledgers and source identity, for future shared views. */
export interface SourceOrganizationStore {
	read(): import("./source-organization.ts").SourceOrganization;
	write(state: import("./source-organization.ts").SourceOrganization): void;
}

// ─── JobStore — background sub-agent jobs (data/jobs) ─────────────────────────

export interface CreateJobInit {
	kind: JobKind;
	chatId: string;
	toolCallId: string;
	/** First activity line (defaults to "starting"). */
	activity?: string;
	/** Host-owned plugin worker linkage, not model-selected routing. */
	plugin?: PluginJobMetadata;
	/** Saved on the job before its worker is spawned. */
	input?: unknown;
	/** Optional persistent cross-respawn budget overrides (DB v12, WS-6 P-29). */
	attemptCount?: number;
	maxAttempts?: number;
	stepBudget?: number;
	tokenBudget?: number;
}

/** Mergeable fields — identity (id, kind, chatId, toolCallId, createdAt) is immutable. */
export type JobPatch = Partial<Omit<JobRecord, "id" | "kind" | "chatId" | "toolCallId" | "createdAt">>;

export interface JobStore {
	/** Create a running job (keyed by toolCallId for spawn dedup). */
	createJob(init: CreateJobInit): JobRecord;
	getJob(id: string): JobRecord | null;
	/** Merge a patch into the record; null if unknown id. */
	updateJob(id: string, patch: JobPatch): JobRecord | null;
	/** All jobs for a chat, newest activity first. */
	listJobs(chatId: string): JobRecord[];
	/** The job fulfilling a given tool part, if any (spawn-hook dedup). */
	findJobByToolCallId(chatId: string, toolCallId: string): JobRecord | null;
	/** Delete every job record for a chat — running or finished (session-
	 *  deletion wave 6). Returns how many files were removed. The deletion
	 *  route refuses while jobs are still running, so by the time this
	 *  fires every record is terminal. */
	deleteJobsForChat(chatId: string): number;
	/** Indexed query for all currently running jobs across all chats (fixes B0). */
	listRunningJobs?(): JobRecord[];
	/** Indexed query for all jobs needing crash recovery (running OR pending delivery). */
	listRecoverableJobs?(): JobRecord[];
	/** Indexed query for deliveries durably paused on a configuration blocker. */
	listBlockedJobs?(filter?: { provider?: string; chatId?: string; reason?: DeliveryBlockedReason }): JobRecord[];
}

// ─── SettingsStore — THE user settings record (settings-storage wave, 2026-09-19) ──

/**
 * The one record for every non-secret product preference (core/settings.ts
 * UserSettings — delta semantics, see that module's doc). The store is
 * replace-whole on the RECORD; per-section scoping is a server-band concern
 * (single process, no stale-client hazard to defend against at this seam).
 * Schema-version lazy migration happens inside readSettings, never in
 * the callers. (The legacy default-settings.json fold died with the chat
 * section — per-session models, owner 2026-09-28.)
 */
export interface SettingsStore {
	/** The sanitized record, or null when none exists yet (first boot). */
	readSettings(): UserSettings | null;
	/** Persist the record (replace-whole). Callers pass a SANITIZED record. */
	writeSettings(settings: UserSettings): void;
}

// ─── ThemeStore — imported custom themes (theme wave, 2026-11-04) ──────────

/**
 * Custom themes as `<id>.json` files under config.THEMES_DIR, one per
 * imported theme (core/themes.ts ThemeFile shape). The store persists
 * what it is given; validation and id choice are the route's concern.
 * Unreadable or invalid files are skipped on list, never thrown.
 */
export interface ThemeStore {
	/** Every valid custom theme on disk, sorted by id. */
	listThemes(): Theme[];
	/** One custom theme, or null when the file is absent or invalid. */
	readTheme(id: string): Theme | null;
	/** Persist a theme file at `<id>.json` (creates the dir). */
	writeTheme(id: string, theme: ThemeFile): void;
	/** Remove `<id>.json`, if present. */
	deleteTheme(id: string): void;
}

// ─── PromptOverrideStore — per-segment system-prompt overrides (2026-09-19) ──

/**
 * User text overriding ONE source prompt segment (the shared base or one
 * numeric fragment), stored at the data-dir seam mirroring the source
 * layout (config.PROMPTS_OVERRIDE_DIR). File presence is NOT the override:
 * the settings record's agent.prompts switch is the explicit on/off, so a
 * user can keep a customized file on disk while running the source default.
 * The segment LIST is always derived from source at runtime — see the
 * adapter (src/store/prompt-overrides.ts) for the loader rules.
 */
export interface PromptOverrideStore {
	/** Every override path currently on disk ("system-prompt.md",
	 *  "teacher/20-teaching.md", ...), POSIX-relative, sorted. */
	listOverrides(): string[];
	/** The override text, or null when the path has no file. */
	readOverride(segmentPath: string): string | null;
	/** Persist override text for a segment path (creates parents). */
	writeOverride(segmentPath: string, text: string): void;
	/** Remove the override file, if present (switches are untouched — an
	 *  on-switch with no file composes the source default, inert). */
	deleteOverride(segmentPath: string): void;
}

// ─── AuthStore — BYOK provider keys (auth-keys wave, 2026-09-19) ────────────

/**
 * The long-standing flat {VAR: value} auth.json map (config.AUTH_FILE) —
 * the same file the Electron app has always hand-edited, now first-class
 * server-managed. Values are opaque strings: shape validation is a
 * server-band concern (core/auth-keys.ts validateKeyShape — the store
 * persists what it is given); env precedence is a server-band concern
 * too (src/server/keys.ts). Unknown vars ride along verbatim.
 */
export interface AuthStore {
	/** The whole map — absent or corrupt file = {} ("no keys yet", the
	 *  documented first-boot state). Never throws. */
	authVars(): Record<string, string>;
	/** Set one VAR (atomic write, mode 0600 always, other vars preserved). */
	setAuthVar(name: string, value: string): void;
	/** Remove one VAR if present (absent = no-op, still a silent success). */
	deleteAuthVar(name: string): void;
}

// ─── CurriculumStore — Outer Loop curricula, units, sessions & corpus sources ──

export interface CreateCorpusSourceInput {
	id?: string;
	title: string;
	format: CorpusSource["format"];
	storageKind: CorpusSource["storageKind"];
	blobId?: string | null;
	localPath?: string | null;
	sourceUrl?: string | null;
	canonicalUrl?: string | null;
	fileSizeBytes: number;
	fileMtimeMs?: number | null;
	contentFp?: string | null;
	notesSourceId?: string | null;
	outline?: CorpusSource["outline"];
	pageCount?: number | null;
	extractedMarkdown?: string | null;
	sourceMeta?: CorpusSource["sourceMeta"];
}

export interface UpsertDraftUnitInput {
	id?: string;
	slug: string;
	title: string;
	summary: string;
	milestoneId: string | null;
	orderIndex: number;
	prereqIds: readonly string[];
	objectives: readonly CurriculumObjective[];
	skyNodeIds?: readonly string[];
	sourceAnchors?: readonly import("./contracts/curriculum.ts").CurriculumSourceAnchor[];
	pedagogicalSpine?: CurriculumPedagogicalSpine;
	problems?: readonly CurriculumProblem[];
}

export interface CommitPatchProblemMutation {
	readonly unitId: string;
	readonly upsert?: readonly CurriculumProblem[];
	readonly replaceAll?: boolean;
	readonly removeProblemIds?: readonly string[];
}

export interface CurriculumStore {
	listCurricula(): CurriculumSummary[];
	getCurriculum(id: string): CurriculumRecord | null;
	getCurriculumSnapshot(id: string): CurriculumSnapshot | null;
	getCurriculumByArchitectChatId(chatId: string): CurriculumRecord | null;
	getUnit(curriculumId: string, unitId: string): CurriculumUnit | null;
	getUnitSessionByChatId(chatId: string): CurriculumUnitSessionLink | null;
	listRevisions(curriculumId: string): CurriculumRevision[];
	createCurriculum(input: { title: string; goal?: string; architectChatId: string }): CurriculumRecord;
	updateCurriculumMeta(
		id: string,
		patch: { title?: string; goal?: string; status?: CurriculumStatus },
		options?: { lockTitle?: boolean },
	): CurriculumRecord | null;
	isTitleUserLocked?(curriculumId: string): boolean;
	replaceDraftStructure(
		id: string,
		input: {
			title?: string;
			goal?: string;
			milestones: readonly CurriculumMilestone[];
			units: readonly UpsertDraftUnitInput[];
		},
	): CurriculumSnapshot | null;
	activateCurriculum(id: string, summary: string): CurriculumSnapshot | null;
	setPendingPatch(id: string, patch: CurriculumPendingPatch | null): CurriculumRecord | null;
	commitAppliedPatch(
		id: string,
		input: {
			expectedRevision: number;
			summary: string;
			milestones: readonly CurriculumMilestone[];
			units: readonly CurriculumUnit[];
			problemMutations?: readonly CommitPatchProblemMutation[];
		},
	): CurriculumSnapshot | null;
	updateUnitProgress(
		curriculumId: string,
		unitId: string,
		patch: {
			status?: UnitStatus;
			objectives?: readonly CurriculumObjective[];
			skyNodeIds?: readonly string[];
			learnerNotes?: string;
			revisitDueAt?: string | null;
			revisitStage?: number;
			revisitFlaggedReason?: string | null;
			resetAtMs?: number | null;
			skipValidAfterMs?: number | null;
			manualStatusFloor?: "explored" | null;
			sourceAnchors?: readonly import("./contracts/curriculum.ts").CurriculumSourceAnchor[];
			diagnosticState?: import("./contracts/curriculum.ts").CurriculumUnitDiagnosticState;
		},
	): CurriculumUnit | null;
	linkUnitSession(input: {
		curriculumId: string;
		unitId: string;
		chatId: string;
		role: CurriculumSessionRole;
		problemId?: string | null;
	}): CurriculumUnitSessionLink;
	findCorpusSourceByFingerprint(contentFp: string): CorpusSource | null;
	findCorpusSourceByCanonicalUrl(canonicalUrl: string): CorpusSource | null;
	getCorpusSource(sourceId: string): CorpusSource | null;
	countCurriculaUsingSource?(sourceId: string): number;
	createCorpusSource(input: CreateCorpusSourceInput): CorpusSource;
	updateCorpusSourceLocation(
		sourceId: string,
		patch: {
			title?: string;
			localPath?: string | null;
			fileSizeBytes?: number;
			fileMtimeMs?: number | null;
			contentFp?: string | null;
			notesSourceId?: string | null;
			outline?: CorpusSource["outline"];
			pageCount?: number | null;
			extractedMarkdown?: string | null;
			sourceMeta?: CorpusSource["sourceMeta"];
		},
	): CorpusSource | null;
	replaceCurriculumSourceLink?(
		curriculumId: string,
		oldSourceId: string,
		newSourceInput: CreateCorpusSourceInput,
	): CurriculumSourceAttachment | null;
	attachSource(
		curriculumId: string,
		corpusSourceId: string,
		contextMode?: CurriculumSourceContextMode,
	): CurriculumSourceAttachment | null;
	updateSourceContextMode(
		curriculumId: string,
		corpusSourceId: string,
		contextMode: CurriculumSourceContextMode,
	): CurriculumSourceAttachment | null;
	detachSource(curriculumId: string, corpusSourceId: string): { detached: boolean; deletedCorpusSource: boolean };
	listLinkedSessions?(curriculumId: string): CurriculumUnitSessionLink[];
	deleteCurriculum(id: string): { deleted: boolean; architectChatId?: string };
	removeSkyNodesFromAllUnits?(deadNodeIds: ReadonlySet<string>): string[];
	remapSkyNodeAcrossAllUnits?(sourceNodeId: string, targetNodeId: string): string[];
}

