/**
 * Curriculum domain contracts (`Stage B-1`, `workbench.db v5`).
 * Pure browser-safe types — zero Node/IO imports.
 */

export type CurriculumStatus = "draft" | "active" | "completed" | "archived";

export type UnitStatus =
	| "not_started"
	| "partial"
	| "in_progress"
	| "explored"
	| "solid"
	| "skipped_verified"
	| "bypassed";

export type ObjectiveStatus = "unassessed" | "demonstrated" | "gap";

export type CurriculumSessionRole = "lesson" | "practice" | "skip_challenge";

export type CorpusSourceFormat = "pdf" | "docx" | "epub" | "markdown" | "html" | "text" | "url" | "folder";

export type CorpusSourceStorageKind = "blob" | "local_path" | "local_folder" | "url";

export type CurriculumSourceContextMode = "off" | "summary" | "full";

export interface CorpusSourceFileEntry {
	readonly relPath: string;
	readonly format: Exclude<CorpusSourceFormat, "folder">;
	readonly sizeBytes: number;
	readonly mtimeMs?: number;
	readonly contentSha256?: string;
	readonly pageCount?: number | null;
	readonly visualOnly?: boolean;
	readonly chunkCount?: number;
}

export interface CorpusSourceMeta {
	readonly visualOnly?: boolean;
	readonly fileCount?: number;
	readonly skippedFileCount?: number;
	readonly fileManifest?: readonly CorpusSourceFileEntry[];
	readonly indexedPageCount?: number;
	readonly truncatedExtraction?: boolean;
	readonly imageOnlyPages?: readonly number[];
	readonly imageOnlyPageCount?: number;
	readonly transcribedPageCount?: number;
	/** Origin job metadata when auto-indexed from a Research or PDF subagent brief (WS-6 P-29). */
	readonly originJobId?: string;
	readonly originJobKind?: "research" | "pdf";
}

export type CurriculumSourceAnchorKind = "exposition" | "worked-example" | "problem-set" | "reference";

export interface CurriculumSourceAnchor {
	readonly sourceId: string;
	readonly filePath?: string;
	readonly sectionId?: string;
	readonly pageStart?: number;
	readonly pageEnd?: number;
	readonly chunkStart?: number;
	readonly chunkEnd?: number;
	readonly lineStart?: number;
	readonly lineEnd?: number;
	readonly section?: string;
	readonly kind?: CurriculumSourceAnchorKind;
	readonly note?: string;
}

export interface CurriculumPedagogicalSpine {
	readonly authorLens?: string;
	readonly keyDerivations?: readonly string[];
	readonly commonPitfalls?: readonly string[];
	readonly notationConventions?: string;
	readonly teachingNotes?: string;
}

export type CurriculumProblemKind = "problem" | "worked-example" | "mcq" | "exercise" | "puzzle";
export type CurriculumProblemDifficulty = "warm" | "core" | "stretch";
export type CurriculumProblemUsageHint = "lesson" | "practice" | "either";
export type CurriculumProblemMode = "recall" | "discrimination" | "composition";

