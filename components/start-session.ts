import {
	composeTurnWithAttachments,
	sessionModeSupportsSkyPicks,
	type ChatKind,
	type StagedAttachment,
	type StagedImageData,
} from "@/src/core";
import { clearOpeningPrompt, OPENING_PROMPT_FAILURE, stashOpeningPrompt } from "./opening-prompt";
import { formatAttachmentPersistError, persistChatDocuments } from "./platform/start-curriculum";

export interface SessionPick {
	id: string;
	name: string;
	statement: string;
}

export interface SessionCreation {
	title: string;
	/** Optional explicit opening user message. Defaults to `title` when omitted. */
	openingPrompt?: string;
	/** Optional raw learner text prior to attachment composition (used to re-compose compact indexed stubs). */
	rawText?: string;
	/** Optional staged attachments to index into `corpus_sources` + `chat_sources` right after chat creation. */
	readyAttachments?: readonly StagedAttachment[];
	images?: readonly StagedImageData[];
	kind?: ChatKind;
	graphContext?: { propositions: readonly SessionPick[] };
}

export interface ResolvedSessionStart {
	/** Sent to POST /api/chats as `title` (also truncated server-side by titleFromPrompt). */
	title: string;
	/** Stashed via stashOpeningPrompt and sent as the learner's first message on /chat/<id>. */
	openingPrompt: string;
	/** Included on POST /api/chats only when non-empty and mode supports Sky picks. */
	graphContext?: { propositions: readonly SessionPick[] };
}

/**
 * Resolve a new-session start across all 3 launch paths:
 *  1. Picked Sky nodes + custom text/speech
 *  2. Picked Sky nodes only (empty text — synthesizes title + natural opening prompt)
 *  3. Ad-hoc text/speech only (zero picks — omits graphContext)
 * Returns null when neither text nor eligible picks exist (e.g. a mode without Sky picks and empty text).
 */
export function resolveSessionStart(input: {
	text: string;
	mode?: ChatKind;
	picks?: readonly SessionPick[];
	attachmentNames?: readonly string[];
}): ResolvedSessionStart | null {
	const trimmed = input.text.trim();
	const activePicks = !sessionModeSupportsSkyPicks(input.mode)
		? []
		: (input.picks ?? []).filter((p) => p.id.trim().length > 0);
	const attachmentNames = (input.attachmentNames ?? []).filter((n) => n.trim().length > 0);

	if (trimmed.length === 0 && activePicks.length === 0 && attachmentNames.length === 0) return null;

	if (trimmed.length > 0) {
		return {
			title: trimmed,
			openingPrompt: trimmed,
			...(activePicks.length > 0 ? { graphContext: { propositions: activePicks } } : {}),
		};
	}

	if (activePicks.length === 0 && attachmentNames.length > 0) {
		const firstDoc = attachmentNames[0]!;
		return {
			title: attachmentNames.length === 1 ? firstDoc : `${firstDoc} (+${attachmentNames.length - 1})`,
			openingPrompt: "Take a look at what I brought.",
		};
	}

	const first = activePicks[0]!.name.trim() || "Selected ideas";
	const second = activePicks[1]?.name.trim() || "";
	const title =
		activePicks.length === 1
			? first
			: activePicks.length === 2
				? second
					? `${first} & ${second}`
					: `${first} (+1 more)`
				: `${first} (+${activePicks.length - 1} more)`;

	const verb = input.mode === "practice" ? "practise" : "explore";
	const openingPrompt =
		activePicks.length === 1
			? `Let's ${verb} ${first}.`
			: activePicks.length === 2 && second
				? `Let's ${verb} ${first} and ${second}.`
				: `Let's ${verb} these ${activePicks.length} ideas from my sky.`;

	return {
		title,
		openingPrompt,
		graphContext: { propositions: activePicks },
	};
}

/** Per source-composer instance. Retain a successful creation if storage
 * fails, so an unchanged retry does not create another empty session.
 * Changed text/context/settings is a different start, not a stale title.
 */
export class SessionStarter {
	private created?: { identity: string; id: string };

	async start(body: SessionCreation, fetchLike: typeof fetch, settingsIdentity?: string): Promise<string> {
		const { openingPrompt, rawText, readyAttachments, images, ...requestBody } = body;
		const hasDocs = Boolean(readyAttachments?.some((item) => item.kind !== "image" && item.status === "ready"));
		const identity = JSON.stringify([
			{
				...requestBody,
				openingPrompt,
				imageCount: images?.length ?? 0,
				docIds: readyAttachments?.map((a) => a.id) ?? [],
			},
			settingsIdentity,
		]);
		let effectiveOpeningPrompt = openingPrompt ?? body.title;
		if (this.created?.identity !== identity) {
			if (this.created) clearOpeningPrompt(this.created.id);
			this.created = undefined;
			const res = await fetchLike("/api/chats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(requestBody),
			});
			if (!res.ok) throw new Error(OPENING_PROMPT_FAILURE);
			const result = await res.json() as { id?: unknown };
			if (typeof result.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(result.id)) throw new Error(OPENING_PROMPT_FAILURE);
			if (hasDocs && readyAttachments) {
				const persisted = await persistChatDocuments(result.id, readyAttachments, fetchLike);
				if (persisted.failed.length > 0) {
					await fetchLike(`/api/chats/${encodeURIComponent(result.id)}`, { method: "DELETE" }).catch(() => {});
					throw new Error(formatAttachmentPersistError(persisted.failed));
				}
				const recomposed = composeTurnWithAttachments(rawText ?? "", persisted.indexedItems);
				if (recomposed.text.trim()) {
					effectiveOpeningPrompt = recomposed.text.trim();
				}
			}
			this.created = { identity, id: result.id };
		}
		if (!stashOpeningPrompt(this.created.id, effectiveOpeningPrompt, false, images)) throw new Error(OPENING_PROMPT_FAILURE);
		return `/chat/${this.created.id}`;
	}
}
