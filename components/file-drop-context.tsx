"use client";

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { BanIcon } from "lucide-react";
import {
	classifyAttachmentCandidate,
	formatMixedDropNotice,
	hasExternalFiles,
	type AttachmentSurfaceMode,
} from "@/src/core";
import { extractClipboardFiles, inspectDroppedTransfer, readDroppedDirectoryFiles } from "./attachment-client";
import { FileActionNotice } from "./file-action-notice";

export const FILE_ACTION_NOTICE_EVENT = "lh:file-action-notice";

export type FileDropPolicy = AttachmentSurfaceMode | "none";

export interface FileDropTargetConfig {
	active: boolean;
	priority: number;
	label: string;
	policy?: FileDropPolicy;
	mode?: "accept" | "reject";
	rejectReason?: string;
	onAcceptFiles?: (files: File[], directories: boolean[]) => void;
	onDropFiles?: (dataTransfer: DataTransfer) => void;
	onPasteFiles?: (files: File[]) => void;
}

interface RegisteredFileDropTarget extends FileDropTargetConfig {
	id: string;
	order: number;
}

type RegisterFileDropTarget = (target: RegisteredFileDropTarget) => () => void;

interface FileDropRegistryValue {
	activeTarget: FileDropTargetConfig | null;
}

const FileDropRegisterContext = createContext<RegisterFileDropTarget | null>(null);
const FileDropActiveContext = createContext<FileDropRegistryValue | null>(null);
const FileActionNoticeContext = createContext<((message: string) => void) | null>(null);

const handledPasteEvents = new WeakSet<Event>();

/** Mark a paste event as handled by an accepting surface so the global guard does not reject it. */
export function markPasteHandled(event: Event): void {
	handledPasteEvents.add(event);
}

export function isPasteHandled(event: Event): boolean {
	return handledPasteEvents.has(event);
}

function isOwnedByPluginSurface(target: EventTarget | null): boolean {
	return target instanceof Element && Boolean(target.closest("[data-file-drop-owner]"));
}

function isEditableTarget(target: EventTarget | null): boolean {
	return (
		target instanceof Element &&
		Boolean(target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])'))
	);
}

function pickTopTarget(targets: Map<string, RegisteredFileDropTarget>): RegisteredFileDropTarget | null {
	let best: RegisteredFileDropTarget | null = null;
	for (const entry of targets.values()) {
		if (!entry.active) continue;
		if (!best || entry.priority > best.priority || (entry.priority === best.priority && entry.order > best.order)) {
			best = entry;
		}
	}
	return best;
}

function sameActiveTarget(a: RegisteredFileDropTarget | null, b: RegisteredFileDropTarget | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.id === b.id &&
		a.priority === b.priority &&
		(a.mode ?? "accept") === (b.mode ?? "accept") &&
		a.policy === b.policy &&
		a.label === b.label &&
		a.rejectReason === b.rejectReason
	);
}

