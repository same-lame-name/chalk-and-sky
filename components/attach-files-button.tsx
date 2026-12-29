"use client";

import { cloneElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FileIcon, FolderIcon, PaperclipIcon } from "lucide-react";
import {
	ATTACHMENT_ACCEPT_CHAT,
	ATTACHMENT_ACCEPT_IMAGES,
	directoryReferencePath,
	quoteFilePath,
	type AttachmentSurfaceMode,
} from "@/src/core";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { INSERT_FILE_PATHS_EVENT } from "@/components/path-input";
import { IMPORT_ACCEPT } from "@/lib/notes-import-limits.ts";
import { BROWSER_NOTICE } from "@/components/file-path-drop-zone";
import { useHasFileDropRegistry, useReportFileActionNotice } from "@/components/file-drop-context";
import { InteractionLayerOwner, useInteractionLayer, useInteractionLayers, useOptionalInteractionLayers } from "./interaction-layers";
import { INTERACTION_LAYER_Z_BASE } from "./host-dialog";
import { isInteractionScopeEligible } from "./plugin-input-focus";

/** Picked files → the rooted paths an editor chips (issue #285), via the
 *  desktop bridge. Same validity rule as drops: a file without a usable
 *  path is skipped, never guessed. */
export function pathsForFiles(files: Iterable<File>, resolve: (file: File) => string): { paths: string[]; skipped: number } {
	const paths: string[] = [];
	let skipped = 0;
	for (const file of files) {
		try {
			const path = resolve(file);
			quoteFilePath(path);
			paths.push(path);
		} catch { skipped++; }
	}
	return { paths, skipped };
}

/** Center over the paperclip, but clear the whole visible composer, not just
 * its bottom-aligned button. Clamp horizontally and scroll above the dock. */
export function attachmentPopupPlacement(button: { left: number; right: number }, composer: { top: number }, popupWidth: number, viewport: { width: number; height: number }) {
	const edge = 8;
	const gap = 4;
	const maxWidth = Math.max(0, viewport.width - edge * 2);
	const width = Math.min(popupWidth, maxWidth);
	return {
		left: Math.max(edge, Math.min((button.left + button.right - width) / 2, viewport.width - edge - width)),
		bottom: viewport.height - composer.top + gap,
		maxWidth,
		maxHeight: Math.max(0, Math.min(viewport.height * 0.6, composer.top - gap - edge)),
	};
}

const noSubscribe = () => () => {};
/** The bridge is fixed for the window's life; the server render is always
 *  the browser case, so hydration never mismatches. */
function useDesktopPaths(): boolean {
	return useSyncExternalStore(noSubscribe, () => Boolean(window.lh?.getPathForFile), () => false);
}

/** The choice menu owns Escape with the same layer law as MenuShell, while
 * retaining its paperclip/composer-specific geometry. Mount separately so a
 * closed button remains safe in standalone/static renders. Notices are passive. */
function AttachmentPopup({ anchorRef, rootRef, open, close, children }: {
	anchorRef: RefObject<HTMLButtonElement | null>; rootRef: RefObject<HTMLDivElement | null>;
	open: boolean; close(): void; children: ReactElement<{ style?: CSSProperties }>;
}) {
	const controller = useInteractionLayers();
	const owner = controller.ownerOf(anchorRef.current);
	const layer = useInteractionLayer({ kind: "popup", enabled: open, rootRef, anchorRef, ownerId: owner?.id,
		onClose: reason => {
			close();
			if (reason === "escape" && controller.isPopupOrigin(anchorRef.current)) anchorRef.current?.focus();
			return "closed";
		},
	});
	const portal = controller.getPortalContainer(anchorRef.current, owner?.id);
	if (!portal) return null;
	return createPortal(<InteractionLayerOwner.Provider value={open ? layer.id : owner?.id ?? null}>
		{cloneElement(children, { style: { ...children.props.style, zIndex: INTERACTION_LAYER_Z_BASE + (open ? layer.order : owner?.order ?? 0) } })}
	</InteractionLayerOwner.Provider>, portal);
}

/**
 * The attach button (issue #285): the picker's twin of a file drop — files
 * stay where they are and only their quoted paths enter the draft, at the
 * caret of `editorRef` (a PathInput root). Any file type; the agent reads
 * what it can. Desktop only: a browser File has no local path, so there the
 * button explains instead (the drop zone's notice). The separate native
 * folder choice returns the directory itself, including an empty directory.
 * aria-disabled, not disabled, so the tooltip still shows.
 */