export interface CurriculumProblem {
	readonly id: string;
	readonly curriculumId: string;
	readonly unitId: string;
	readonly origin: "banked" | "generated-drill";
	readonly kind: CurriculumProblemKind;
	readonly label: string;
	readonly title: string;
	readonly statement: string;
	readonly mode: CurriculumProblemMode;
	readonly difficulty: CurriculumProblemDifficulty | null;
	readonly usageHint: CurriculumProblemUsageHint;
	readonly modelSolution: string;
	readonly sourceId: string | null;
	readonly corpusProblemId: string | null;
	readonly sourceAnchor?: CurriculumSourceAnchor;
	readonly objectiveIds: readonly string[];
	readonly orderIndex: number;
	readonly usedInLesson: boolean;
	readonly attemptsCount: number;
	readonly solvedCleanCount: number;
	readonly lastOutcome: string | null;
	readonly lastRung: string | null;
	readonly lastMissClass: string | null;
	readonly lastAttemptedAt: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

/** Architect draft / patch problem binding entry (either by `corpusProblemId` ref or inline). */
export interface CurriculumProblemInput {
	readonly id?: string;
	readonly corpusProblemId?: string;
	readonly label?: string;
	readonly title?: string;
	readonly statement?: string;
	readonly kind?: CurriculumProblemKind;
	readonly mode?: CurriculumProblemMode;
	readonly difficulty?: CurriculumProblemDifficulty;
	readonly usageHint?: CurriculumProblemUsageHint;
	readonly modelSolution?: string;
	readonly objectiveIds?: readonly string[];
	readonly objectiveIndices?: readonly number[];
	readonly sourceAnchor?: CurriculumSourceAnchor;
}

// ─── Compiled Corpus Structure, Dossiers, Extracted Problems & Vision Cache ─

export type CorpusSectionKind =
	| "chapter"
	| "section"
	| "file"
	| "problem-file"
	| "problem-set"
	| "frontmatter";

export interface CorpusSectionNotes {
	readonly keyConcepts?: readonly string[];
	readonly keyDerivations?: readonly string[];
	readonly pitfalls?: readonly string[];
	readonly authorLensNote?: string;
}

export interface CorpusSection {
	readonly id: string;
	readonly corpusSourceId: string;
	readonly sectionId: string;
	readonly parentSectionId: string | null;
	readonly orderIndex: number;
	readonly depth: number;
	readonly title: string;
	readonly sectionKind: CorpusSectionKind;
	readonly filePath: string | null;
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly chunkStart: number;
	readonly chunkEnd: number;
	readonly tokenEstimate: number;
	readonly detectedProblemCount: number;
	readonly summary: string | null;
	readonly notes: CorpusSectionNotes;
}

export type CorpusCompileStatus = "not_needed" | "pending" | "running" | "ready" | "partial" | "failed";

export interface CorpusSourceDossier {
	readonly corpusSourceId: string;
	readonly contentFp: string;
	readonly compilerVersion: number;
	readonly compileStatus: CorpusCompileStatus;
	readonly compileError: string | null;
	readonly modelId: string | null;
	readonly pedagogicalVoice: string;
	readonly overallArc: string;
	readonly notationConventions: string;
	readonly windowsTotal: number;
	readonly windowsDone: number;
	readonly extractedProblemCount: number;
	readonly usageJson: string | null;
	readonly compiledAt: string | null;
	readonly updatedAt: string;
}

export interface CorpusExtractedProblem {
	readonly id: string;
	readonly corpusSourceId: string;
	readonly sectionId: string | null;
	readonly orderIndex: number;
	readonly kind: CurriculumProblemKind;
	readonly label: string;
	readonly title: string;
	readonly gist: string;
	readonly fullStatement: string | null;
	readonly hasWorkedSolution: boolean;
	readonly difficultyHint: CurriculumProblemDifficulty | null;
	readonly filePath: string | null;
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly chunkStart: number | null;
	readonly chunkEnd: number | null;
	readonly createdAt: string;
}

export interface CorpusVisionPage {
	readonly corpusSourceId: string;
	readonly filePath: string;
	readonly pageNumber: number;
	readonly pageRenderSha256: string;
	readonly visionModelId: string;
	readonly markdownText: string;
	readonly hasDiagrams: boolean;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface CurriculumUnitDiagnosticState {
	readonly misconceptions?: readonly string[];
	readonly weakObjectiveIds?: readonly string[];
	readonly lastOutcome?: string;
	readonly lastAssessedAt?: string;
}

export interface CurriculumObjective {
	readonly id: string;
	readonly text: string;
	readonly status: ObjectiveStatus;
	readonly evidence?: string;
	readonly evidenceRefs?: readonly string[];
	readonly misconception?: string;
	readonly lastAssessedAt?: string;
}

export interface CurriculumMilestone {
	readonly id: string;
	readonly title: string;
	readonly summary?: string;
	readonly orderIndex: number;
}

export interface CurriculumOutlineHeading {
	readonly title: string;
	readonly page?: number;
	readonly level: number;
}

export interface CorpusSource {
	readonly id: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly storageKind: CorpusSourceStorageKind;
	readonly blobId?: string | null;
	readonly localPath?: string | null;
	readonly sourceUrl?: string | null;
	readonly canonicalUrl?: string | null;
	readonly fileSizeBytes: number;
	readonly fileMtimeMs?: number | null;
	readonly contentFp?: string | null;
	readonly notesSourceId?: string | null;
	readonly outline: readonly CurriculumOutlineHeading[];
	readonly pageCount?: number | null;
	readonly extractedMarkdown?: string | null;
	readonly sourceMeta?: CorpusSourceMeta;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface CorpusSourceDossierSummary {
	readonly compileStatus: CorpusCompileStatus;
	readonly windowsTotal: number;
	readonly windowsDone: number;
	readonly extractedProblemCount: number;
	readonly transcribedPageCount: number;
	readonly compileError?: string | null;
}

export interface CurriculumSourceAttachment {
	readonly curriculumId: string;
	readonly corpusSourceId: string;
	readonly contextMode: CurriculumSourceContextMode;
	readonly addedAt: string;
	readonly source: CorpusSource;
	/** Desktop local_path availability check computed on read (true for blob/url). */
	readonly pathMissing?: boolean;
	/** Total number of curricula currently referencing this corpus source. */
	readonly sharedCurriculumCount?: number;
	/** Compiled dossier & vision telemetry joined from SQLite v12 tables. */
	readonly dossier?: CorpusSourceDossierSummary;
}

export interface CurriculumUnitSessionLink {
	readonly curriculumId: string;
	readonly unitId: string;
	readonly chatId: string;
	readonly role: CurriculumSessionRole;
	readonly problemId?: string | null;
	readonly createdAt: string;
	readonly chatTitle?: string;
	readonly chatUpdatedAt?: string;
	readonly planComplete?: boolean;
	readonly practiceSummary?: {
		readonly concludedCount: number;
		readonly cleanCount: number;
		readonly ended: boolean;
	};
}

export interface CurriculumUnit {
	readonly id: string;
	readonly curriculumId: string;
	readonly slug: string;
	readonly title: string;
	readonly summary: string;
	readonly milestoneId: string | null;
	readonly orderIndex: number;
	readonly prereqIds: readonly string[];
	readonly objectives: readonly CurriculumObjective[];
	readonly status: UnitStatus;
	readonly skyNodeIds: readonly string[];
	readonly revisitDueAt: string | null;
	readonly revisitStage: number;
	readonly revisitFlaggedReason: string | null;
	readonly learnerNotes: string;
	readonly resetAtMs?: number | null;
	readonly skipValidAfterMs?: number | null;
	readonly manualStatusFloor?: "explored" | null;
	readonly sourceAnchors?: readonly CurriculumSourceAnchor[];
	readonly diagnosticState?: CurriculumUnitDiagnosticState;
	readonly pedagogicalSpine?: CurriculumPedagogicalSpine;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface CurriculumObjectiveEditOp {
	readonly action: "reword" | "add" | "remove";
	/** Required for "reword" and "remove": exact existing objective id (e.g. "obj_newtons-laws_1"). */
	readonly objectiveId?: string;
	/** Required for "reword" and "add": concrete verifiable objective text. */
	readonly text?: string;
}

export type CurriculumPatchOp =
	| {
			readonly op: "add_unit";
			readonly slug: string;
			readonly title: string;
			readonly summary?: string;
			readonly milestoneId?: string | null;
			readonly orderIndex?: number;
			readonly prereqSlugs?: readonly string[];
			readonly objectives: readonly string[];
			readonly sourceAnchors?: readonly CurriculumSourceAnchor[];
			readonly pedagogicalSpine?: CurriculumPedagogicalSpine;
			readonly problems?: readonly CurriculumProblemInput[];
			readonly skyNodeIds?: readonly string[];
	  }
	| {
			readonly op: "update_unit";
			readonly slug: string;
			readonly title?: string;
			readonly summary?: string;
			readonly milestoneId?: string | null;
			readonly objectives?: readonly string[];
			readonly objectiveEdits?: readonly CurriculumObjectiveEditOp[];
			readonly sourceAnchors?: readonly CurriculumSourceAnchor[];
			readonly pedagogicalSpine?: CurriculumPedagogicalSpine;
			readonly skyNodeIds?: readonly string[];
	  }
	| {
			readonly op: "upsert_unit_problems";
			readonly slug: string;
			readonly problems: readonly CurriculumProblemInput[];
			readonly replaceAll?: boolean;
	  }
	| {
			readonly op: "remove_unit_problems";
			readonly slug: string;
			readonly problemIds: readonly string[];
	  }
	| {
			readonly op: "remove_unit";
			readonly slug: string;
	  }
	| {
			readonly op: "set_prereqs";
			readonly slug: string;
			readonly prereqSlugs: readonly string[];
	  }
	| {
			readonly op: "reorder_units";
			readonly orderedSlugs: readonly string[];
	  }
	| {
			readonly op: "upsert_milestone";
			readonly id: string;
			readonly title: string;
			readonly summary?: string;
			readonly orderIndex?: number;
	  }
	| {
			readonly op: "remove_milestone";
			readonly id: string;
	  };

export interface CurriculumPatchDiffPreview {
	readonly addedUnitSlugs: readonly string[];
	readonly updatedUnitSlugs: readonly string[];
	readonly removedUnitSlugs: readonly string[];
	readonly edgesChanged: boolean;
	/** Units honestly demoted from `solid`/`skipped_verified` because new unassessed objectives were added. */
	readonly demotedUnitSlugs?: readonly string[];
}

export interface CurriculumPendingPatch {
	readonly baseRevision: number;
	readonly summary: string;
	readonly proposedAt: string;
	readonly operations: readonly CurriculumPatchOp[];
	readonly diffPreview: CurriculumPatchDiffPreview;
}

export interface CurriculumRevision {
	readonly id: string;
	readonly curriculumId: string;
	readonly revision: number;
	readonly summary: string;
	readonly snapshot: {
		readonly title: string;
		readonly goal: string;
		readonly milestones: readonly CurriculumMilestone[];
		readonly units: ReadonlyArray<{
			readonly id: string;
			readonly slug: string;
			readonly title: string;
			readonly summary: string;
			readonly milestoneId: string | null;
			readonly orderIndex: number;
			readonly prereqIds: readonly string[];
			readonly objectives: ReadonlyArray<{ readonly id: string; readonly text: string }>;
			readonly pedagogicalSpine?: CurriculumPedagogicalSpine;
			readonly sourceAnchors?: readonly CurriculumSourceAnchor[];
			readonly problems?: ReadonlyArray<{
				readonly id: string;
				readonly label: string;
				readonly title: string;
				readonly corpusProblemId: string | null;
			}>;
		}>;
	};
	readonly createdAt: string;
}

export interface CurriculumRecord {
	readonly id: string;
	readonly title: string;
	readonly goal: string;
	readonly status: CurriculumStatus;
	readonly architectChatId: string;
	readonly currentRevision: number;
	readonly milestones: readonly CurriculumMilestone[];
	readonly pendingPatch: CurriculumPendingPatch | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface CurriculumSnapshot {
	readonly curriculum: CurriculumRecord;
	readonly units: readonly CurriculumUnit[];
	readonly sessions: readonly CurriculumUnitSessionLink[];
	readonly sources: readonly CurriculumSourceAttachment[];
	readonly upNextUnitIds: readonly string[];
	/** Pre-resolved Sky star titles (`nodeId -> name`) for all `units[].skyNodeIds`, avoiding client N+1 fetches. */
	readonly skyNodeNames?: Readonly<Record<string, string>>;
	/** First-class unit problem inventory keyed by `unitId` (`workbench.db v10`). */
	readonly problemsByUnit?: Readonly<Record<string, readonly CurriculumProblem[]>>;
}

export interface CurriculumSummary {
	readonly id: string;
	readonly title: string;
	readonly goal: string;
	readonly status: CurriculumStatus;
	readonly architectChatId: string;
	readonly currentRevision: number;
	readonly totalUnits: number;
	readonly completedUnits: number;
	readonly exploredUnits: number;
	readonly exploredOnlyUnits: number;
	readonly hasPendingPatch: boolean;
	readonly busy?: boolean;
	readonly nextUnit: { readonly id: string; readonly slug: string; readonly title: string } | null;
	/** Count of steps with a structural prerequisite gap flag (always surfaced regardless of Spaced revisits toggle). */
	readonly flaggedGapCount?: number;
	/** Count of non-gap steps whose timed Cepeda revisit is currently due/overdue (surfaced when Spaced revisits is ON). */
	readonly timedRevisitDueCount?: number;
	/** Earliest revisit candidate (preferring structural gaps, then earliest due timed revisit). */
	readonly nextRevisitUnit?: {
		readonly id: string;
		readonly slug: string;
		readonly title: string;
		readonly dueAt: string | null;
		readonly isStructuralGap: boolean;
	} | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

/** Deletion preflight counts for cascading Curriculum Delete confirmation. */
export interface CurriculumDeletionImpact {
	readonly linkedLessonCount: number;
	readonly linkedPracticeCount: number;
	readonly exclusiveSkyNodeCount: number;
}

/** Lightweight curriculum breadcrumb metadata injected into linked Unit Teach/Practice rooms. */
export interface ChatCurriculumBreadcrumb {
	readonly curriculumId: string;
	readonly curriculumTitle: string;
	readonly unitId: string;
	readonly unitTitle: string;
	readonly unitSummary?: string;
	readonly unitStatus?: UnitStatus;
	readonly role: CurriculumSessionRole;
	readonly objectives?: ReadonlyArray<{
		readonly id: string;
		readonly text: string;
		readonly status: ObjectiveStatus;
	}>;
	readonly prereqTitles?: readonly string[];
	readonly materialCount?: number;
}
