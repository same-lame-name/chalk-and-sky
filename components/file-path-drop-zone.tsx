"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BanIcon, FileSymlinkIcon, PaperclipIcon } from "lucide-react";
import { directoryReferencePath, hasExternalFiles, quoteFilePath } from "@/src/core";
import { appendToPrimaryInput } from "@/components/dictation";
import { FileActionNotice } from "@/components/file-action-notice";
import {
	FileDropRegistryProvider,
	useHasFileDropRegistry,
	useOptionalFileDropRegistry,
	useReportFileActionNotice,
} from "@/components/file-drop-context";
import { INSERT_FILE_PATHS_EVENT } from "@/components/path-input";

export const BROWSER_NOTICE = "Local file paths can only be attached in the desktop app. You can paste a full path instead.";

function isOwnedByPluginSurface(target: EventTarget | null): boolean {
	return target instanceof Element && Boolean(target.closest("[data-file-drop-owner]"));
}

function FilePathDropZoneInner({ children, className, onContentRoot, hasOuterRegistry }: {
	children: React.ReactNode;
	className?: string;
	onContentRoot?: (element: HTMLElement | null) => void;
	hasOuterRegistry: boolean;
}) {
	const registry = useOptionalFileDropRegistry();
	const reportGlobalNotice = useReportFileActionNotice();
	const activeTarget = registry?.activeTarget ?? null;
	const root = useRef<HTMLElement>(null);
	useEffect(() => {
		onContentRoot?.(root.current);
		return () => { onContentRoot?.(null); };
	}, [onContentRoot]);

	const depth = useRef(0);
	const [dragging, setDragging] = useState(false);
	const [notice, setNotice] = useState("");
	const [noticeSeq, setNoticeSeq] = useState(0);
	const showNotice = useCallback((next: string) => {
		setNotice(next);
		if (next) setNoticeSeq((n) => n + 1);
	}, []);
	const hasFiles = (event: React.DragEvent) => hasExternalFiles(event.dataTransfer);
	const clearDrag = () => { depth.current = 0; setDragging(false); };

	useEffect(() => {
		// In standalone tests (without AppShell's outer FileDropRegistryProvider),
		// prevent outside-zone drops from navigating away. Always reset stuck overlays
		// on blur / dragend / visibilitychange / Escape.
		const preventOutsideNavigation = (event: DragEvent) => {
			if (!hasOuterRegistry && hasExternalFiles(event.dataTransfer)
				&& event.target instanceof Node && !root.current?.contains(event.target)) {
				event.preventDefault();
			}
		};
		const resetOnBlur = () => {
			depth.current = 0;
			setDragging(false);
		};
		const resetOnEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") resetOnBlur();
		};
		if (!hasOuterRegistry) {
			window.addEventListener("dragover", preventOutsideNavigation);
			window.addEventListener("drop", preventOutsideNavigation);
		}
		window.addEventListener("dragend", resetOnBlur);
		window.addEventListener("blur", resetOnBlur);
		document.addEventListener("visibilitychange", resetOnBlur);
		window.addEventListener("keydown", resetOnEscape);
		return () => {
			if (!hasOuterRegistry) {
				window.removeEventListener("dragover", preventOutsideNavigation);
				window.removeEventListener("drop", preventOutsideNavigation);
			}
			window.removeEventListener("dragend", resetOnBlur);
			window.removeEventListener("blur", resetOnBlur);
			document.removeEventListener("visibilitychange", resetOnBlur);
			window.removeEventListener("keydown", resetOnEscape);
		};
	}, [hasOuterRegistry]);

	const isReject = activeTarget?.mode === "reject";
	const desktopPaths = typeof window !== "undefined" && Boolean(window.lh?.getPathForFile);
	const indicatorLabel = activeTarget
		? activeTarget.label
		: desktopPaths
			? "Drop to attach file paths"
			: BROWSER_NOTICE;

	return (
		<main
			ref={root}
			data-lh-route-stage=""
			className={className}
			data-testid="file-path-drop-zone"
			onDragEnter={(event) => {
				if (!hasFiles(event) || isOwnedByPluginSurface(event.target)) return;
				event.preventDefault();
				depth.current++;
				setDragging(true);
				showNotice("");
			}}
			onDragOver={(event) => {
				if (!hasFiles(event) || isOwnedByPluginSurface(event.target)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = isReject ? "none" : "copy";
			}}
			onDragLeave={(event) => {
				if (!hasFiles(event) || isOwnedByPluginSurface(event.target)) return;
				depth.current = Math.max(0, depth.current - 1);
				if (depth.current === 0) setDragging(false);
			}}
			onDragEnd={clearDrag}
			onDrop={(event) => {
				if (!hasFiles(event) || isOwnedByPluginSurface(event.target)) return;
				event.preventDefault();
				event.stopPropagation();
				clearDrag();

				if (activeTarget) {
					if (activeTarget.mode === "reject") {
						const reason = activeTarget.rejectReason ?? activeTarget.label;
						if (hasOuterRegistry) reportGlobalNotice(reason);
						else showNotice(reason);
						return;
					}
					activeTarget.onDropFiles?.(event.dataTransfer);
					return;
				}

				const resolve = window.lh?.getPathForFile;
				if (!resolve) { showNotice(BROWSER_NOTICE); return; }
				// Fallback when no unified FileDropTarget is registered (e.g. standalone harness):
				// inspect only the dropped item's type, never traverse its entries.
				const entries = Array.from(event.dataTransfer.items).filter((item) => item.kind === "file");
				const paths: string[] = [];
				let skipped = 0;
				for (const [index, file] of Array.from(event.dataTransfer.files).entries()) {
					try {
						let directory = false;
						try { directory = entries[index]?.webkitGetAsEntry?.()?.isDirectory === true; }
						catch { /* Unknown type stays unmarked, not guessed. */ }
						const original = resolve(file);
						const path = directory ? directoryReferencePath(original) : original;
						quoteFilePath(path);
						paths.push(path);
					} catch { skipped++; }
				}
				if (paths.length === 0) {
					showNotice("No local file paths were available. Drop existing files or folders from your computer.");
					return;
				}
				const focused = document.activeElement?.closest<HTMLElement>("[data-file-path-input]");
				if (focused && event.currentTarget.contains(focused)) {
					focused.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: paths }));
				} else if (!appendToPrimaryInput(paths.map(quoteFilePath).join(" "))) {
					showNotice("Open a chat to attach file paths.");
					return;
				}
				showNotice(skipped ? "Some dropped items had no available file path." : "");
			}}
		>
			{children}
			{dragging && (
				<div
					data-testid="file-path-drop-indicator"
					data-drop-mode={isReject ? "reject" : "accept"}
					className={
						isReject
							? "pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--board)_86%,transparent)] p-6 text-center backdrop-blur-xs"
							: "pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ink)] bg-[color-mix(in_oklab,var(--board)_86%,transparent)] p-6 text-center backdrop-blur-xs"
					}
				>
					<div
						className={
							isReject
								? "flex max-w-md items-center gap-2.5 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] px-4 py-2 font-ui text-sm font-medium text-[var(--chalk)] shadow-md"
								: "flex max-w-md items-center gap-2.5 rounded-full border border-[var(--ink)]/50 bg-[var(--board-raised)] px-4 py-2 font-ui text-sm font-medium text-[var(--chalk)] shadow-md"
						}
					>
						{isReject
							? <BanIcon className="size-4 shrink-0 text-[var(--dust)]" aria-hidden />
							: activeTarget
								? <PaperclipIcon className="size-4 shrink-0 text-[var(--ink)]" aria-hidden />
								: <FileSymlinkIcon className="size-4 shrink-0 text-[var(--ink)]" aria-hidden />}
						<span>{indicatorLabel}</span>
					</div>
				</div>
			)}
			{notice && (
				<FileActionNotice
					key={noticeSeq}
					seq={noticeSeq}
					floating
					message={notice}
					onDismiss={() => showNotice("")}
					className="absolute bottom-3 left-1/2 z-50 -translate-x-1/2"
				/>
			)}
		</main>
	);
}

/** The content area only: the sidebar is deliberately outside this zone. */
export function FilePathDropZone({ children, className, onContentRoot }: {
	children: React.ReactNode;
	className?: string;
	onContentRoot?: (element: HTMLElement | null) => void;
}) {
	const hasOuterRegistry = useHasFileDropRegistry();
	const inner = (
		<FilePathDropZoneInner className={className} onContentRoot={onContentRoot} hasOuterRegistry={hasOuterRegistry}>
			{children}
		</FilePathDropZoneInner>
	);
	return hasOuterRegistry ? inner : <FileDropRegistryProvider>{inner}</FileDropRegistryProvider>;
}
