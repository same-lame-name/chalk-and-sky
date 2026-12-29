"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
	ArrowRightIcon,
	ArrowUpLeftIcon,
	CheckIcon,
	ChevronDownIcon,
	CopyIcon,
	FileTextIcon,
	GitMergeIcon,
	MoreHorizontalIcon,
	PencilIcon,
	Trash2Icon,
} from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { useCopyFeedback } from "@/components/clipboard";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import {
	DISABLED_MARKDOWN_REFERENCE_CONTEXT,
	MarkdownReferenceContext,
} from "@/components/platform/markdown-reference-context";
import { SidebarPanel } from "@/components/sidebar-panel";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	propositionSessionHref,
	SIDEBAR_PHYSICS,
	type GraphNode,
	type SidebarMode,
	type SkyNodeConnections,
	type SkyNodeEvidenceSummary,
} from "@/src/core";

export interface SkyIdeaSelection {
	node: GraphNode;
	sourceIds: string[];
}

export interface SkyIdeaPanelProps {
	selected: SkyIdeaSelection | null;
	connections: SkyNodeConnections;
	evidence?: SkyNodeEvidenceSummary | null;
	sessions: Record<string, string>;
	fileSources: Record<string, string>;
	mode: SidebarMode;
	mounted: boolean;
	onClose: () => void;
	onFocusIdea: (id: string) => void;
	possibleDuplicate?: Pick<GraphNode, "id" | "name"> | null;
	onRequestMerge?: (node: Pick<GraphNode, "id" | "name" | "statement">, initialTargetId?: string) => void;
	onRequestDelete: (node: Pick<GraphNode, "id" | "name">) => void;
	onUpdated: (node: GraphNode, graphRevision: number) => void;
	onEditingChange?: (editing: boolean) => void;
	/** Test/showcase helper for rendering inline edit mode directly. */
	defaultEditing?: boolean;
}

const PROSE_CODE_CLASS =
	"[&_[data-streamdown=inline-code]]:[font-size:0.86em] [&_[data-streamdown=inline-code]]:[color:inherit]";

/**
 * Sky Idea Companion — right-hand contextual sidebar built on the unified
 * `SidebarPanel` contract (`inline` push at >= 960px, `overlay` drawer below).
 * Shows the selected idea's explanation, walkable connected ideas (`Builds on`
 * / `Leads to`), source links, inline editing, copy/remove actions, and
 * single-idea or connected-chain Practice / Teach launch actions.
 */
function formatPracticeEvidenceLine(ev: SkyNodeEvidenceSummary): string {
	const parts: string[] = [];
	if (ev.cleanSolves > 0) {
		parts.push(`${ev.cleanSolves} clean ${ev.cleanSolves === 1 ? "solve" : "solves"}`);
	}
	if (ev.hintedSolves > 0) {
		parts.push(`${ev.hintedSolves} with hints`);
	}
	if (ev.misses > 0) {
		parts.push(`${ev.misses} ${ev.misses === 1 ? "miss" : "misses"} to revisit`);
	}
	return parts.join(", ") || `${ev.practiceCount} practiced`;
}

