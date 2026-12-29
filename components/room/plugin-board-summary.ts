import type { MarkKind } from "@/components/teacher-mark";

export interface PluginOutcomeVerdict {
	readonly status: "passed" | "failed" | "error";
	readonly markKind: MarkKind;
	readonly label: string;
	readonly toneClass: string;
}

/**
 * Extract a displayable language label from a plugin question/problem payload
 * without coupling the host to any specific plugin ID.
 */
export function extractPayloadLanguage(payload: unknown): string | undefined {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
	const raw = (payload as Record<string, unknown>).language;
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Derive a Board-native TeacherMark + verdict label from a structured plugin
 * grading or processing outcome (`{ result: { status } }` or `{ error }`).
 * Returns null for plugins whose outcomes don't carry a pass/fail/error status.
 */
export function extractOutcomeVerdict(outcome: unknown): PluginOutcomeVerdict | null {
	if (!outcome || typeof outcome !== "object" || Array.isArray(outcome)) return null;
	const record = outcome as Record<string, unknown>;
	if (typeof record.error === "string") {
		return {
			status: "error",
			markKind: "set-aside",
			label: "Could not run tests",
			toneClass: "text-[var(--dust)]",
		};
	}
	const result = record.result;
	if (!result || typeof result !== "object" || Array.isArray(result)) return null;
	const status = (result as Record<string, unknown>).status;
	if (status === "passed") {
		return {
			status: "passed",
			markKind: "tick",
			label: "Tests passed",
			toneClass: "text-[var(--tick)]",
		};
	}
	if (status === "failed") {
		return {
			status: "failed",
			markKind: "not-yet",
			label: "Tests failed",
			toneClass: "text-[var(--miss)]",
		};
	}
	if (status === "error") {
		return {
			status: "error",
			markKind: "set-aside",
			label: "Could not run tests",
			toneClass: "text-[var(--dust)]",
		};
	}
	return null;
}

const NUDGE_PRESET = "can i have a gentle nudge on how to start?";
const NOT_SURE_PRESET = "i'm not sure yet — can we take a step back or try a simpler angle?";

/**
 * Classify a learner's practice-thinking note so the Board displays unmistakable
 * Student voice attribution (`you · asked for a nudge`, `you · not sure yet`,
 * or `you · your thinking so far`).
 */
export function classifyPracticeThinkingLabel(text: string): string {
	const normalized = text.trim().toLowerCase();
	if (normalized === NUDGE_PRESET) return "you · asked for a nudge";
	if (normalized === NOT_SURE_PRESET) return "you · not sure yet";
	return "you · your thinking so far";
}
