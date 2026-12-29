import type { TurnActivityEvent } from "../../core/events.ts";
import { safeBasename } from "../../core/teacher-activity.ts";
import { isLearnharnessMcpToolName, normalizeAcpToolName } from "./permissions.ts";

export interface AcpToolActivityTracker {
	bridgedIds: Set<string>;
	meta: Map<string, { kind: string; name?: string; path?: string }>;
}

export function createAcpToolActivityTracker(): AcpToolActivityTracker {
	return { bridgedIds: new Set(), meta: new Map() };
}

const ACP_ACTIVITY_PATH_KEYS = [
	"AbsolutePath",
	"absolutePath",
	"TargetFile",
	"targetFile",
	"DirectoryPath",
	"directoryPath",
	"SearchPath",
	"searchPath",
	"path",
	"file_path",
	"File",
	"file",
] as const;

function extractSafeAcpPath(update: Record<string, unknown>): string | undefined {
	if (Array.isArray(update.locations)) {
		for (const loc of update.locations as Array<{ path?: unknown }>) {
			const base = safeBasename(loc?.path);
			if (base) return base;
		}
	}
	const rawInput = update.rawInput ?? update.args;
	if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
		const rec = rawInput as Record<string, unknown>;
		for (const key of ACP_ACTIVITY_PATH_KEYS) {
			const base = safeBasename(rec[key]);
			if (base) return base;
		}
	}
	return undefined;
}

/**
 * Translate a raw ACP `session/update` (`tool_call` / `tool_call_update`) into
 * a safe ephemeral `TurnActivityEvent` for non-bridged native tools.
 * Bridged LearnHarness MCP tools return null (already streamed via Pi).
 */
export function extractAcpToolActivity(
	chatId: string,
	update: unknown,
	bridgedToolNames: ReadonlySet<string>,
	tracker: AcpToolActivityTracker,
): TurnActivityEvent | null {
	if (!chatId || !update || typeof update !== "object") return null;
	const u = update as Record<string, unknown>;
	const rawId = typeof u.toolCallId === "string" ? u.toolCallId : typeof u.id === "string" ? u.id : "";
	const id = rawId.trim();
	if (!id) return null;
	if (tracker.bridgedIds.has(id)) return null;

	const rawName = (typeof u.name === "string" ? u.name : typeof u.toolName === "string" ? u.toolName : "").trim();
	const rawTitle = typeof u.title === "string" ? u.title.trim() : "";
	const normalized = rawName ? normalizeAcpToolName(rawName) : "";
	const isBridged =
		(Boolean(rawName) &&
			(bridgedToolNames.has(rawName) ||
				isLearnharnessMcpToolName(rawName) ||
				(normalized !== "" && bridgedToolNames.has(normalized) && isLearnharnessMcpToolName(rawName)))) ||
		(Boolean(rawTitle) && isLearnharnessMcpToolName(rawTitle));
	if (isBridged) {
		tracker.bridgedIds.add(id);
		tracker.meta.delete(id);
		return null;
	}

	const prev = tracker.meta.get(id);
	const rawKind = typeof u.kind === "string" && u.kind.trim() ? u.kind.trim().toLowerCase() : "";
	const kind = rawKind || prev?.kind || "other";
	const name = normalized || prev?.name;
	const path = extractSafeAcpPath(u) ?? prev?.path;

	const rawStatus = typeof u.status === "string" ? u.status.trim().toLowerCase() : "";
	const status: TurnActivityEvent["status"] =
		rawStatus === "completed" || rawStatus === "done"
			? "done"
			: rawStatus === "failed" || rawStatus === "error" || rawStatus === "cancelled"
				? "error"
				: "running";

	if (status === "running") {
		tracker.meta.set(id, { kind, ...(name ? { name } : {}), ...(path ? { path } : {}) });
	} else {
		tracker.meta.delete(id);
	}

	return {
		chatId,
		id,
		kind,
		...(name ? { name } : {}),
		...(path ? { path } : {}),
		status,
	};
}