export function FileDropRegistryProvider({
	children,
	globalGuard = false,
	contentRoot = null,
}: {
	children: ReactNode;
	globalGuard?: boolean;
	contentRoot?: HTMLElement | null;
}) {
	const targetsRef = useRef(new Map<string, RegisteredFileDropTarget>());
	const seqRef = useRef(0);
	const [activeTarget, setActiveTarget] = useState<RegisteredFileDropTarget | null>(null);
	const activeTargetRef = useRef<RegisteredFileDropTarget | null>(null);
	activeTargetRef.current = activeTarget;

	const [globalNotice, setGlobalNotice] = useState("");
	const [noticeSeq, setNoticeSeq] = useState(0);
	const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const outsideDepthRef = useRef(0);
	const [outsideDragging, setOutsideDragging] = useState(false);

	const clearGlobalNotice = useCallback(() => {
		if (noticeTimerRef.current) {
			clearTimeout(noticeTimerRef.current);
			noticeTimerRef.current = null;
		}
		setGlobalNotice("");
	}, []);

	const reportNotice = useCallback((message: string) => {
		if (!message) return;
		setGlobalNotice(message);
		setNoticeSeq((n) => n + 1);
		if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
		noticeTimerRef.current = setTimeout(() => {
			noticeTimerRef.current = null;
			setGlobalNotice("");
		}, 6000);
	}, []);

	useEffect(() => {
		return () => {
			if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
		};
	}, []);

	const register = useCallback<RegisterFileDropTarget>((target) => {
		const order = target.order || ++seqRef.current;
		const effectiveMode = target.policy === "none" || target.mode === "reject" ? "reject" : "accept";
		const wrappedDropFiles: RegisteredFileDropTarget["onDropFiles"] =
			effectiveMode === "reject"
				? () => {
						reportNotice(target.rejectReason ?? target.label);
					}
				: target.policy === "sky" && target.onAcceptFiles
					? (dt) => {
							const onAccept = target.onAcceptFiles!;
							void readDroppedDirectoryFiles(dt).then((files) => {
								const desktop = Boolean(typeof window !== "undefined" && window.lh?.getPathForFile);
								const accepted: File[] = [];
								const skipped: { name: string; reason: string }[] = [];
								for (const file of files) {
									const check = classifyAttachmentCandidate(
										{ name: file.name, type: file.type, size: file.size },
										{ mode: "sky", desktop },
									);
									if (check.ok) accepted.push(file);
									else skipped.push({ name: file.name, reason: check.reason });
								}
								const mixed = formatMixedDropNotice(skipped);
								if (mixed) reportNotice(mixed);
								if (accepted.length > 0) onAccept(accepted, []);
							});
						}
					: target.onAcceptFiles
						? (dt) => {
								const { files, directories } = inspectDroppedTransfer(dt);
								target.onAcceptFiles?.(files, directories);
							}
						: target.onDropFiles;

		targetsRef.current.set(target.id, {
			...target,
			mode: effectiveMode,
			onDropFiles: wrappedDropFiles,
			order,
		});
		const next = pickTopTarget(targetsRef.current);
		setActiveTarget((prev) => (sameActiveTarget(prev, next) ? prev : next));
		return () => {
			targetsRef.current.delete(target.id);
			const remaining = pickTopTarget(targetsRef.current);
			setActiveTarget((prev) => (sameActiveTarget(prev, remaining) ? prev : remaining));
		};
	}, [reportNotice]);

	useEffect(() => {
		if (!globalGuard) return;

		const inContentRoot = (target: EventTarget | null) => {
			if (!(target instanceof Node)) return false;
			if (contentRoot) return contentRoot.contains(target);
			return target instanceof Element && Boolean(target.closest('[data-testid="file-path-drop-zone"]'));
		};

		const resetOutside = () => {
			outsideDepthRef.current = 0;
			setOutsideDragging(false);
		};

		const onDragEnter = (event: DragEvent) => {
			if (!hasExternalFiles(event.dataTransfer) || isOwnedByPluginSurface(event.target) || inContentRoot(event.target)) {
				return;
			}
			event.preventDefault();
			outsideDepthRef.current++;
			setOutsideDragging(true);
		};

		const onDragOver = (event: DragEvent) => {
			if (!hasExternalFiles(event.dataTransfer) || isOwnedByPluginSurface(event.target) || inContentRoot(event.target)) {
				return;
			}
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
		};

		const onDragLeave = (event: DragEvent) => {
			if (!hasExternalFiles(event.dataTransfer) || isOwnedByPluginSurface(event.target) || inContentRoot(event.target)) {
				return;
			}
			outsideDepthRef.current = Math.max(0, outsideDepthRef.current - 1);
			if (outsideDepthRef.current === 0) setOutsideDragging(false);
		};

		const onDrop = (event: DragEvent) => {
			if (!hasExternalFiles(event.dataTransfer) || isOwnedByPluginSurface(event.target) || inContentRoot(event.target)) {
				return;
			}
			event.preventDefault();
			resetOutside();
			const current = activeTargetRef.current;
			reportNotice(
				current?.mode === "reject"
					? (current.rejectReason ?? current.label)
					: "Drop files onto the workspace to attach them.",
			);
		};

		const onPaste = (event: ClipboardEvent) => {
			if (isPasteHandled(event) || isOwnedByPluginSurface(event.target)) return;
			const { files, text, hasImageFile } = extractClipboardFiles(event.clipboardData);
			if (!(files.length > 0 && (text === "" || hasImageFile))) return;

			const current = activeTargetRef.current;
			if (isEditableTarget(event.target)) {
				event.preventDefault();
				reportNotice(
					current?.mode === "reject"
						? (current.rejectReason ?? current.label)
						: "Files can't be attached to this field.",
				);
				return;
			}

			if (typeof document !== "undefined" && document.querySelector("[data-file-drop-owner]")) {
				return;
			}

			if (current && (current.mode ?? "accept") === "accept" && current.onPasteFiles) {
				event.preventDefault();
				current.onPasteFiles(files);
				return;
			}

			if (current?.mode === "reject") {
				event.preventDefault();
				reportNotice(current.rejectReason ?? current.label);
				return;
			}

			if (current?.policy === "sky") {
				event.preventDefault();
				reportNotice("Sky imports Markdown, text, and PDF notes — drop files or folders onto the sky.");
				return;
			}

			if (current) {
				event.preventDefault();
				reportNotice("Clipboard files can't be pasted here — drop files onto the workspace instead.");
			}
		};

		const onPluginNotice = (event: Event) => {
			const detail = (event as CustomEvent<{ message?: unknown }>).detail;
			if (typeof detail?.message === "string" && detail.message.trim()) {
				reportNotice(detail.message);
			}
		};

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") resetOutside();
		};

		window.addEventListener("dragenter", onDragEnter);
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("dragleave", onDragLeave);
		window.addEventListener("drop", onDrop);
		window.addEventListener("dragend", resetOutside);
		window.addEventListener("blur", resetOutside);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener(FILE_ACTION_NOTICE_EVENT, onPluginNotice);
		document.addEventListener("visibilitychange", resetOutside);
		document.addEventListener("paste", onPaste);
		return () => {
			window.removeEventListener("dragenter", onDragEnter);
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("dragleave", onDragLeave);
			window.removeEventListener("drop", onDrop);
			window.removeEventListener("dragend", resetOutside);
			window.removeEventListener("blur", resetOutside);
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener(FILE_ACTION_NOTICE_EVENT, onPluginNotice);
			document.removeEventListener("visibilitychange", resetOutside);
			document.removeEventListener("paste", onPaste);
		};
	}, [globalGuard, contentRoot, reportNotice]);

	const activeValue = useMemo<FileDropRegistryValue>(() => ({ activeTarget }), [activeTarget]);
	const outsideLabel =
		activeTarget?.mode === "reject" ? activeTarget.label : "Drop files onto the workspace to attach them";

	const portalNode =
		globalGuard && (outsideDragging || globalNotice) ? (
			<>
				{outsideDragging && (
					<div
						data-testid="global-file-drop-indicator"
						className="pointer-events-none fixed inset-4 z-[240] flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--board)_82%,transparent)] p-6 text-center backdrop-blur-xs"
					>
						<div className="flex max-w-md items-center gap-2.5 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] px-4 py-2 font-ui text-sm font-medium text-[var(--chalk)] shadow-md">
							<BanIcon className="size-4 shrink-0 text-[var(--dust)]" aria-hidden />
							<span>{outsideLabel}</span>
						</div>
					</div>
				)}
				{globalNotice && (
					<FileActionNotice
						key={noticeSeq}
						seq={noticeSeq}
						floating
						message={globalNotice}
						onDismiss={clearGlobalNotice}
						testId="global-file-action-notice"
						className="pointer-events-auto fixed bottom-20 left-1/2 z-[250] -translate-x-1/2 sm:bottom-24"
					/>
				)}
			</>
		) : null;

	const portalTarget = typeof document !== "undefined" ? document.body : null;

	return (
		<FileDropRegisterContext.Provider value={register}>
			<FileActionNoticeContext.Provider value={reportNotice}>
				<FileDropActiveContext.Provider value={activeValue}>
					{children}
					{portalNode && (portalTarget ? createPortal(portalNode, portalTarget) : portalNode)}
				</FileDropActiveContext.Provider>
			</FileActionNoticeContext.Provider>
		</FileDropRegisterContext.Provider>
	);
}

