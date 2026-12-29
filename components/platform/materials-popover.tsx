"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
	AlertTriangleIcon,
	CheckIcon,
	FileTextIcon,
	FolderIcon,
	FolderPlusIcon,
	FolderSearchIcon,
	PlusIcon,
	RefreshCwIcon,
	Trash2Icon,
	Undo2Icon,
} from "lucide-react";
import { useActivity, type FeedCorpusCompilation } from "@/components/activity-dock";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host.tsx";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { SUPPORTED_DOCUMENT_EXTENSIONS, type CurriculumSourceAttachment } from "@/src/core";

const MATERIALS_FILE_ACCEPT = SUPPORTED_DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(",");

export type MaterialsPopoverScope =
	| { readonly kind: "curriculum"; readonly curriculumId: string }
	| { readonly kind: "chat"; readonly chatId: string };

export interface MaterialsPopoverProps {
	scope: MaterialsPopoverScope;
	sources: readonly CurriculumSourceAttachment[];
	/** Hide the trigger button completely when 0 files are attached. */
	hideWhenEmpty?: boolean;
	/** Collapse text label below `lg` for `200%` zoom clearance. */
	compactBelowLg?: boolean;
	onChanged: () => void;
}

interface PendingUndoDetach {
	readonly sourceId: string;
	readonly title: string;
	readonly timerId: number;
}

interface MismatchPrompt {
	readonly sourceId: string;
	readonly pickedPath: string;
	readonly existingTitle: string;
	readonly pickedTitle: string;
	readonly sharedCurriculumCount: number;
}

function sourcesBaseUrl(scope: MaterialsPopoverScope): string {
	return scope.kind === "curriculum"
		? `/api/curricula/${encodeURIComponent(scope.curriculumId)}/sources`
		: `/api/chats/${encodeURIComponent(scope.chatId)}/sources`;
}

function formatSourceMeta(att: CurriculumSourceAttachment): string {
	const meta = att.source.sourceMeta;
	const parts: string[] = [];
	if (att.source.format === "folder") {
		const count = meta?.fileCount ?? 0;
		parts.push(`Folder, ${count} ${count === 1 ? "file" : "files"}`);
		if (meta?.skippedFileCount && meta.skippedFileCount > 0) {
			parts.push(`${meta.skippedFileCount} skipped`);
		}
	} else {
		const fmt = att.source.format.toUpperCase();
		parts.push(att.source.pageCount ? `${fmt}, ${att.source.pageCount} pp.` : fmt);
		if (meta?.visualOnly) parts.push("Visual PDF");
	}
	if (att.sharedCurriculumCount && att.sharedCurriculumCount > 1) {
		parts.push(`shared across ${att.sharedCurriculumCount} paths`);
	}
	return parts.join(", ");
}

function formatDossierDetail(
	att: CurriculumSourceAttachment,
	liveRun: FeedCorpusCompilation | undefined,
): { tone: "running" | "ready" | "partial" | "failed"; text: string } | null {
	if (liveRun) {
		const text =
			liveRun.phase === "transcribing"
				? liveRun.total > 0
					? `Reading pages (${liveRun.done}/${liveRun.total})`
					: "Reading pages"
				: liveRun.phase === "synthesizing"
					? "Building study guide"
					: liveRun.total > 0
						? `Indexing (${liveRun.done}/${liveRun.total})`
						: "Indexing";
		return { tone: "running", text };
	}
	const dossier = att.dossier;
	if (!dossier) return null;
	if (dossier.compileStatus === "running" || dossier.compileStatus === "pending") {
		const text =
			dossier.windowsTotal > 0
				? `Indexing (${dossier.windowsDone}/${dossier.windowsTotal})`
				: "Indexing";
		return { tone: "running", text };
	}
	if (dossier.compileStatus === "ready") {
		const extras: string[] = [];
		if (dossier.extractedProblemCount > 0) {
			extras.push(
				`${dossier.extractedProblemCount} ${dossier.extractedProblemCount === 1 ? "problem" : "problems"}`,
			);
		}
		if (dossier.transcribedPageCount > 0) {
			extras.push(
				`${dossier.transcribedPageCount} ${dossier.transcribedPageCount === 1 ? "page" : "pages"} read visually`,
			);
		}
		return {
			tone: "ready",
			text: extras.length > 0 ? `Indexed (${extras.join(", ")})` : "Indexed",
		};
	}
	if (dossier.compileStatus === "partial") {
		const text =
			dossier.windowsTotal > 0
				? `Partially indexed (${dossier.windowsDone}/${dossier.windowsTotal})`
				: "Partially indexed";
		return { tone: "partial", text };
	}
	if (dossier.compileStatus === "failed") {
		return { tone: "failed", text: "Indexing incomplete" };
	}
	if (dossier.transcribedPageCount > 0) {
		return {
			tone: "ready",
			text: `${dossier.transcribedPageCount} ${dossier.transcribedPageCount === 1 ? "page" : "pages"} read visually`,
		};
	}
	return null;
}

