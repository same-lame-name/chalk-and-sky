"use client";

import { stashOpeningPrompt } from "@/components/opening-prompt";
import { getStagedAttachmentFile } from "@/components/use-attachment-draft";
import {
	composeTurnWithAttachments,
	isSupportedDocumentFilename,
	type CurriculumSourceAttachment,
	type StagedAttachment,
	type CurriculumSnapshot,
	type GraphContextPick,
} from "@/src/core";

const UNIT_DRAFT_PREFILL_PREFIX = "lh:draft-prefill:";

export interface PersistDocumentsResult {
	readonly attached: number;
	readonly failed: ReadonlyArray<{ name: string; error: string }>;
	readonly notices: readonly string[];
	readonly indexedItems: readonly StagedAttachment[];
}

/** Format one or more attachment errors into a clear, actionable user message. */
export function formatAttachmentPersistError(
	failed: ReadonlyArray<{ name: string; error: string }>,
): string {
	if (failed.length === 0) return "";
	if (failed.length === 1) {
		const f = failed[0]!;
		return `Could not attach “${f.name}”: ${f.error}`;
	}
	const first = failed[0]!;
	return `Could not attach ${failed.length} materials (e.g., “${first.name}”: ${first.error}).`;
}

function buildCompactMaterialStub(source: CurriculumSourceAttachment["source"]): string {
	const metaBits = [
		source.format.toUpperCase(),
		...(source.pageCount ? [`${source.pageCount} pp.`] : []),
		...(source.sourceMeta?.fileCount
			? [`${source.sourceMeta.fileCount} ${source.sourceMeta.fileCount === 1 ? "file" : "files"}`]
			: []),
		...(source.sourceMeta?.visualOnly ? ["visual-only PDF"] : []),
	].join(", ");
	const outlinePreview = source.outline
		.slice(0, 8)
		.map((h) => `  - ${h.title}${h.page ? ` (p. ${h.page})` : ""}`)
		.join("\n");
	const accessHint = source.sourceMeta?.visualOnly
		? `Visual-only PDF — inspect pages with read_material(sourceId="${source.id}", action="inspect_page", page=N) or pdf(sourceId="${source.id}", question="...").`
		: `Indexed in Materials — search or read with read_material(sourceId="${source.id}", action="search"|"read"${source.format === "pdf" || source.format === "folder" ? '|"inspect_page"' : ""}).`;
	return [
		`[Attached material: "${source.title}" (${metaBits}, sourceId: ${source.id})]`,
		accessHint,
		...(outlinePreview ? [`Outline preview:\n${outlinePreview}`] : []),
	].join("\n");
}

/** Store a non-auto-submitted draft opening prompt for a freshly launched Unit sitting. */
export function stashUnitDraftPrefill(chatId: string, prompt: string): void {
	if (typeof window === "undefined" || !chatId || !prompt.trim()) return;
	try {
		window.sessionStorage.setItem(`${UNIT_DRAFT_PREFILL_PREFIX}${chatId}`, prompt);
	} catch {
		// Private browsing / quota errors are non-fatal.
	}
}

/** Consume and return any stashed draft opening prompt for a chat room. */
export function takeUnitDraftPrefill(chatId: string): string | null {
	if (typeof window === "undefined" || !chatId) return null;
	const key = `${UNIT_DRAFT_PREFILL_PREFIX}${chatId}`;
	try {
		const raw = window.sessionStorage.getItem(key);
		if (raw !== null) window.sessionStorage.removeItem(key);
		return raw;
	} catch {
		return null;
	}
}

