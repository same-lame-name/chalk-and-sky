"use client";

import { useRef, type RefObject } from "react";
import {
	File,
	FileArchive,
	FileCode,
	FileImage,
	FileSpreadsheet,
	FileText,
	Folder,
	PencilIcon,
	XIcon,
} from "lucide-react";
import {
	formatAttachmentSize,
	type PluginPendingAttachment,
	type StagedAttachment,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { BrailleSpinner } from "./braille-spinner";
import { FileActionNotice } from "./file-action-notice";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";

function iconForDocument(name: string, kind: StagedAttachment["kind"]) {
	if (kind === "folder") return Folder;
	if (kind === "image") return FileImage;
	const ext = name.split(".").at(-1)?.toLowerCase() ?? "";
	if (/^(png|jpe?g|gif|webp|svg|bmp|avif|heic)$/.test(ext)) return FileImage;
	if (/^(zip|gz|tar|bz2|xz|7z|rar)$/.test(ext)) return FileArchive;
	if (/^(csv|tsv|xlsx?|ods)$/.test(ext)) return FileSpreadsheet;
	if (/^(js|jsx|ts|tsx|mjs|cjs|py|rb|rs|go|c|cpp|h|hpp|java|kt|cs|swift|json|html|css|sh|bash|zsh|yaml|yml|xml|toml|sql|r|lua|php|scala|hs|ml|ex|exs|zig|nim)$/.test(ext)) return FileCode;
	if (/^(pdf|txt|md|markdown|mdx|rst|org|adoc|tex)$/.test(ext)) return FileText;
	return File;
}

/** Single unified attachment shelf ("Bring to the Teacher's Desk") rendered above whichever active input will submit it. */
export function AttachmentTray({
	stagedItems: stagedItemsProp,
	pluginAttachments = [],
	notice: noticeProp,
	noticeSeq: noticeSeqProp,
	highlightedId: highlightedIdProp,
	announcement: announcementProp,
	compact = false,
	onRemoveStaged: onRemoveStagedProp,
	onPreview: onPreviewProp,
	onAnnotate: onAnnotateProp,
	onDismissNotice: onDismissNoticeProp,
	returnFocusRef,
	className,
}: {
	stagedItems?: readonly StagedAttachment[];
	pluginAttachments?: readonly PluginPendingAttachment[];
	notice?: string;
	noticeSeq?: number;
	highlightedId?: string | null;
	announcement?: string;
	compact?: boolean;
	onRemoveStaged?: (id: string) => void;
	onPreview?: (item: StagedAttachment) => void;
	onAnnotate?: (item: StagedAttachment) => void;
	onDismissNotice?: () => void;
	returnFocusRef?: RefObject<HTMLElement | null>;
	className?: string;
}) {
	const draft = useOptionalAttachmentDraft();
	const useDraft = Boolean(draft && draft.meta.enabled);
	const stagedItems = stagedItemsProp ?? (useDraft ? draft!.state.items : []);
	const notice = noticeProp ?? (useDraft ? draft!.state.notice : undefined);
	const noticeSeq = noticeSeqProp ?? (useDraft ? draft!.state.noticeSeq : undefined);
	const highlightedId = highlightedIdProp !== undefined ? highlightedIdProp : (useDraft ? draft!.state.highlightedId : undefined);
	const announcement = announcementProp ?? (useDraft ? draft!.state.announcement : undefined);
	const onRemoveStaged = onRemoveStagedProp ?? (useDraft ? draft!.actions.remove : undefined);
	const onPreview = onPreviewProp ?? (useDraft ? draft!.actions.preview : undefined);
	const onAnnotate = onAnnotateProp ?? (useDraft ? draft!.actions.annotate : undefined);
	const onDismissNotice = onDismissNoticeProp ?? (useDraft ? draft!.actions.dismissNotice : undefined);

	const listRef = useRef<HTMLDivElement>(null);
	const hasCards = stagedItems.length > 0 || pluginAttachments.length > 0;
	if (!hasCards && !notice && !announcement) return null;

	const handOffFocus = (chipIndex: number) => {
		requestAnimationFrame(() => {
			const removes = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-tray-remove="true"]');
			if (removes && removes.length > 0) {
				const target = removes[Math.min(chipIndex, removes.length - 1)];
				target?.focus();
				return;
			}
			returnFocusRef?.current?.focus();
		});
	};

	const totalChipOffset = stagedItems.length;

	return (
		<div
			data-testid="attachment-tray"
			className={cn("flex flex-col gap-1.5", hasCards || notice ? className : undefined)}
		>
			{announcement && (
				<span role="status" aria-live="polite" className="sr-only">
					{announcement}
				</span>
			)}
			{hasCards && (
				<div
					ref={listRef}
					data-testid="pending-attachment-strip"
					className={cn(
						"flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto",
						compact && "gap-1",
					)}
				>
					{stagedItems.map((item, idx) => {
						const DocIcon = iconForDocument(item.name, item.kind);
						const meta =
							item.status === "preparing"
								? (item.statusLabel ?? "Preparing…")
								: item.status === "error"
									? (item.error ?? "Failed")
									: item.kind === "folder"
										? "Folder"
										: formatAttachmentSize(item.sizeBytes);
						const highlighted = highlightedId === item.id;
						const canAnnotate = item.kind === "image" && item.status === "ready" && Boolean(onAnnotate);
						const canPreview = item.kind === "image" && item.status === "ready" && Boolean(item.thumbnailUrl && onPreview);

						return (
							<div
								key={item.id}
								data-testid="attachment-tray-chip"
								title={item.localPath ?? item.name}
								className={cn(
									"group inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border bg-[var(--board-raised)] p-1 pe-1.5 font-ui text-xs text-[var(--chalk)] transition-colors",
									item.status === "error"
										? "lh-notice-arrive border-[color-mix(in_oklab,var(--miss)_55%,var(--line))] bg-[color-mix(in_oklab,var(--miss)_10%,var(--board-raised))] text-[var(--miss)]"
										: "border-[var(--line)] hover:border-[color-mix(in_oklab,var(--ink)_45%,var(--line))]",
									highlighted && "lh-step-arrival border-[var(--ink)]/70 bg-[var(--ink-wash)]",
								)}
							>
								{canPreview ? (
									<button
										type="button"
										onClick={() => onPreview!(item)}
										aria-label={`Preview ${item.name}`}
										className="inline-flex min-w-0 cursor-zoom-in items-center gap-2 rounded-md ps-0.5 text-left transition-colors hover:text-[var(--ink)]"
									>
										<TrayThumbnail item={item} Icon={DocIcon} />
										<TrayLabel name={item.name} meta={meta} />
									</button>
								) : (
									<div className="inline-flex min-w-0 items-center gap-2 ps-0.5">
										<TrayThumbnail item={item} Icon={DocIcon} />
										<TrayLabel name={item.name} meta={meta} error={item.status === "error"} />
									</div>
								)}
								{canAnnotate && (
									<button
										type="button"
										data-testid="attachment-tray-annotate"
										aria-label={`Sketch on ${item.name}`}
										title={`Sketch on ${item.name}`}
										onClick={() => onAnnotate!(item)}
										className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]"
									>
										<PencilIcon aria-hidden="true" className="size-3" />
									</button>
								)}
								{onRemoveStaged && (
									<button
										type="button"
										data-tray-remove="true"
										data-testid="attachment-tray-remove"
										aria-label={`Remove ${item.name}`}
										title={`Remove ${item.name}`}
										onClick={() => {
											onRemoveStaged(item.id);
											handOffFocus(idx);
										}}
										className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
									>
										<XIcon aria-hidden="true" className="size-3" />
									</button>
								)}
							</div>
						);
					})}

					{pluginAttachments.map((item, idx) => (
						<div
							key={item.id}
							data-testid="pending-attachment-chip"
							className="group inline-flex max-w-[260px] items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] p-1 pe-1.5 font-ui text-xs text-[var(--chalk)] transition-colors hover:border-[color-mix(in_oklab,var(--ink)_45%,var(--line))]"
						>
							{item.onOpen ? (
								<button
									type="button"
									data-testid="pending-attachment-open"
									onClick={item.onOpen}
									className="inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:text-[var(--ink)]"
								>
									<PluginThumb url={item.thumbnailDataUrl} alt={item.label} />
									<span className="truncate font-medium">{item.label}</span>
									<span className="shrink-0 text-[length:var(--lh-ui-micro)] text-[var(--dust)] group-hover:text-[var(--ink)]">Edit</span>
								</button>
							) : (
								<span className="inline-flex min-w-0 items-center gap-2 px-1 py-0.5">
									<PluginThumb url={item.thumbnailDataUrl} alt={item.label} />
									<span className="truncate font-medium">{item.label}</span>
								</span>
							)}
							{item.onRemove && (
								<button
									type="button"
									data-tray-remove="true"
									data-testid="pending-attachment-remove"
									aria-label={`Remove ${item.label}`}
									title={`Remove ${item.label}`}
									onClick={() => {
										item.onRemove!();
										handOffFocus(totalChipOffset + idx);
									}}
									className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
								>
									<XIcon aria-hidden="true" className="size-3" />
								</button>
							)}
						</div>
					))}
				</div>
			)}

			{notice && (
				<FileActionNotice
					key={noticeSeq ?? notice}
					seq={noticeSeq}
					message={notice}
					onDismiss={onDismissNotice}
					testId="attachment-tray-notice"
				/>
			)}
		</div>
	);
}