/**
 * Shared scope-agnostic `<MaterialsPopover />` across Curricula and standalone
 * Lessons / Practice rooms (`C4`). Shows tabular `Materials · N` counts, live
 * `corpusCompilations` + dossier badges, local file/folder Refresh, moved-file
 * relink (Curricula), and 6-second Undo detach.
 */
export function MaterialsPopover({
	scope,
	sources,
	hideWhenEmpty = false,
	compactBelowLg = false,
	onChanged,
}: MaterialsPopoverProps) {
	const { open: openSettings } = useSettingsDialog();
	const interactions = useOptionalInteractionLayers();
	const { feed } = useActivity();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [busyLabel, setBusyLabel] = useState<string | null>(null);
	const [refreshingId, setRefreshingId] = useState<string | null>(null);
	const [error, setError] = useState<{ message: string; isFileAccess?: boolean } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [mismatch, setMismatch] = useState<MismatchPrompt | null>(null);
	const [pendingDetaches, setPendingDetaches] = useState<readonly PendingUndoDetach[]>([]);

	const baseUrl = sourcesBaseUrl(scope);
	const scopeLabel = scope.kind === "curriculum" ? "this curriculum" : "this room";
	const anchorRef = useRef<HTMLButtonElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const pendingDetachesRef = useRef<readonly PendingUndoDetach[]>([]);
	pendingDetachesRef.current = pendingDetaches;

	const commitDetach = useCallback(
		async (sourceId: string) => {
			try {
				await fetch(`${baseUrl}/${encodeURIComponent(sourceId)}`, {
					method: "DELETE",
					keepalive: true,
				});
				onChanged();
			} catch {
				// Best-effort commit.
			}
		},
		[baseUrl, onChanged],
	);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (
				interactions &&
				!interactions.isElementEligible(
					document.querySelector<HTMLElement>('[data-testid="curriculum-materials-popover"]'),
				)
			) {
				return;
			}
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (anchorRef.current?.contains(target)) return;
			setOpen(false);
			setMismatch(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open, interactions]);

	useEffect(() => {
		const flushAll = () => {
			for (const entry of pendingDetachesRef.current) {
				window.clearTimeout(entry.timerId);
				void fetch(`${baseUrl}/${encodeURIComponent(entry.sourceId)}`, {
					method: "DELETE",
					keepalive: true,
				});
			}
			pendingDetachesRef.current = [];
		};
		window.addEventListener("pagehide", flushAll);
		return () => {
			window.removeEventListener("pagehide", flushAll);
			flushAll();
		};
	}, [baseUrl]);

	useEffect(() => {
		if (!notice) return;
		const t = window.setTimeout(() => setNotice(null), 4000);
		return () => window.clearTimeout(t);
	}, [notice]);

	const hiddenIds = new Set(pendingDetaches.map((d) => d.sourceId));
	const visibleSources = sources.filter((s) => !hiddenIds.has(s.corpusSourceId));
	const hasMissing = visibleSources.some((s) => s.pathMissing);

	const liveBySourceId = new Map<string, FeedCorpusCompilation>();
	for (const run of feed.corpusCompilations ?? []) {
		liveBySourceId.set(run.sourceId, run);
	}
	const isAnyCompiling = visibleSources.some(
		(s) => liveBySourceId.has(s.corpusSourceId) || s.dossier?.compileStatus === "running",
	);

	const desktopFolderPicker =
		typeof window !== "undefined" ? window.lh?.chooseAttachmentFolder : undefined;

	const attachLocalPath = async (pickedPath: string, isFolder = false) => {
		setBusy(true);
		setBusyLabel(isFolder ? "Indexing folder…" : "Reading file…");
		setError(null);
		try {
			const body =
				scope.kind === "curriculum"
					? { localPath: pickedPath, contextMode: "summary" }
					: { localPath: pickedPath };
			const res = await fetch(baseUrl, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			const data = (await res.json().catch(() => null)) as {
				error?: string;
				visualOnly?: boolean;
				skippedFileCount?: number;
				attachment?: CurriculumSourceAttachment;
			} | null;
			if (!res.ok) {
				setError({
					message: data?.error ?? `Could not attach ${isFolder ? "folder" : "file"} (${res.status}).`,
					isFileAccess: res.status === 403 && /allowed folders|file access/i.test(data?.error ?? ""),
				});
				return;
			}
			const meta = data?.attachment?.source.sourceMeta;
			if (meta?.visualOnly || data?.visualOnly) {
				setNotice("Image-only PDF attached — pages will be read visually.");
			} else if ((meta?.skippedFileCount ?? data?.skippedFileCount ?? 0) > 0) {
				const skipped = meta?.skippedFileCount ?? data?.skippedFileCount ?? 0;
				setNotice(`Added folder (${meta?.fileCount ?? 0} files indexed, ${skipped} skipped).`);
			}
			onChanged();
		} catch (err) {
			setError({
				message: err instanceof Error ? err.message : `Could not attach ${isFolder ? "folder" : "file"}.`,
			});
		} finally {
			setBusy(false);
			setBusyLabel(null);
		}
	};

	const handleAddFolder = () => {
		if (busy || !desktopFolderPicker) return;
		setError(null);
		setMismatch(null);
		void desktopFolderPicker()
			.then((pickedPath) => {
				if (pickedPath) return attachLocalPath(pickedPath, true);
			})
			.catch((err) => {
				setError({
					message: err instanceof Error ? err.message : "Could not open the folder picker.",
				});
			});
	};

	const handleAddFile = () => {
		if (busy) return;
		setError(null);
		setMismatch(null);

		const desktopPicker = typeof window !== "undefined" ? window.lh?.chooseAttachmentFile : undefined;
		if (desktopPicker) {
			void desktopPicker()
				.then((pickedPath) => {
					if (pickedPath) return attachLocalPath(pickedPath);
				})
				.catch((err) => {
					setError({
						message: err instanceof Error ? err.message : "Could not open the file picker.",
					});
				});
			return;
		}
		fileInputRef.current?.click();
	};

	const handleBrowserFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const selectedFiles = Array.from(e.target.files ?? []);
		e.target.value = "";
		if (selectedFiles.length === 0 || busy) return;
		setBusy(true);
		setError(null);
		const resolvePath = typeof window !== "undefined" ? window.lh?.getPathForFile : undefined;
		let addedCount = 0;
		let lastErr: { message: string; isFileAccess?: boolean } | null = null;
		try {
			for (const file of selectedFiles) {
				setBusyLabel(selectedFiles.length > 1 ? `Adding ${file.name}…` : "Reading file…");
				const localPath = (() => {
					if (!resolvePath) return "";
					try {
						return resolvePath(file) || "";
					} catch {
						return "";
					}
				})();
				try {
					let res: Response;
					if (localPath) {
						res = await fetch(baseUrl, {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(
								scope.kind === "curriculum"
									? { localPath, contextMode: "summary" }
									: { localPath },
							),
						});
					} else {
						const form = new FormData();
						form.append("file", file);
						if (scope.kind === "curriculum") form.append("contextMode", "summary");
						res = await fetch(baseUrl, { method: "POST", body: form });
					}
					const data = (await res.json().catch(() => null)) as { error?: string } | null;
					if (!res.ok) {
						lastErr = {
							message: data?.error ?? `Could not add ${file.name} (${res.status}).`,
							isFileAccess: res.status === 403 && /allowed folders|file access/i.test(data?.error ?? ""),
						};
					} else {
						addedCount++;
					}
				} catch (err) {
					lastErr = { message: err instanceof Error ? err.message : `Could not add ${file.name}.` };
				}
			}
			if (lastErr) setError(lastErr);
			if (addedCount > 0) onChanged();
		} finally {
			setBusy(false);
			setBusyLabel(null);
		}
	};

	const handleRefreshSource = async (att: CurriculumSourceAttachment) => {
		if (refreshingId !== null || busy) return;
		setRefreshingId(att.corpusSourceId);
		setError(null);
		try {
			const res = await fetch(`${baseUrl}/${encodeURIComponent(att.corpusSourceId)}/refresh`, {
				method: "POST",
			});
			const data = (await res.json().catch(() => null)) as {
				error?: string;
				changed?: boolean;
				recompiling?: boolean;
				added?: number;
				modified?: number;
				removed?: number;
			} | null;
			if (!res.ok) {
				setError({ message: data?.error ?? `Could not refresh material (${res.status}).` });
				return;
			}
			if (data?.changed) {
				const totalDelta = (data.added ?? 0) + (data.modified ?? 0) + (data.removed ?? 0);
				setNotice(totalDelta > 0 ? `Updated (${totalDelta} changed).` : `Updated “${att.source.title}”.`);
			} else if (data?.recompiling) {
				setNotice(`Resuming indexing for “${att.source.title}”…`);
			} else {
				setNotice("Up to date.");
			}
			onChanged();
		} catch (err) {
			setError({ message: err instanceof Error ? err.message : "Could not refresh material." });
		} finally {
			setRefreshingId(null);
		}
	};

	const runRelink = async (sourceId: string, pickedPath: string, confirmReplace: boolean) => {
		if (scope.kind !== "curriculum") return;
		setBusy(true);
		setBusyLabel("Relinking file…");
		setError(null);
		try {
			const res = await fetch(`${baseUrl}/${encodeURIComponent(sourceId)}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ relinkLocalPath: pickedPath, confirmReplace }),
			});
			const data = (await res.json().catch(() => null)) as {
				error?: string;
				mismatch?: boolean;
				existingTitle?: string;
				pickedTitle?: string;
				sharedCurriculumCount?: number;
				healedCurriculumCount?: number;
				attachment?: CurriculumSourceAttachment;
			} | null;
			if (!res.ok) {
				setError({
					message: data?.error ?? `Could not relink file (${res.status}).`,
					isFileAccess: res.status === 403 && /allowed folders|file access/i.test(data?.error ?? ""),
				});
				return;
			}
			if (data?.mismatch) {
				setMismatch({
					sourceId,
					pickedPath,
					existingTitle: data.existingTitle ?? "original file",
					pickedTitle: data.pickedTitle ?? "selected file",
					sharedCurriculumCount: data.sharedCurriculumCount ?? 1,
				});
				return;
			}
			setMismatch(null);
			const healed = data?.healedCurriculumCount ?? 1;
			const title = data?.attachment?.source.title ?? "file";
			setNotice(
				healed > 1 ? `Found “${title}” — updated across ${healed} curricula.` : `Found “${title}”.`,
			);
			onChanged();
		} catch (err) {
			setError({ message: err instanceof Error ? err.message : "Could not relink file." });
		} finally {
			setBusy(false);
			setBusyLabel(null);
		}
	};

	const handleLocateMissing = async (att: CurriculumSourceAttachment) => {
		const isFolder = att.source.storageKind === "local_folder";
		const desktopPicker =
			typeof window !== "undefined"
				? isFolder
					? window.lh?.chooseAttachmentFolder
					: window.lh?.chooseAttachmentFile
				: undefined;
		if (!desktopPicker || busy) return;
		const pickedPath = await desktopPicker();
		if (!pickedPath) return;
		await runRelink(att.corpusSourceId, pickedPath, false);
	};

	const handleScheduleDetach = (att: CurriculumSourceAttachment) => {
		const sourceId = att.corpusSourceId;
		const title = att.source.title;
		const timerId = window.setTimeout(() => {
			setPendingDetaches((prev) => prev.filter((d) => d.sourceId !== sourceId));
			void commitDetach(sourceId);
		}, 6000);
		setPendingDetaches((prev) => [...prev, { sourceId, title, timerId }]);
	};

	const handleUndoDetach = (sourceId: string) => {
		setPendingDetaches((prev) => {
			const match = prev.find((d) => d.sourceId === sourceId);
			if (match) window.clearTimeout(match.timerId);
			return prev.filter((d) => d.sourceId !== sourceId);
		});
	};

	if (hideWhenEmpty && visibleSources.length === 0 && pendingDetaches.length === 0) {
		return null;
	}

	const activeUndoToast = pendingDetaches.at(-1) ?? null;

	return (
		<>
			<input
				ref={fileInputRef}
				type="file"
				multiple
				accept={MATERIALS_FILE_ACCEPT}
				onChange={(e) => void handleBrowserFileSelected(e)}
				className="hidden"
			/>

			<Hint
				label={
					visibleSources.length > 0
						? `${VOICE.curricula.materialsLabel} (${visibleSources.length} attached)`
						: VOICE.curricula.materialsLabel
				}
				side="bottom"
			>
				<button
					ref={anchorRef}
					type="button"
					aria-expanded={open}
					aria-label={
						visibleSources.length > 0
							? `${VOICE.curricula.materialsLabel} (${visibleSources.length} attached)`
							: VOICE.curricula.materialsLabel
					}
					data-testid="curriculum-materials-button"
					onClick={() => setOpen((v) => !v)}
					className={cn(
						"lh-no-drag inline-flex h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-ui text-xs font-medium transition-colors lg:px-3",
						open
							? "border-[color-mix(in_oklab,var(--ink)_45%,var(--line))] bg-[var(--ink-wash)] text-[var(--ink)]"
							: "border-[var(--line)] bg-transparent text-[var(--chalk-soft)] hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
					)}
				>
					<FileTextIcon
						aria-hidden="true"
						className={cn("size-3.5 shrink-0", open ? "text-[var(--ink)]" : "text-[var(--dust)]")}
					/>
					<span className={cn(compactBelowLg && "hidden lg:inline")}>
						{VOICE.curricula.materialsLabel}
					</span>
					{hasMissing ? (
						<AlertTriangleIcon
							aria-label="A local file has moved"
							className="size-3.5 shrink-0 text-[var(--caution)]"
						/>
					) : isAnyCompiling ? (
						<BrailleSpinner decorative className="text-[var(--ink)]" />
					) : visibleSources.length > 0 ? (
						<span
							data-testid="materials-count-badge"
							className="lh-data font-normal tabular-nums text-[var(--dust)]"
						>
							<span className={cn(compactBelowLg && "hidden lg:inline")}>· </span>
							{visibleSources.length}
						</span>
					) : null}
				</button>
			</Hint>

			{open && (
				<MenuShell
					anchorRef={anchorRef}
					align="right"
					preferredSide="down"
					testid="curriculum-materials-popover"
					onClose={() => {
						setOpen(false);
						setMismatch(null);
						return "closed";
					}}
					menuClass="w-[364px] max-w-[92vw] rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] p-3.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
				>
					<div className="flex items-center justify-between gap-2 pb-2.5">
						<span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--chalk)]">
							<span>{VOICE.curricula.materialsLabel}</span>
							{visibleSources.length > 0 && (
								<span className="font-normal tabular-nums text-[var(--dust)]">
									· {visibleSources.length}
								</span>
							)}
						</span>
						<div className="flex items-center gap-1.5">
							{desktopFolderPicker && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busy}
									data-testid="materials-add-folder"
									onClick={handleAddFolder}
									className="lh-no-drag h-7 [@media(pointer:coarse)]:min-h-11 gap-1 rounded-full px-2.5 text-xs"
								>
									<FolderPlusIcon aria-hidden="true" className="size-3.5" />
									<span>Folder</span>
								</Button>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={busy}
								data-testid="materials-add-file"
								onClick={handleAddFile}
								className="lh-no-drag h-7 [@media(pointer:coarse)]:min-h-11 gap-1 rounded-full px-3 text-xs"
							>
								{busy ? (
									<BrailleSpinner decorative className="text-[var(--ink)]" />
								) : (
									<PlusIcon aria-hidden="true" className="size-3.5" />
								)}
								<span>{busyLabel ?? VOICE.curricula.addFile}</span>
							</Button>
						</div>
					</div>

					{error && (
						<div
							role="alert"
							data-testid="materials-error"
							className="mb-2.5 rounded-lg border border-[var(--miss)]/35 bg-[color-mix(in_oklab,var(--miss)_8%,var(--board))] px-2.5 py-2 text-xs text-[var(--miss)]"
						>
							<p>{error.message}</p>
							{error.isFileAccess && (
								<button
									type="button"
									onClick={() => {
										setOpen(false);
										openSettings("agent");
									}}
									className="mt-1 cursor-pointer font-medium underline underline-offset-2"
								>
									Open Teacher → File access
								</button>
							)}
						</div>
					)}

					{mismatch && (
						<div
							data-testid="materials-relink-mismatch"
							className="mb-2.5 space-y-2 rounded-xl border border-[var(--caution)]/50 bg-[color-mix(in_oklab,var(--caution)_8%,var(--board))] p-2.5 text-xs text-[var(--chalk-soft)]"
						>
							<p className="leading-relaxed">
								This looks like a different file (
								<strong className="text-[var(--chalk)]">
									<ClassroomText variant="inline">{mismatch.pickedTitle}</ClassroomText>
								</strong>
								) than{" "}
								<strong className="text-[var(--chalk)]">
									<ClassroomText variant="inline">{mismatch.existingTitle}</ClassroomText>
								</strong>
								. Replace it for {scopeLabel}?
							</p>
							<div className="flex justify-end gap-1.5">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									disabled={busy}
									onClick={() => setMismatch(null)}
									className="h-7 px-2 text-xs"
								>
									Cancel
								</Button>
								<Button
									type="button"
									variant="ink"
									size="sm"
									disabled={busy}
									data-testid="materials-confirm-replace"
									onClick={() => void runRelink(mismatch.sourceId, mismatch.pickedPath, true)}
									className="h-7 px-2.5 text-xs"
								>
									Replace
								</Button>
							</div>
						</div>
					)}

					{visibleSources.length === 0 ? (
						<p className="border-t border-[var(--line)]/65 py-4 text-center text-xs leading-relaxed text-[var(--dust)]">
							Drop a textbook, syllabus, or notes anywhere on the board — or add one above.
						</p>
					) : (
						<ul className="max-h-72 space-y-1 overflow-y-auto border-t border-[var(--line)]/65 pt-2">
							{visibleSources.map((att) => {
								const liveRun = liveBySourceId.get(att.corpusSourceId);
								const dossierLine = formatDossierDetail(att, liveRun);
								const canRefresh =
									(att.source.storageKind === "local_path" ||
										att.source.storageKind === "local_folder") &&
									!att.pathMissing;
								const isRefreshing = refreshingId === att.corpusSourceId;

								return (
									<li
										key={att.corpusSourceId}
										data-testid={`materials-row-${att.corpusSourceId}`}
										className="flex items-start justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
									>
										<div className="flex min-w-0 flex-1 items-start gap-2">
											{att.source.format === "folder" ? (
												<FolderIcon
													aria-hidden="true"
													className={cn(
														"mt-0.5 size-3.5 shrink-0",
														att.pathMissing ? "text-[var(--caution)]" : "text-[var(--dust)]",
													)}
												/>
											) : (
												<FileTextIcon
													aria-hidden="true"
													className={cn(
														"mt-0.5 size-3.5 shrink-0",
														att.pathMissing ? "text-[var(--caution)]" : "text-[var(--dust)]",
													)}
												/>
											)}
											<div className="min-w-0 flex-1">
												<p className="truncate font-medium text-[var(--chalk)]">
													<ClassroomText variant="inline">{att.source.title}</ClassroomText>
												</p>
												<p className="truncate text-xs text-[var(--dust)]">
													{formatSourceMeta(att)}
												</p>
												{dossierLine && (
													<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
														<p
															data-testid={`materials-dossier-${att.corpusSourceId}`}
															className={cn(
																"inline-flex items-center gap-1 text-xs",
																dossierLine.tone === "ready"
																	? "text-[var(--tick)]"
																	: dossierLine.tone === "running"
																		? "text-[var(--ink)]"
																		: dossierLine.tone === "partial"
																			? "text-[var(--caution)]"
																			: "text-[var(--miss)]",
															)}
														>
															{dossierLine.tone === "running" ? (
																<BrailleSpinner decorative className="text-[var(--ink)]" />
															) : dossierLine.tone === "ready" ? (
																<CheckIcon aria-hidden="true" className="size-3 shrink-0" />
															) : null}
															<span className="truncate">{dossierLine.text}</span>
														</p>
														{(dossierLine.tone === "partial" || dossierLine.tone === "failed") && !att.pathMissing && (
															<button
																type="button"
																disabled={isRefreshing || busy}
																data-testid={`materials-resume-${att.corpusSourceId}`}
																onClick={() => void handleRefreshSource(att)}
																className="cursor-pointer font-ui text-xs font-medium text-[var(--ink)] underline-offset-2 hover:underline disabled:opacity-50"
															>
																{isRefreshing
																	? "Starting…"
																	: dossierLine.tone === "partial"
																		? "Resume indexing"
																		: "Retry indexing"}
															</button>
														)}
													</div>
												)}
												{att.pathMissing && (
													<div className="mt-1 flex items-center gap-2 text-xs text-[var(--caution)]">
														<span>
															{att.source.storageKind === "local_folder"
																? "Folder moved or renamed"
																: "File moved or renamed"}
														</span>
														{scope.kind === "curriculum" && (
															<button
																type="button"
																data-testid={`materials-locate-${att.corpusSourceId}`}
																disabled={busy}
																onClick={() => void handleLocateMissing(att)}
																className="inline-flex cursor-pointer items-center gap-1 font-medium underline underline-offset-2 hover:opacity-85"
															>
																<FolderSearchIcon aria-hidden="true" className="size-3" />
																<span>{VOICE.curricula.locateFile}</span>
															</button>
														)}
													</div>
												)}
											</div>
										</div>
										<div className="mt-0.5 flex shrink-0 items-center gap-0.5">
											{canRefresh && (
												<Hint label="Refresh from disk" side="top">
													<button
														type="button"
														aria-label={`Refresh ${att.source.title} from disk`}
														data-testid={`materials-refresh-${att.corpusSourceId}`}
														disabled={busy || refreshingId !== null}
														onClick={() => void handleRefreshSource(att)}
														className="flex size-6 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)] disabled:opacity-45"
													>
														{isRefreshing ? (
															<BrailleSpinner decorative className="text-[var(--ink)]" />
														) : (
															<RefreshCwIcon aria-hidden="true" className="size-3.5" />
														)}
													</button>
												</Hint>
											)}
											<Hint label={`Remove from ${scopeLabel}`} side="top">
												<button
													type="button"
													aria-label={`Remove ${att.source.title} from ${scopeLabel}`}
													data-testid={`materials-remove-${att.corpusSourceId}`}
													onClick={() => handleScheduleDetach(att)}
													className="flex size-6 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--miss)]"
												>
													<Trash2Icon aria-hidden="true" className="size-3.5" />
												</button>
											</Hint>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</MenuShell>
			)}

			{(activeUndoToast || notice) && (
				<div
					role="status"
					aria-live="polite"
					data-testid={activeUndoToast ? "materials-undo-toast" : "materials-notice-toast"}
					className="pointer-events-auto fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] px-4 py-2.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
				>
					{activeUndoToast ? (
						<>
							<div className="min-w-0">
								<p className="font-medium">
									Removed “<ClassroomText variant="inline">{activeUndoToast.title}</ClassroomText>” from{" "}
									{scopeLabel}
								</p>
								<p className="text-xs text-[var(--dust)]">
									Your file, past lessons, and Your Sky stay untouched.
								</p>
							</div>
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="materials-undo-button"
								onClick={() => handleUndoDetach(activeUndoToast.sourceId)}
								className="h-7 shrink-0 gap-1 px-2.5 text-xs"
							>
								<Undo2Icon aria-hidden="true" className="size-3" />
								<span>Undo</span>
							</Button>
						</>
					) : (
						<span>{notice ? <ClassroomText variant="inline">{notice}</ClassroomText> : null}</span>
					)}
				</div>
			)}
		</>
	);
}
