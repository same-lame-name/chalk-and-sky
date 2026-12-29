"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	MAX_ATTACHMENTS_PER_TURN,
	attachmentFingerprint,
	classifyAttachmentCandidate,
	directoryReferencePath,
	formatMixedDropNotice,
	quoteFilePath,
	type AttachmentSurfaceMode,
	type StagedAttachment,
} from "@/src/core";
import { prepareClientImage, uploadBrowserDocument } from "./attachment-client";
import { useHasFileDropRegistry, useReportFileActionNotice } from "./file-drop-context";

function revokePreviewUrl(url?: string) {
	if (url && url.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
		try { URL.revokeObjectURL(url); } catch { /* ignore */ }
	}
}

/** Transient in-memory map preserving the original browser `File` (e.g. raw PDF/DOCX/EPUB)
 *  alongside a staged attachment id so Curriculum Materials can persist original binaries. */
const stagedRawFiles = new Map<string, File>();

export function getStagedAttachmentFile(id: string): File | undefined {
	return stagedRawFiles.get(id);
}

function makeAttachmentId() {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return `att_${crypto.randomUUID().slice(0, 8)}`;
	}
	return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface AttachmentDraftController {
	items: readonly StagedAttachment[];
	readyItems: readonly StagedAttachment[];
	busy: boolean;
	hasReadyItems: boolean;
	notice: string;
	noticeSeq: number;
	highlightedId: string | null;
	announcement: string;
	ingestFiles: (files: Iterable<File>, directories?: readonly boolean[]) => void;
	ingestFolderPath: (folderPath: string) => void;
	remove: (id: string) => void;
	clear: () => void;
	dismissNotice: () => void;
	replaceAll: (next: readonly StagedAttachment[]) => void;
}

