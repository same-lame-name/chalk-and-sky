/**
 * Compatibility re-export barrel for the decomposed room session state machine
 * (`components/room/session-types.ts`, `session-wire.ts`, `session-model.ts`).
 */
export {
	absorbed,
	pendingCallTool,
	sseEvents,
	TURN_POLL_MS,
	TURN_WAIT_MAX_MS,
	visibleQueuedSteers,
	type PendingSubmissionPreview,
	type PluginProblemAvailability,
	type PluginProblemDraft,
	type PluginQuestionAvailability,
	type PluginQuestionDraft,
	type SessionModelDeps,
	type SessionModelOptions,
	type SessionRecordReadOptions,
	type SessionRecordSnapshot,
	type SessionState,
	type SessionStatus,
	type SteerQueueItem,
} from "./room/session-types.ts";
export { SessionModel } from "./room/session-model.ts";