export function SkyIdeaPanel({
	selected,
	connections,
	evidence = null,
	sessions,
	fileSources,
	mode,
	mounted,
	onClose,
	onFocusIdea,
	possibleDuplicate,
	onRequestMerge,
	onRequestDelete,
	onUpdated,
	onEditingChange,
	defaultEditing = false,
}: SkyIdeaPanelProps) {
	const interactions = useOptionalInteractionLayers();
	const parentRefCtx = use(MarkdownReferenceContext);
	const [retained, setRetained] = useState<SkyIdeaSelection | null>(selected);
	const [editing, setEditing] = useState(defaultEditing);
	useFileDropTarget({
		active: editing,
		priority: 350,
		policy: "none",
		label: "Close the idea editor to drop notes onto the sky",
		rejectReason: "Files can't be attached to an idea note — save or cancel editing to drop notes onto the sky.",
	});
	const [draftName, setDraftName] = useState(selected?.node.name ?? "");
	const [draftStatement, setDraftStatement] = useState(selected?.node.statement ?? "");
	const [saving, setSaving] = useState(false);
	const [editError, setEditError] = useState<string | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const [practiceMenuOpen, setPracticeMenuOpen] = useState(false);
	const { copied, copy, reset: resetCopied } = useCopyFeedback(1800);

	const menuAnchorRef = useRef<HTMLButtonElement>(null);
	const practiceMenuAnchorRef = useRef<HTMLButtonElement>(null);
	const nameInputRef = useRef<HTMLInputElement>(null);
	const prevIdRef = useRef<string | null>(selected?.node.id ?? null);

	useEffect(() => {
		if (selected) setRetained(selected);
	}, [selected]);

	// Reset transient edit/menu states whenever the selected idea switches or closes.
	useEffect(() => {
		const nextId = selected?.node.id ?? null;
		if (nextId !== prevIdRef.current) {
			prevIdRef.current = nextId;
			setEditing(false);
			setEditError(null);
			setSaving(false);
			setMenuOpen(false);
			setPracticeMenuOpen(false);
			resetCopied();
		}
		if (!selected) {
			setEditing(false);
			setMenuOpen(false);
			setPracticeMenuOpen(false);
			setEditError(null);
		}
	}, [selected]);

	useEffect(() => {
		onEditingChange?.(editing);
	}, [editing, onEditingChange]);

	useEffect(() => {
		if (!editing) return;
		const el = nameInputRef.current;
		if (el) {
			el.focus();
			el.select();
		}
	}, [editing]);

	useEffect(() => {
		if (!menuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (interactions && !interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="sky-idea-menu"]'))) {
				return;
			}
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (menuAnchorRef.current?.contains(target)) return;
			setMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [menuOpen, interactions]);

	useEffect(() => {
		if (!practiceMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (interactions && !interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="sky-practice-menu"]'))) {
				return;
			}
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (practiceMenuAnchorRef.current?.contains(target)) return;
			setPracticeMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [practiceMenuOpen, interactions]);

	const active = selected ?? retained;
	const isOpen = Boolean(selected);

	const startEdit = () => {
		if (!active) return;
		setMenuOpen(false);
		setDraftName(active.node.name);
		setDraftStatement(active.node.statement);
		setEditError(null);
		setEditing(true);
	};

	const saveEdit = async () => {
		if (!active || saving) return;
		const name = draftName.trim();
		const statement = draftStatement.trim();
		if (!name || !statement) {
			setEditError("Both a name and an explanation are required.");
			return;
		}
		setSaving(true);
		setEditError(null);
		try {
			const res = await fetch(`/api/graph/nodes/${encodeURIComponent(active.node.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name, statement }),
			});
			const body = (await res.json().catch(() => null)) as {
				node?: GraphNode;
				graphRevision?: number;
				code?: string;
				error?: string;
			} | null;
			if (!res.ok || !body?.node) {
				const message =
					body?.code === "extraction_running"
						? VOICE.knowledge.skyBusyEdit
						: body?.error ?? "Couldn't save right now — try again.";
				setEditError(message);
				setSaving(false);
				return;
			}
			onUpdated(body.node, body.graphRevision ?? 0);
			setSaving(false);
			setEditing(false);
		} catch {
			setEditError("Couldn't reach the server — try again.");
			setSaving(false);
		}
	};

	const copyIdea = async () => {
		if (!active) return;
		await copy(`${active.node.name}\n\n${active.node.statement}`);
		setMenuOpen(false);
	};

	const headerTitle = active ? (
		<ClassroomText
			mode="static"
			className={cn(
				PROSE_CODE_CLASS,
				"!h-auto lh-chrome-title font-semibold text-[var(--chalk)] [--font-prose:var(--font-title)] [--lh-prose-size:var(--lh-size-h3)] [--lh-prose-leading:1.3]",
			)}
		>
			{active.node.name}
		</ClassroomText>
	) : (
		VOICE.knowledge.ideaEyebrow
	);

	const headerActions = active ? (
		<>
			<Hint label={VOICE.knowledge.editIdea} side="bottom">
				<button
					type="button"
					data-testid="sky-idea-edit"
					aria-label={VOICE.knowledge.editIdea}
					aria-pressed={editing}
					onClick={() => (editing ? setEditing(false) : startEdit())}
					className={cn(
						"inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors",
						editing
							? "bg-[var(--ink-wash)] text-[var(--ink)]"
							: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]",
					)}
				>
					<PencilIcon aria-hidden="true" className="size-3.5" />
				</button>
			</Hint>
			<Hint label="Idea actions" side="bottom">
				<button
					ref={menuAnchorRef}
					type="button"
					data-testid="sky-idea-menu-button"
					aria-label="Idea actions"
					aria-expanded={menuOpen}
					onClick={() => {
						setPracticeMenuOpen(false);
						setMenuOpen((v) => !v);
					}}
					className={cn(
						"inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors",
						menuOpen
							? "bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] text-[var(--chalk)]"
							: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]",
					)}
				>
					<MoreHorizontalIcon aria-hidden="true" className="size-4" />
				</button>
			</Hint>
		</>
	) : undefined;

	const hasConnections = connections.buildsOn.length > 0 || connections.leadsTo.length > 0;
	const chainCount = connections.chainIds.length;

	const panel = (
		<SidebarPanel
			side="right"
			open={isOpen}
			mode={mode}
			mounted={mounted}
			widthPx={SIDEBAR_PHYSICS.rightWideWidthPx}
			ariaLabel={active?.node.name ?? VOICE.knowledge.ideaEyebrow}
			testId="node-detail-sheet"
			scrimTestId="sky-detail-scrim"
			onClose={onClose}
			title={headerTitle}
			headerActions={headerActions}
			collapseLabel={VOICE.knowledge.closeIdea}
			wcoTopClearance
		>
			{active && (
				<>
					<div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
						{editing ? (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									void saveEdit();
								}}
								onKeyDown={(e) => {
									if (e.key === "Escape") {
										if (interactions && !interactions.isElementEligible(e.currentTarget)) return;
										interactions?.claimEscape(e);
										e.stopPropagation();
										setEditing(false);
									} else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
										e.preventDefault();
										void saveEdit();
									}
								}}
								className="space-y-3"
							>
								<div>
									<label
										htmlFor="sky-idea-name"
										className="block font-ui text-xs font-medium text-[var(--dust)]"
									>
										Name
									</label>
									<input
										id="sky-idea-name"
										ref={nameInputRef}
										data-testid="sky-idea-name-input"
										value={draftName}
										disabled={saving}
										spellCheck={false}
										onChange={(e) => setDraftName(e.target.value)}
										className="lh-student-input mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 py-1.5 outline-none focus:border-[var(--ink)]"
									/>
								</div>
								<div>
									<label
										htmlFor="sky-idea-statement"
										className="block font-ui text-xs font-medium text-[var(--dust)]"
									>
										Explanation
									</label>
									<textarea
										id="sky-idea-statement"
										data-testid="sky-idea-statement-input"
										rows={5}
										value={draftStatement}
										disabled={saving}
										onChange={(e) => setDraftStatement(e.target.value)}
										className="lh-student-input mt-1 w-full resize-y rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 py-2 leading-relaxed outline-none focus:border-[var(--ink)]"
									/>
								</div>
								{editError && (
									<p role="alert" data-testid="sky-idea-edit-error" className="font-ui text-xs text-[var(--miss)]">
										{editError}
									</p>
								)}
								<div className="flex items-center justify-end gap-2 pt-1">
									<button
										type="button"
										data-testid="sky-idea-cancel"
										disabled={saving}
										onClick={() => setEditing(false)}
										className="cursor-pointer rounded-lg px-3 py-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)] disabled:opacity-50"
									>
										{VOICE.knowledge.cancelEdit}
									</button>
									<button
										type="submit"
										data-testid="sky-idea-save"
										disabled={saving}
										className="cursor-pointer rounded-lg bg-[var(--ink)] px-3.5 py-1.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:opacity-50"
									>
										{saving ? VOICE.knowledge.savingIdea : VOICE.knowledge.saveIdea}
									</button>
								</div>
							</form>
						) : (
							<>
								<ClassroomText
									mode="static"
									className={cn(
										PROSE_CODE_CLASS,
										"!h-auto text-[var(--chalk-soft)] [--lh-prose-size:max(14px,calc(var(--lh-prose-size)*0.92))]",
									)}
								>
									{active.node.statement}
								</ClassroomText>

								{evidence && (evidence.practiceCount > 0 || evidence.lessonCheckCount > 0) && (
									<div
										data-testid="sky-idea-evidence"
										className="mt-5 space-y-2 border-t border-[var(--line)]/70 pt-4 font-ui text-xs"
									>
										<p className="font-medium text-[var(--dust)]">Understanding</p>
										{evidence.practiceCount > 0 && (
											<div className="space-y-1">
												<div className="flex items-baseline justify-between gap-2">
													<span className="text-[var(--dust)]">Practice</span>
													<span className="font-medium tabular-nums text-[var(--chalk)]">
														{formatPracticeEvidenceLine(evidence)}
													</span>
												</div>
												{evidence.recentMisconception && (
													<p className="leading-relaxed text-[var(--caution)]">
														Watch for:{" "}
														<ClassroomText variant="inline">
															{evidence.recentMisconception}
														</ClassroomText>
													</p>
												)}
											</div>
										)}
										{evidence.lessonCheckCount > 0 && (
											<div className="space-y-1">
												<div className="flex items-baseline justify-between gap-2">
													<span className="text-[var(--dust)]">Lesson checks</span>
													<span className="tabular-nums text-[var(--chalk-soft)]">
														{evidence.lessonChecksPassed} of {evidence.lessonCheckCount} passed
													</span>
												</div>
												{evidence.recentLessonGap && !evidence.recentMisconception && (
													<p className="leading-relaxed text-[var(--dust)]">
														<ClassroomText variant="inline">{evidence.recentLessonGap}</ClassroomText>
													</p>
												)}
											</div>
										)}
										{evidence.curriculumUnits.length > 0 && (
											<p className="text-[var(--dust)]">
												Part of{" "}
												<ClassroomText variant="inline">
													{evidence.curriculumUnits.join(", ")}
												</ClassroomText>
											</p>
										)}
									</div>
								)}

								{hasConnections && (
									<div
										data-testid="sky-idea-connections"
										className="mt-5 space-y-3 border-t border-[var(--line)]/70 pt-4"
									>
										{connections.buildsOn.length > 0 && (
											<div>
												<p className="font-ui text-xs font-medium text-[var(--dust)]">
													{VOICE.knowledge.buildsOn}
												</p>
												<div className="mt-1.5 flex flex-wrap gap-1.5">
													{connections.buildsOn.map((linked) => (
														<button
															key={linked.id}
															type="button"
															data-testid={`sky-link-${linked.id}`}
															onClick={() => onFocusIdea(linked.id)}
															className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-left font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
														>
															<ArrowUpLeftIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--dust)]" />
															<span className="truncate"><ClassroomText variant="inline">{linked.name}</ClassroomText></span>
														</button>
													))}
												</div>
											</div>
										)}
										{connections.leadsTo.length > 0 && (
											<div>
												<p className="font-ui text-xs font-medium text-[var(--dust)]">
													{VOICE.knowledge.leadsTo}
												</p>
												<div className="mt-1.5 flex flex-wrap gap-1.5">
													{connections.leadsTo.map((linked) => (
														<button
															key={linked.id}
															type="button"
															data-testid={`sky-link-${linked.id}`}
															onClick={() => onFocusIdea(linked.id)}
															className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-left font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
														>
															<span className="truncate"><ClassroomText variant="inline">{linked.name}</ClassroomText></span>
															<ArrowRightIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--dust)]" />
														</button>
													))}
												</div>
											</div>
										)}
									</div>
								)}

								<div
									data-testid="sky-idea-sources"
									className="mt-5 border-t border-[var(--line)]/70 pt-4"
								>
									<p className="font-ui text-xs font-medium text-[var(--dust)]">
										{VOICE.knowledge.whereLearned}
									</p>
									{active.sourceIds.length > 0 ? (
										<div className="mt-2 flex flex-col gap-1">
											{active.sourceIds.map((sourceId) => {
												if (fileSources[sourceId] !== undefined) {
													return (
														<div
															key={sourceId}
															className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-ui text-sm text-[var(--chalk-soft)]"
														>
															<FileTextIcon className="size-3.5 shrink-0 text-[var(--dust)]" />
															<span className="min-w-0 flex-1 truncate">{fileSources[sourceId]}</span>
														</div>
													);
												}
												return (
													<Link
														key={sourceId}
														href={propositionSessionHref(active.node, sourceId)}
														scroll={false}
														className="min-w-0 truncate rounded-lg bg-[var(--board)] px-3 py-2 font-ui text-sm text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)]"
													>
														<ClassroomText variant="inline">{sessions[sourceId] ?? sourceId}</ClassroomText>
													</Link>
												);
											})}
										</div>
									) : (
										<p className="mt-1.5 font-ui text-xs text-[var(--dust)]">{VOICE.knowledge.noSessions}</p>
									)}
								</div>

								{possibleDuplicate && onRequestMerge && (
									<div
										data-testid="sky-idea-duplicate-nudge"
										className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board)] px-3 py-2 font-ui text-xs text-[var(--dust)]"
									>
										<span className="min-w-0 truncate">
											Looks similar to{" "}
											<span className="font-medium text-[var(--chalk)]">
												<ClassroomText variant="inline">{possibleDuplicate.name}</ClassroomText>
											</span>
										</span>
										<button
											type="button"
											onClick={() =>
												onRequestMerge(
													{
														id: active.node.id,
														name: active.node.name,
														statement: active.node.statement,
													},
													possibleDuplicate.id,
												)
											}
											className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--ink)] hover:underline"
										>
											<GitMergeIcon aria-hidden="true" className="size-3" />
											<span>Combine</span>
										</button>
									</div>
								)}
							</>
						)}
					</div>

					<div className="shrink-0 border-t border-[var(--line)] px-4 py-3">
						<div className="flex items-stretch gap-2">
							{chainCount > 1 ? (
								<div className="flex flex-auto items-stretch overflow-hidden rounded-lg bg-[var(--ink)] text-[var(--on-ink)]">
									<Link
										href={`/chat/new?mode=practice&seed=${encodeURIComponent(active.node.id)}&topic=${encodeURIComponent(active.node.name)}`}
										className="flex flex-1 items-center justify-center whitespace-nowrap px-2.5 py-2 font-ui text-sm font-medium transition-opacity hover:opacity-90"
									>
										{VOICE.knowledge.practiceThis}
									</Link>
									<span aria-hidden="true" className="my-1.5 w-px shrink-0 bg-[var(--on-ink)]/25" />
									<button
										ref={practiceMenuAnchorRef}
										type="button"
										data-testid="sky-practice-menu-trigger"
										aria-label={VOICE.knowledge.practiceOptionsAria}
										aria-expanded={practiceMenuOpen}
										aria-haspopup="menu"
										onClick={() => {
											setMenuOpen(false);
											setPracticeMenuOpen((v) => !v);
										}}
										className="flex shrink-0 cursor-pointer items-center justify-center px-2 transition-opacity hover:opacity-85"
									>
										<ChevronDownIcon aria-hidden="true" className="size-3.5" />
									</button>
								</div>
							) : (
								<Link
									href={`/chat/new?mode=practice&seed=${encodeURIComponent(active.node.id)}&topic=${encodeURIComponent(active.node.name)}`}
									className="flex flex-auto items-center justify-center whitespace-nowrap rounded-lg bg-[var(--ink)] px-2.5 py-2 font-ui text-sm font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
								>
									{VOICE.knowledge.practiceThis}
								</Link>
							)}
							<Link
								href={`/chat/new?seed=${encodeURIComponent(active.node.id)}&topic=${encodeURIComponent(active.node.name)}`}
								className="flex flex-auto items-center justify-center whitespace-nowrap rounded-lg border border-[var(--line-strong)] bg-[var(--board)] px-2.5 py-2 font-ui text-sm font-medium text-[var(--chalk)] transition-colors hover:bg-[var(--ink-wash)]"
							>
								{VOICE.knowledge.teachMore}
							</Link>
						</div>
					</div>

					{practiceMenuOpen && chainCount > 1 && (
						<MenuShell
							anchorRef={practiceMenuAnchorRef}
							onClose={() => {
								setPracticeMenuOpen(false);
								return "closed";
							}}
							testid="sky-practice-menu"
							role="menu"
							preferredSide="up"
							menuClass="flex w-52 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs shadow-xl"
						>
							<ContextMenuItem
								testId="sky-practice-single"
								href={`/chat/new?mode=practice&seed=${encodeURIComponent(active.node.id)}&topic=${encodeURIComponent(active.node.name)}`}
								label={VOICE.knowledge.practiceJustThis}
								onClick={() => setPracticeMenuOpen(false)}
							/>
							<ContextMenuItem
								testId="sky-practice-related"
								href={`/chat/new?mode=practice&seed=${encodeURIComponent(connections.chainIds.join(","))}&topic=${encodeURIComponent(active.node.name)}`}
								label={VOICE.knowledge.practiceRelated(chainCount)}
								onClick={() => setPracticeMenuOpen(false)}
							/>
						</MenuShell>
					)}

					{menuOpen && (
						<MenuShell
							anchorRef={menuAnchorRef}
							onClose={() => {
								setMenuOpen(false);
								return "closed";
							}}
							testid="sky-idea-menu"
							role="menu"
							preferredSide="down"
							menuClass="flex w-52 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 text-xs shadow-xl"
						>
							<ContextMenuItem
								icon={copied ? <CheckIcon className="size-3.5 text-[var(--ink)]" /> : <CopyIcon className="size-3.5" />}
								label={copied ? VOICE.knowledge.copiedIdea : VOICE.knowledge.copyIdea}
								testId="sky-idea-copy"
								onClick={() => void copyIdea()}
							/>
							{onRequestMerge && (
								<ContextMenuItem
									icon={<GitMergeIcon className="size-3.5" />}
									label="Combine duplicate star…"
									testId="sky-idea-merge"
									onClick={() => {
										setMenuOpen(false);
										onRequestMerge({
											id: active.node.id,
											name: active.node.name,
											statement: active.node.statement,
										});
									}}
								/>
							)}
							<ContextMenuSeparator />
							<ContextMenuItem
								icon={<Trash2Icon className="size-3.5" />}
								label={VOICE.knowledge.removeFromSky}
								tone="destructive"
								testId="sky-idea-delete"
								onClick={() => {
									setMenuOpen(false);
									onRequestDelete({ id: active.node.id, name: active.node.name });
								}}
							/>
						</MenuShell>
					)}
				</>
			)}
		</SidebarPanel>
	);

	return (
		<MarkdownReferenceContext value={editing ? DISABLED_MARKDOWN_REFERENCE_CONTEXT : parentRefCtx}>
			{panel}
		</MarkdownReferenceContext>
	);
}