export function useAttachmentDraft({
	mode = "chat",
	maxItems = MAX_ATTACHMENTS_PER_TURN,
	chatId,
}: {
	mode?: Exclude<AttachmentSurfaceMode, "sky">;
	maxItems?: number;
	chatId?: string;
} = {}): AttachmentDraftController {
	const hasGlobalNotice = useHasFileDropRegistry();
	const reportGlobalNotice = useReportFileActionNotice();
	const [items, setItems] = useState<StagedAttachment[]>([]);
	const [notice, setNotice] = useState("");
	const [noticeSeq, setNoticeSeq] = useState(0);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const [announcement, setAnnouncement] = useState("");

	const showNotice = useCallback((next: string) => {
		if (hasGlobalNotice) {
			if (next) reportGlobalNotice(next);
			setNotice("");
			return;
		}
		setNotice(next);
		if (next) setNoticeSeq((n) => n + 1);
	}, [hasGlobalNotice, reportGlobalNotice]);

	const itemsRef = useRef<StagedAttachment[]>(items);
	itemsRef.current = items;
	const mountedRef = useRef(true);
	const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const controllersRef = useRef(new Map<string, AbortController>());

	const pulseItem = useCallback((id: string) => {
		setHighlightedId(id);
		if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
		highlightTimerRef.current = setTimeout(() => {
			if (mountedRef.current) setHighlightedId(null);
		}, 700);
	}, []);

	const updateItems = useCallback((updater: (prev: StagedAttachment[]) => StagedAttachment[]) => {
		const next = updater(itemsRef.current);
		itemsRef.current = next;
		if (mountedRef.current) setItems(next);
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		const activeControllers = controllersRef.current;
		return () => {
			mountedRef.current = false;
			if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
			for (const ctrl of activeControllers.values()) ctrl.abort();
			activeControllers.clear();
			for (const item of itemsRef.current) {
				revokePreviewUrl(item.thumbnailUrl);
				stagedRawFiles.delete(item.id);
			}
		};
	}, []);

	const remove = useCallback((id: string) => {
		controllersRef.current.get(id)?.abort();
		controllersRef.current.delete(id);
		stagedRawFiles.delete(id);
		const removed = itemsRef.current.find((item) => item.id === id);
		if (removed) revokePreviewUrl(removed.thumbnailUrl);
		updateItems((prev) => prev.filter((item) => item.id !== id));
		if (removed) setAnnouncement(`Removed ${removed.name}`);
	}, [updateItems]);

	const clear = useCallback(() => {
		for (const ctrl of controllersRef.current.values()) ctrl.abort();
		controllersRef.current.clear();
		for (const item of itemsRef.current) {
			revokePreviewUrl(item.thumbnailUrl);
			stagedRawFiles.delete(item.id);
		}
		updateItems(() => []);
		setNotice("");
	}, [updateItems]);

	const replaceAll = useCallback((next: readonly StagedAttachment[]) => {
		for (const ctrl of controllersRef.current.values()) ctrl.abort();
		controllersRef.current.clear();
		for (const item of itemsRef.current) {
			revokePreviewUrl(item.thumbnailUrl);
			stagedRawFiles.delete(item.id);
		}
		updateItems(() => [...next]);
		setNotice("");
	}, [updateItems]);

	const ingestFiles = useCallback((fileIterable: Iterable<File>, directories?: readonly boolean[]) => {
		const files = Array.from(fileIterable);
		if (!files.length) return;
		const resolvePath = typeof window !== "undefined" ? window.lh?.getPathForFile : undefined;
		const desktop = Boolean(resolvePath);
		const skipped: { name: string; reason: string }[] = [];
		const added: StagedAttachment[] = [];
		const tasks: (() => Promise<void>)[] = [];

		let count = itemsRef.current.length;
		files.forEach((file, index) => {
			const isDirectory = Boolean(directories?.[index]);
			const fingerprint = attachmentFingerprint(file);
			const duplicate = itemsRef.current.find((existing) => existing.fingerprint === fingerprint)
				?? added.find((existing) => existing.fingerprint === fingerprint);
			if (duplicate) {
				pulseItem(duplicate.id);
				return;
			}
			if (count >= maxItems) {
				skipped.push({ name: file.name, reason: `Up to ${maxItems} items can be attached per message.` });
				return;
			}
			const classified = classifyAttachmentCandidate(
				{ name: file.name, type: file.type, size: file.size, isDirectory },
				{ mode, desktop },
			);
			if (!classified.ok) {
				skipped.push({ name: file.name, reason: classified.reason });
				return;
			}

			if (classified.kind === "path" || classified.kind === "folder") {
				try {
					const raw = resolvePath?.(file) ?? "";
					const targetPath = classified.kind === "folder" ? directoryReferencePath(raw) : raw;
					quoteFilePath(targetPath);
					const id = makeAttachmentId();
					added.push({
						id,
						kind: classified.kind,
						name: file.name || targetPath.split(/[\\/]/).filter(Boolean).at(-1) || "Attachment",
						sizeBytes: classified.kind === "path" ? file.size : undefined,
						fingerprint,
						status: "ready",
						localPath: targetPath,
					});
					count++;
				} catch {
					skipped.push({ name: file.name, reason: "No local file path was available." });
				}
				return;
			}

			if (classified.kind === "image") {
				const id = makeAttachmentId();
				added.push({
					id,
					kind: "image",
					name: file.name || "Pasted image",
					mimeType: file.type || "image/png",
					sizeBytes: file.size,
					fingerprint,
					status: "preparing",
					statusLabel: "Preparing image…",
				});
				count++;
				tasks.push(async () => {
					try {
						const prepared = await prepareClientImage(file);
						if (!mountedRef.current || !itemsRef.current.some((entry) => entry.id === id)) {
							revokePreviewUrl(prepared.thumbnailUrl);
							return;
						}
						updateItems((prev) => prev.map((entry) => entry.id === id ? {
							...entry,
							mimeType: prepared.image.mimeType,
							sizeBytes: prepared.sizeBytes,
							status: "ready",
							statusLabel: undefined,
							image: prepared.image,
							thumbnailUrl: prepared.thumbnailUrl,
						} : entry));
						setAnnouncement(`Attached ${file.name || "image"}`);
					} catch (error) {
						if (!mountedRef.current) return;
						const msg = error instanceof Error ? error.message : "Could not prepare that image.";
						showNotice(`${file.name || "Image"} — ${msg}`);
						updateItems((prev) => prev.map((entry) => entry.id === id ? {
							...entry,
							status: "error",
							statusLabel: undefined,
							error: msg,
						} : entry));
					}
				});
				return;
			}

			// classified.kind === "document" (Browser upload)
			const id = makeAttachmentId();
			stagedRawFiles.set(id, file);
			const controller = new AbortController();
			controllersRef.current.set(id, controller);
			const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
			added.push({
				id,
				kind: "document",
				name: file.name || "Document",
				mimeType: file.type || undefined,
				sizeBytes: file.size,
				fingerprint,
				status: "preparing",
				statusLabel: isPdf ? "Reading PDF…" : "Reading file…",
			});
			count++;
			tasks.push(async () => {
				try {
					const uploaded = await uploadBrowserDocument(file, { chatId, signal: controller.signal });
					controllersRef.current.delete(id);
					if (!mountedRef.current || !itemsRef.current.some((entry) => entry.id === id)) return;
					updateItems((prev) => prev.map((entry) => entry.id === id ? {
						...entry,
						status: "ready",
						statusLabel: undefined,
						extractedText: uploaded.text,
						...(uploaded.sourceId ? { sourceId: uploaded.sourceId } : {}),
						notices: uploaded.notices,
					} : entry));
					if (uploaded.visualOnly && uploaded.notices.length > 0) {
						showNotice(uploaded.notices[0]!);
					}
					setAnnouncement(`Attached ${file.name}`);
				} catch (error) {
					controllersRef.current.delete(id);
					if (controller.signal.aborted || !mountedRef.current) return;
					const msg = error instanceof Error ? error.message : "Could not read that file.";
					showNotice(`${file.name || "File"} — ${msg}`);
					updateItems((prev) => prev.map((entry) => entry.id === id ? {
						...entry,
						status: "error",
						statusLabel: undefined,
						error: msg,
					} : entry));
				}
			});
		});

		if (added.length > 0) {
			updateItems((prev) => [...prev, ...added]);
			const readyNames = added.filter((item) => item.status === "ready").map((item) => item.name);
			if (readyNames.length > 0) {
				setAnnouncement(`Attached ${readyNames.join(", ")}`);
			}
		}

		const mixedNotice = formatMixedDropNotice(skipped);
		showNotice(mixedNotice ?? "");

		for (const runTask of tasks) void runTask();
	}, [chatId, maxItems, mode, pulseItem, showNotice, updateItems]);

	const ingestFolderPath = useCallback((folderPath: string) => {
		try {
			const dirPath = directoryReferencePath(folderPath);
			quoteFilePath(dirPath);
			const duplicate = itemsRef.current.find((item) => item.localPath === dirPath);
			if (duplicate) {
				pulseItem(duplicate.id);
				return;
			}
			if (itemsRef.current.length >= maxItems) {
				showNotice(`Up to ${maxItems} items can be attached per message.`);
				return;
			}
			const name = dirPath.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || dirPath;
			const nextItem: StagedAttachment = {
				id: makeAttachmentId(),
				kind: "folder",
				name,
				status: "ready",
				localPath: dirPath,
			};
			updateItems((prev) => [...prev, nextItem]);
			showNotice("");
			setAnnouncement(`Attached folder ${name}`);
		} catch {
			showNotice("Could not attach that folder.");
		}
	}, [maxItems, pulseItem, showNotice, updateItems]);

	const readyItems = useMemo(() => items.filter((item) => item.status === "ready"), [items]);
	const busy = useMemo(() => items.some((item) => item.status === "preparing"), [items]);
	const hasReadyItems = readyItems.length > 0;

	return {
		items,
		readyItems,
		busy,
		hasReadyItems,
		notice,
		noticeSeq,
		highlightedId,
		announcement,
		ingestFiles,
		ingestFolderPath,
		remove,
		clear,
		dismissNotice: useCallback(() => showNotice(""), [showNotice]),
		replaceAll,
	};
}