function TrayThumbnail({
	item,
	Icon,
}: {
	item: StagedAttachment;
	Icon: typeof File;
}) {
	if (item.status === "preparing") {
		return (
			<span
				aria-hidden="true"
				className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--line)] bg-[var(--board)] text-[var(--ink)]"
			>
				<BrailleSpinner />
			</span>
		);
	}
	if (item.thumbnailUrl) {
		return (
			// eslint-disable-next-line @next/next/no-img-element -- local object URL or base64 image preview
			<img
				src={item.thumbnailUrl}
				alt={item.name}
				className="h-7 w-10 shrink-0 rounded border border-[var(--line)] bg-[var(--board)] object-cover"
			/>
		);
	}
	return (
		<span
			aria-hidden="true"
			className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--line)] bg-[var(--ink-wash)] text-[var(--ink)]"
		>
			<Icon className="size-3.5" />
		</span>
	);
}

function TrayLabel({ name, meta, error }: { name: string; meta: string; error?: boolean }) {
	return (
		<span className="flex min-w-0 flex-col leading-tight">
			<span className="max-w-[140px] truncate font-medium">{name}</span>
			{meta && (
				<span className={cn("truncate text-[length:var(--lh-ui-micro)]", error ? "text-[var(--miss)]" : "text-[var(--dust)]")}>
					{meta}
				</span>
			)}
		</span>
	);
}

function PluginThumb({ url, alt }: { url?: string; alt: string }) {
	if (url) {
		return (
			// eslint-disable-next-line @next/next/no-img-element -- in-memory base64 canvas thumbnail
			<img
				src={url}
				alt={alt}
				className="h-7 w-10 shrink-0 rounded border border-[var(--line)] bg-[var(--board)] object-cover"
			/>
		);
	}
	return (
		<span
			aria-hidden="true"
			className="inline-flex h-7 w-9 shrink-0 items-center justify-center rounded border border-[var(--line)] bg-[var(--board)] text-[var(--ink)]"
		>
			<FileImage className="size-3.5" />
		</span>
	);
}