export function AttachFilesButton({
	editorRef,
	onAttachFiles,
	onAttachFolder,
	onAttachFolderFiles,
	mode = "chat",
	size = "md",
	disabled = false,
	disabledReason,
	buttonTestId = "attach-files",
}: {
	editorRef?: React.RefObject<HTMLDivElement | null>;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onAttachFolderFiles?: (files: FileList) => void;
	mode?: AttachmentSurfaceMode;
	size?: "md" | "sm";
	disabled?: boolean;
	disabledReason?: string;
	buttonTestId?: string;
}) {
	const controller = useOptionalInteractionLayers();
	const hasOuterRegistry = useHasFileDropRegistry();
	const reportGlobalNotice = useReportFileActionNotice();
	const emitLocalOrGlobalError = (message: string) => {
		if (hasOuterRegistry) reportGlobalNotice(message);
		else setNotice(message);
	};
	const pickerRef = useRef<HTMLInputElement>(null);
	const folderPickerRef = useRef<HTMLInputElement>(null);
	const desktop = useDesktopPaths();
	const unified = Boolean(onAttachFiles) && !disabledReason;
	const canClick = !disabled && !disabledReason && (unified || desktop);
	const showsFolderMenu =
		(desktop && mode === "chat" && !disabledReason && (!unified || Boolean(onAttachFolder))) ||
		(mode === "sky" && !disabledReason && Boolean(onAttachFolderFiles));
	const buttonRef = useRef<HTMLButtonElement>(null);
	const popupRef = useRef<HTMLDivElement>(null);
	const choosingFolder = useRef(false);
	const [open, setOpen] = useState(false);
	const [notice, setNotice] = useState("");
	const [placement, setPlacement] = useState<ReturnType<typeof attachmentPopupPlacement> | null>(null);
	const positioned = placement !== null;
	// Like MenuShell, portal to body with viewport-capped, reanchored placement.
	// The production chat/new-session docks deliberately clip their children.
	// Keep notice focus passive; only the choice menu takes keyboard focus.
	useLayoutEffect(() => {
		if (!open && !notice) { setPlacement(null); return; }
		const button = buttonRef.current;
		const popup = popupRef.current;
		if (!button || !popup) return;
		const composer = button.closest<HTMLElement>("[data-attachment-composer]") ?? button;
		const place = () => {
			setPlacement(attachmentPopupPlacement(button.getBoundingClientRect(), composer.getBoundingClientRect(),
				popup.getBoundingClientRect().width, { width: window.innerWidth, height: window.innerHeight }));
		};
		place();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
		observer?.observe(composer);
		observer?.observe(popup);
		window.addEventListener("scroll", place, { capture: true, passive: true });
		window.addEventListener("resize", place);
		return () => { observer?.disconnect(); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
	}, [open, notice]);
	useEffect(() => { if (open && positioned && isInteractionScopeEligible(popupRef.current, controller)) popupRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [open, positioned, controller]);
	useEffect(() => {
		if (!open && !notice) return;
		const dismissOutside = (event: PointerEvent) => {
			if (isInteractionScopeEligible(popupRef.current, controller) && event.target instanceof Node && !popupRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) {
				setOpen(false); setNotice("");
			}
		};
		document.addEventListener("pointerdown", dismissOutside);
		return () => document.removeEventListener("pointerdown", dismissOutside);
	}, [open, notice, controller]);
	const chooseFolder = async () => {
		if (choosingFolder.current) return;
		const editor = editorRef?.current;
		const choose = window.lh?.chooseAttachmentFolder;
		setOpen(false);
		setNotice("");
		if (!choose) { emitLocalOrGlobalError(BROWSER_NOTICE); return; }
		choosingFolder.current = true;
		try {
			const chosen = await choose();
			if (chosen === null) return; // Native cancellation leaves the draft intact.
			const path = directoryReferencePath(chosen);
			if (onAttachFolder) {
				onAttachFolder(path);
			} else if (editor?.isConnected && editor === editorRef?.current) {
				editor.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: [path] }));
			}
		} catch { emitLocalOrGlobalError("Could not choose a folder. Try again."); }
		finally { choosingFolder.current = false; }
	};

	const accept = unified
		? mode === "images-only"
			? ATTACHMENT_ACCEPT_IMAGES
			: mode === "sky"
				? IMPORT_ACCEPT
				: desktop
					? undefined
					: ATTACHMENT_ACCEPT_CHAT
		: undefined;
	const hintLabel = disabledReason
		? disabledReason
		: mode === "sky"
			? showsFolderMenu
				? "Import notes or a folder"
				: "Import notes"
			: unified
				? mode === "images-only"
					? "Attach images"
					: showsFolderMenu
						? "Attach files or a folder"
						: "Attach files or images"
				: desktop
					? "Attach files or a folder"
					: BROWSER_NOTICE;
	const ariaLabel = mode === "images-only" ? "Attach images" : mode === "sky" ? "Import notes" : "Attach files";

	return (
		<div className="relative shrink-0"
			onBlur={(event) => { if (isInteractionScopeEligible(popupRef.current ?? buttonRef.current, controller) && !event.currentTarget.contains(event.relatedTarget) && !popupRef.current?.contains(event.relatedTarget)) setOpen(false); }}>
			<input
				ref={pickerRef}
				type="file"
				multiple
				accept={accept}
				hidden
				data-testid="attach-files-input"
				onChange={(e) => {
					const files = e.currentTarget.files;
					if (files && files.length > 0) {
						if (onAttachFiles) {
							onAttachFiles(files);
						} else {
							const resolve = window.lh?.getPathForFile;
							const { paths } = resolve ? pathsForFiles(Array.from(files), resolve) : { paths: [] };
							if (paths.length > 0) editorRef?.current?.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: paths }));
						}
					}
					e.currentTarget.value = ""; // allow re-picking the same file
				}}
			/>
			{onAttachFolderFiles && (
				<input
					ref={folderPickerRef}
					type="file"
					{...({ webkitdirectory: "" } as Record<string, string>)}
					hidden
					data-testid="attach-folder-input"
					onChange={(e) => {
						const files = e.currentTarget.files;
						if (files && files.length > 0) onAttachFolderFiles(files);
						e.currentTarget.value = "";
					}}
				/>
			)}
			<Hint label={hintLabel}>
				<button
					ref={buttonRef}
					type="button"
					aria-label={ariaLabel}
					aria-disabled={!canClick}
					aria-haspopup={showsFolderMenu ? "menu" : undefined}
					aria-expanded={showsFolderMenu ? open : undefined}
					data-testid={buttonTestId}
					onClick={() => {
						if (!canClick) {
							if (!disabled && disabledReason) reportGlobalNotice(disabledReason);
							return;
						}
						setNotice("");
						if (showsFolderMenu) {
							setOpen(!open);
						} else {
							pickerRef.current?.click();
						}
					}}
					className={cn(
						"flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)] aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-[var(--dust)]",
						size === "sm" ? "size-7 rounded-md" : "size-10",
					)}
				>
					<PaperclipIcon className={size === "sm" ? "size-3.5" : "size-4"} />
				</button>
			</Hint>
			{(open || notice) && <AttachmentPopup anchorRef={buttonRef} rootRef={popupRef} open={open} close={() => setOpen(false)}><div ref={popupRef} role={open ? "menu" : "status"}
				aria-label={open ? (mode === "sky" ? "Import notes or a folder" : "Attach files or a folder") : undefined}
				data-testid="attachment-popup"
				style={{ position: "fixed", zIndex: 60, ...(placement ?? { left: 0, top: 0, visibility: "hidden" }), overflowY: "auto" }}
				className={open ? "min-w-[9.5rem] rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 text-[var(--chalk)] shadow-xl" : "w-64 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2.5 text-xs text-[var(--dust)] shadow-xl"}
				onKeyDown={(event) => {
					const buttons = Array.from(popupRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
					const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
					const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "ArrowDown" ? (index + 1) % buttons.length : event.key === "ArrowUp" ? (index - 1 + buttons.length) % buttons.length : -1;
					if (next >= 0) { event.preventDefault(); buttons[next]?.focus(); }
				}}>
				{open ? <>
					<button type="button" role="menuitem" className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-ui text-xs text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]"
						onClick={() => { setOpen(false); pickerRef.current?.click(); }}><FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />Files</button>
					<button type="button" role="menuitem" className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-ui text-xs text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]"
						onClick={() => {
							if (mode === "sky" && onAttachFolderFiles) {
								setOpen(false);
								folderPickerRef.current?.click();
							} else {
								void chooseFolder();
							}
						}}><FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />Folder</button>
				</> : notice}
			</div></AttachmentPopup>}
		</div>
	);
}