function deriveCurriculumTitle(text: string, attachmentNames: readonly string[], picks: readonly GraphContextPick[]): string {
	const cleaned = text
		.replace(/\s+/g, " ")
		.replace(/^["'`“”]+|["'`“”]+$/g, "")
		.trim();
	if (cleaned) {
		return cleaned.length > 72 ? `${cleaned.slice(0, 71).trimEnd()}…` : cleaned;
	}
	if (attachmentNames.length > 0) {
		const first = attachmentNames[0]!.replace(/\.[^.]+$/, "").trim();
		if (first) return first.length > 72 ? `${first.slice(0, 71).trimEnd()}…` : first;
	}
	if (picks.length > 0) {
		const first = picks[0]!.name.trim();
		if (first) return first.length > 72 ? `${first.slice(0, 71).trimEnd()}…` : first;
	}
	return "New curriculum";
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
	const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
	if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
	return fallback;
}

/**
 * Persist every document/folder attachment (Desktop `localPath` OR Browser `File` / extracted text)
 * into `corpus_sources` for `curriculumId`. Strictly verifies `res.ok` (zero silent drops) and
 * returns compact indexed stubs for Turn 1 / Discuss composition.
 */
export async function persistCurriculumDocuments(
	curriculumId: string,
	items: readonly StagedAttachment[],
	fetchLike: typeof fetch = fetch,
): Promise<PersistDocumentsResult> {
	const indexedById = new Map<string, StagedAttachment>();
	const failed: Array<{ name: string; error: string }> = [];
	const notices: string[] = [];
	let attached = 0;

	const docs = items.filter((item) => item.kind !== "image" && item.status === "ready");
	if (docs.length === 0) {
		return { attached: 0, failed: [], notices: [], indexedItems: items };
	}

	await Promise.all(
		docs.map(async (doc) => {
			try {
				let res: Response | null = null;
				if (doc.localPath) {
					res = await fetchLike(`/api/curricula/${encodeURIComponent(curriculumId)}/sources`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ localPath: doc.localPath, contextMode: "summary" }),
					});
				} else {
					const rawFile = getStagedAttachmentFile(doc.id);
					if (rawFile) {
						const form = new FormData();
						form.append("file", rawFile, rawFile.name || doc.name);
						form.append("contextMode", "summary");
						res = await fetchLike(`/api/curricula/${encodeURIComponent(curriculumId)}/sources`, {
							method: "POST",
							body: form,
						});
					} else if (doc.extractedText) {
						const safeName = /\.(?:md|markdown|txt|html|htm)$/i.test(doc.name)
							? doc.name
							: `${doc.name.replace(/\.[^.]+$/, "") || "material"}.md`;
						const blob = new Blob([doc.extractedText], { type: "text/markdown" });
						const form = new FormData();
						form.append("file", blob, safeName);
						form.append("contextMode", "summary");
						res = await fetchLike(`/api/curricula/${encodeURIComponent(curriculumId)}/sources`, {
							method: "POST",
							body: form,
						});
					} else {
						failed.push({ name: doc.name, error: "File data was unavailable." });
						return;
					}
				}

				if (!res.ok) {
					const error = await parseErrorMessage(res, `HTTP ${res.status}`);
					failed.push({ name: doc.name, error });
					return;
				}
				const payload = (await res.json().catch(() => null)) as {
					attachment?: CurriculumSourceAttachment;
				} | null;
				attached++;
				const src = payload?.attachment?.source;
				if (src) {
					if (src.sourceMeta?.visualOnly) {
						notices.push(`“${src.title}” is an image-only PDF — pages will be read visually.`);
					}
					if (src.sourceMeta?.skippedFileCount && src.sourceMeta.skippedFileCount > 0) {
						const n = src.sourceMeta.skippedFileCount;
						notices.push(`“${src.title}”: skipped ${n} ${n === 1 ? "file" : "files"} (cap or unreadable).`);
					}
					indexedById.set(doc.id, {
						...doc,
						sourceId: src.id,
						extractedText: buildCompactMaterialStub(src),
					});
				}
			} catch (err) {
				failed.push({
					name: doc.name,
					error: err instanceof Error ? err.message : "Could not attach material.",
				});
			}
		}),
	);

	return {
		attached,
		failed,
		notices,
		indexedItems: items.map((item) => indexedById.get(item.id) ?? item),
	};
}

/**
 * Persist any unindexed document/folder attachments into `corpus_sources` + `chat_sources`
 * via `POST /api/chats/[id]/sources` so standalone Lessons, Practice, and Plugin Modes share
 * the exact same Single Attachment Invariant as Curricula.
 */