export function useOptionalFileDropRegistry() {
	return useContext(FileDropActiveContext);
}

export function useHasFileDropRegistry(): boolean {
	return Boolean(useContext(FileDropRegisterContext));
}

export function useReportFileActionNotice(): (message: string) => void {
	const reporter = useContext(FileActionNoticeContext);
	return useCallback((message: string) => {
		reporter?.(message);
	}, [reporter]);
}

/** Register an active surface (Composer, Dock, Home, Side-Chat, Sky, Dialogs) as the current file-action owner. */
export function useFileDropTarget(config: FileDropTargetConfig): void {
	const register = useContext(FileDropRegisterContext);
	const id = useId();
	const onAcceptRef = useRef(config.onAcceptFiles);
	const onDropRef = useRef(config.onDropFiles);
	const onPasteRef = useRef(config.onPasteFiles);
	useEffect(() => {
		onAcceptRef.current = config.onAcceptFiles;
		onDropRef.current = config.onDropFiles;
		onPasteRef.current = config.onPasteFiles;
	});

	useEffect(() => {
		if (!register || !config.active) return;
		return register({
			id,
			active: config.active,
			priority: config.priority,
			policy: config.policy,
			mode: config.mode,
			rejectReason: config.rejectReason,
			label: config.label,
			...(config.onAcceptFiles ? { onAcceptFiles: (files: File[], dirs: boolean[]) => onAcceptRef.current?.(files, dirs) } : {}),
			...(config.onDropFiles ? { onDropFiles: (dt: DataTransfer) => onDropRef.current?.(dt) } : {}),
			...(config.onPasteFiles ? { onPasteFiles: (files: File[]) => onPasteRef.current?.(files) } : {}),
			order: 0,
		});
	}, [
		register,
		id,
		config.active,
		config.priority,
		config.policy,
		config.mode,
		config.rejectReason,
		config.label,
		Boolean(config.onAcceptFiles),
		Boolean(config.onDropFiles),
		Boolean(config.onPasteFiles),
	]);
}