export async function persistChatDocuments(
	chatId: string,
	items: readonly StagedAttachment[],
	fetchLike: typeof fetch = fetch,
): Promise<PersistDocumentsResult> {
	const indexedById = new Map<string, StagedAttachment>();
	const failed: Array<{ name: string; error: string }> = [];
	const notices: string[] = [];
	let attached = 0;

	const pendingDocs = items.filter(
		(item) => item.kind !== "image" && item.status === "ready" && !item.sourceId,
	);
	if (pendingDocs.length === 0) {
		return { attached: 0, failed: [], notices: [], indexedItems: items };
	}

	await Promise.all(
		pendingDocs.map(async (doc) => {
			try {
				let res: Response | null = null;
				if (doc.localPath) {
					res = await fetchLike(`/api/chats/${encodeURIComponent(chatId)}/sources`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ localPath: doc.localPath }),
					});
				} else {
					const rawFile = getStagedAttachmentFile(doc.id);
					if (rawFile) {
						const form = new FormData();
						form.append("file", rawFile, rawFile.name || doc.name);
						res = await fetchLike(`/api/chats/${encodeURIComponent(chatId)}/sources`, {
							method: "POST",
							body: form,
						});
					} else if (doc.extractedText) {
						const safeName = /\.(?:md|markdown|txt|html|htm)$/i.test(doc.name)
							? doc.name
							: `${doc.name.replace(/\.[^.]+$/, "") || "material"}.md`;
						const blob = new Blob([doc.extractedText], { type: "text/markdown" });
						const form = new FormData();
						form.append("file", blob, safeName);
						res = await fetchLike(`/api/chats/${encodeURIComponent(chatId)}/sources`, {
							method: "POST",
							body: form,
						});
					} else {
						failed.push({ name: doc.name, error: "File data was unavailable." });
						return;
					}
				}

				if (!res.ok) {
					const error = await parseErrorMessage(res, `HTTP ${res.status}`);
					failed.push({ name: doc.name, error });
					return;
				}
				const payload = (await res.json().catch(() => null)) as {
					sourceId?: unknown;
					text?: unknown;
					notices?: unknown;
				} | null;
				attached++;
				if (Array.isArray(payload?.notices)) {
					for (const n of payload.notices) {
						if (typeof n === "string" && n.trim()) notices.push(n.trim());
					}
				}
				if (typeof payload?.sourceId === "string" && payload.sourceId.trim()) {
					indexedById.set(doc.id, {
						...doc,
						sourceId: payload.sourceId.trim(),
						...(typeof payload.text === "string" && payload.text ? { extractedText: payload.text } : {}),
					});
				}
			} catch (err) {
				failed.push({
					name: doc.name,
					error: err instanceof Error ? err.message : "Could not attach material.",
				});
			}
		}),
	);

	return {
		attached,
		failed,
		notices,
		indexedItems: items.map((item) => indexedById.get(item.id) ?? item),
	};
}

/**
 * Unified sessionless Curriculum creation used by BOTH Home (`Curriculum` mode)
 * and `/curricula/new`:
 *  1. Creates the draft curriculum (with optional Sky picks as `graphContext`).
 *  2. Strictly awaits persisting every attached document/folder into `corpus_sources` BEFORE navigation
 *     (rolling back the empty draft and throwing an explicit error on any attachment failure).
 *  3. Stashes the compact opening prompt & images for Turn 1 auto-dispatch on `/curricula/<id>`.
 */
export async function createCurriculumFromDraft(params: {
	text: string;
	readyItems: readonly StagedAttachment[];
	picks?: readonly GraphContextPick[];
}): Promise<{ curriculumId: string; architectChatId: string; notices: readonly string[] }> {
	const picks = params.picks ?? [];
	const initialComposed = composeTurnWithAttachments(params.text, params.readyItems);
	const rawText = params.text.trim();
	const attachmentNames = params.readyItems.map((i) => i.name);

	if (!initialComposed.text.trim() && initialComposed.images.length === 0 && picks.length === 0 && attachmentNames.length === 0) {
		throw new Error("Nothing to start a curriculum with.");
	}

	const title = deriveCurriculumTitle(rawText, attachmentNames, picks);
	const res = await fetch("/api/curricula", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			title,
			goal: rawText.slice(0, 500),
			...(picks.length > 0 ? { graphContext: { propositions: picks } } : {}),
		}),
	});
	if (!res.ok) {
		throw new Error(`Could not create curriculum (${res.status}).`);
	}
	const snapshot = (await res.json()) as CurriculumSnapshot;
	const curriculumId = snapshot.curriculum.id;
	const architectChatId = snapshot.curriculum.architectChatId;

	// Strictly await corpus_sources persistence BEFORE routing so Turn 1 sees all Materials!
	const persisted = await persistCurriculumDocuments(curriculumId, params.readyItems);
	if (persisted.failed.length > 0) {
		// Roll back the brand-new 0-message draft so the learner never gets an orphaned empty curriculum.
		await fetch(`/api/curricula/${encodeURIComponent(curriculumId)}`, { method: "DELETE" }).catch(() => {});
		throw new Error(formatAttachmentPersistError(persisted.failed));
	}

	const composed = composeTurnWithAttachments(params.text, persisted.indexedItems);
	const openingText =
		composed.text.trim() ||
		(picks.length > 0
			? `Let's shape a curriculum building on these ideas from my Sky: ${picks.map((p) => p.name).join(", ")}.`
			: attachmentNames.length > 0
				? `Let's shape a curriculum around the attached material (${attachmentNames.join(", ")}).`
				: "");

	stashOpeningPrompt(
		architectChatId,
		openingText || "Let's shape a curriculum around what I attached.",
		false,
		composed.images.length > 0 ? composed.images : undefined,
	);

	return { curriculumId, architectChatId, notices: persisted.notices };
}

/**
 * Attach files or desktop folders dropped/pasted directly onto the active Study Atlas.
 * Verifies `res.ok` strictly and returns an explicit user-facing notice for successes,
 * skipped folder files, visual-only PDFs, or errors (zero silent drops).
 */
export async function attachCurriculumDroppedFiles(params: {
	curriculumId: string;
	files: readonly File[];
	directories?: readonly boolean[];
	resolvePath?: (file: File) => string;
	fetchLike?: typeof fetch;
}): Promise<{ addedCount: number; notice: string | null }> {
	const fetchFn = params.fetchLike ?? fetch;
	const desktop = Boolean(params.resolvePath);
	const targets: Array<{ file: File; isDir: boolean; localPath: string }> = [];
	const skipped: string[] = [];

	params.files.forEach((file, index) => {
		const isDir = Boolean(params.directories?.[index]);
		if (isDir) {
			if (!desktop) {
				skipped.push("Folders require the desktop app — drop individual files here instead.");
				return;
			}
			const lp = (() => {
				try {
					return params.resolvePath?.(file) || "";
				} catch {
					return "";
				}
			})();
			if (!lp) {
				skipped.push(`Could not read folder path for “${file.name}”.`);
				return;
			}
			targets.push({ file, isDir: true, localPath: lp });
			return;
		}
		if (file.type.startsWith("image/")) return;
		if (!isSupportedDocumentFilename(file.name) && file.type !== "application/pdf" && !file.type.startsWith("text/")) {
			skipped.push(`Unsupported file type: “${file.name}”.`);
			return;
		}
		const lp = (() => {
			if (!params.resolvePath) return "";
			try {
				return params.resolvePath(file) || "";
			} catch {
				return "";
			}
		})();
		targets.push({ file, isDir: false, localPath: lp });
	});

	if (targets.length === 0) {
		return { addedCount: 0, notice: skipped[0] ?? null };
	}

	let addedCount = 0;
	let lastTitle = "";
	const failed: Array<{ name: string; error: string }> = [];
	const extraNotices: string[] = [];

	for (const target of targets) {
		try {
			let res: Response;
			if (target.localPath) {
				res = await fetchFn(`/api/curricula/${encodeURIComponent(params.curriculumId)}/sources`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ localPath: target.localPath, contextMode: "summary" }),
				});
			} else {
				const form = new FormData();
				form.append("file", target.file);
				form.append("contextMode", "summary");
				res = await fetchFn(`/api/curricula/${encodeURIComponent(params.curriculumId)}/sources`, {
					method: "POST",
					body: form,
				});
			}
			if (!res.ok) {
				const errMsg = await parseErrorMessage(res, `HTTP ${res.status}`);
				failed.push({ name: target.file.name, error: errMsg });
				continue;
			}
			const payload = (await res.json().catch(() => null)) as {
				attachment?: CurriculumSourceAttachment;
			} | null;
			addedCount++;
			const src = payload?.attachment?.source;
			lastTitle = src?.title ?? target.file.name.replace(/\.[^.]+$/, "");
			if (src?.sourceMeta?.visualOnly) {
				extraNotices.push("image-only PDF — pages will be read visually");
			}
			if (src?.sourceMeta?.skippedFileCount && src.sourceMeta.skippedFileCount > 0) {
				extraNotices.push(`skipped ${src.sourceMeta.skippedFileCount} files`);
			}
		} catch (err) {
			failed.push({
				name: target.file.name,
				error: err instanceof Error ? err.message : "Could not attach material.",
			});
		}
	}

	if (failed.length > 0 && addedCount === 0) {
		return { addedCount: 0, notice: formatAttachmentPersistError(failed) };
	}
	if (failed.length > 0) {
		return {
			addedCount,
			notice: `Added ${addedCount} to Materials. ${formatAttachmentPersistError(failed)}`,
		};
	}
	const suffix = extraNotices.length > 0 ? ` (${extraNotices[0]})` : "";
	const base =
		addedCount === 1
			? `Added “${lastTitle}” to Materials${suffix}.`
			: `Added ${addedCount} items to Materials${suffix}.`;
	return { addedCount, notice: base };
}
