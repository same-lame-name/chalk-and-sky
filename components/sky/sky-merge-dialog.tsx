"use client";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { AlertTriangleIcon, GitMergeIcon, SearchIcon, XIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { HostDialog } from "@/components/host-dialog";
import { StableLabel } from "@/components/ui/stable-label";
import type { GraphNode, NodeMergePreview } from "@/src/core";
import { starSimilarityOverlap } from "./sky-helpers";

export interface SkyMergeDialogProps {
	open: boolean;
	sourceNode: (Pick<GraphNode, "id" | "name" | "statement"> & { aliases?: readonly string[] }) | null;
	candidates: readonly GraphNode[];
	initialTargetId?: string | null;
	/** Optional vector-nearest stars for `sourceNode` so semantic duplicates rank first and avoid false "Different ideas?" warnings. */
	semanticSimilar?: ReadonlyArray<{ id: string; score: number }>;
	onClose: () => void;
	onMerged: (targetId: string, graphRevision: number) => void;
}

function lexicalOverlapScore(queryTokens: readonly string[], candidate: GraphNode): number {
	if (queryTokens.length === 0) return 0;
	const hay = `${candidate.name} ${candidate.statement} ${candidate.aliases.join(" ")}`.toLowerCase();
	let score = 0;
	for (const tok of queryTokens) {
		if (candidate.name.toLowerCase().includes(tok)) score += 3;
		else if (hay.includes(tok)) score += 1;
	}
	return score;
}

/**
 * Dedicated lazy-loaded dialog for combining duplicate Sky stars
 * (`POST /api/graph/nodes/merge`).
 */
export function SkyMergeDialog({
	open,
	sourceNode,
	candidates,
	initialTargetId = null,
	semanticSimilar,
	onClose,
	onMerged,
}: SkyMergeDialogProps) {
	const [query, setQuery] = useState("");
	const deferredQuery = useDeferredValue(query);
	const [targetId, setTargetId] = useState<string | null>(initialTargetId);
	const [preview, setPreview] = useState<NodeMergePreview | null>(null);
	const [previewLoading, setPreviewLoading] = useState(false);
	const [merging, setMerging] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) {
			setQuery("");
			setTargetId(null);
			setPreview(null);
			setError(null);
			setMerging(false);
			return;
		}
		setTargetId(initialTargetId ?? null);
	}, [open, initialTargetId]);

	const semanticScoreById = useMemo(() => {
		const map = new Map<string, number>();
		if (semanticSimilar) {
			for (const item of semanticSimilar) {
				map.set(item.id, item.score);
			}
		}
		return map;
	}, [semanticSimilar]);

	const rankedTargets = useMemo(() => {
		if (!sourceNode) return [];
		const others = candidates.filter((n) => n.id !== sourceNode.id && !n.id.startsWith("arg_"));
		const userQuery = deferredQuery.trim().toLowerCase();
		if (userQuery) {
			const tokens = userQuery.split(/\s+/).filter(Boolean);
			return others
				.map((node) => ({ node, score: lexicalOverlapScore(tokens, node) }))
				.filter((item) => item.score > 0)
				.sort((a, b) => b.score - a.score || a.node.name.localeCompare(b.node.name))
				.slice(0, 40)
				.map((item) => item.node);
		}
		const seedTokens = `${sourceNode.name} ${sourceNode.statement}`
			.toLowerCase()
			.split(/\W+/)
			.filter((w) => w.length >= 3);
		return others
			.map((node) => ({
				node,
				sem: semanticScoreById.get(node.id) ?? 0,
				lex: lexicalOverlapScore(seedTokens, node),
			}))
			.sort((a, b) => b.sem - a.sem || b.lex - a.lex || a.node.name.localeCompare(b.node.name))
			.slice(0, 40)
			.map((item) => item.node);
	}, [sourceNode, candidates, deferredQuery, semanticScoreById]);

	useEffect(() => {
		if (!open || !sourceNode || !targetId) {
			setPreview(null);
			return;
		}
		const controller = new AbortController();
		setPreviewLoading(true);
		setError(null);
		fetch("/api/graph/nodes/merge", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sourceId: sourceNode.id, targetId, preview: true }),
			signal: controller.signal,
		})
			.then(async (res) => {
				const data = (await res.json().catch(() => null)) as { preview?: NodeMergePreview; error?: string } | null;
				if (!res.ok || !data?.preview) {
					throw new Error(data?.error ?? "Could not preview merge.");
				}
				setPreview(data.preview);
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setPreview(null);
				setError(err instanceof Error ? err.message : "Could not preview merge.");
			})
			.finally(() => {
				if (!controller.signal.aborted) setPreviewLoading(false);
			});
		return () => controller.abort();
	}, [open, sourceNode, targetId]);

	const selectedTarget = targetId ? candidates.find((n) => n.id === targetId) ?? null : null;
	const targetOverlap = useMemo(
		() => (sourceNode && selectedTarget ? starSimilarityOverlap(sourceNode, selectedTarget) : null),
		[sourceNode, selectedTarget],
	);

	if (!open || !sourceNode) return null;

	const handleConfirm = async () => {
		if (!targetId || merging) return;
		setMerging(true);
		setError(null);
		try {
			const res = await fetch("/api/graph/nodes/merge", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ sourceId: sourceNode.id, targetId }),
			});
			const data = (await res.json().catch(() => null)) as {
				graphRevision?: number;
				error?: string;
				code?: string;
			} | null;
			if (!res.ok) {
				setError(
					data?.code === "extraction_running"
						? "Your Sky is updating right now — try combining again once extraction finishes."
						: data?.error ?? "Couldn't combine right now — try again.",
				);
				setMerging(false);
				return;
			}
			setMerging(false);
			onMerged(targetId, data?.graphRevision ?? 0);
		} catch {
			setError("Couldn't reach the server — try again.");
			setMerging(false);
		}
	};

	return (
		<HostDialog
			open={open && Boolean(sourceNode)}
			onClose={() => {
				if (merging) return "blocked";
				onClose();
				return "closed";
			}}
			aria-labelledby="sky-merge-title"
			backdropProps={{ "data-testid": "sky-merge-dialog" }}
			frame={
				<div className="lh-no-drag flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-[var(--line-strong)] bg-[var(--board-raised)] shadow-2xl" />
			}
		>
				<div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
					<div className="min-w-0">
						<h2 id="sky-merge-title" className="flex items-center gap-2 font-ui text-sm font-medium text-[var(--chalk)]">
							<GitMergeIcon aria-hidden="true" className="size-4 text-[var(--dust)]" />
							<span>Combine duplicate ideas</span>
						</h2>
						<p className="mt-1 truncate font-ui text-xs text-[var(--dust)]">
							Pick the star to keep —{" "}
							<span className="font-medium text-[var(--chalk)]">
								<ClassroomText variant="inline">{sourceNode.name}</ClassroomText>
							</span>{" "}
							becomes an alias.
						</p>
					</div>
					<button
						type="button"
						disabled={merging}
						onClick={onClose}
						aria-label="Close combine dialog"
						className="cursor-pointer rounded-md p-1 text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
					>
						<XIcon aria-hidden="true" className="size-4" />
					</button>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
					<div className="relative">
						<SearchIcon aria-hidden="true" className="pointer-events-none absolute top-2.5 left-3 size-3.5 text-[var(--dust)]" />
						<input
							type="search"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Find the star to keep…"
							aria-label="Find the star to keep"
							data-testid="sky-merge-search"
							className="lh-student-input w-full rounded-lg border border-[var(--line)] bg-[var(--board)] py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[var(--ink)]"
						/>
					</div>

					<div
						className="mt-3 max-h-56 space-y-1 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board)] p-1.5"
						role="listbox"
						aria-label="Candidate stars to keep"
					>
						{rankedTargets.length === 0 ? (
							<p className="px-3 py-4 text-center font-ui text-xs text-[var(--dust)]">
								No matching stars found.
							</p>
						) : (
							rankedTargets.map((node) => {
								const active = node.id === targetId;
								return (
									<button
										key={node.id}
										type="button"
										role="option"
										aria-selected={active}
										data-testid={`sky-merge-candidate-${node.id}`}
										onClick={() => setTargetId(node.id)}
										className={`flex w-full cursor-pointer flex-col rounded-lg px-2.5 py-2 text-left transition-colors ${
											active
												? "bg-[var(--ink-wash)] text-[var(--chalk)]"
												: "text-[var(--chalk)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]"
										}`}
									>
										<span className="font-ui text-xs font-medium">
											<ClassroomText variant="inline">{node.name}</ClassroomText>
										</span>
										<span className="mt-0.5 line-clamp-2 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]">
											<ClassroomText variant="preview" maxChars={160}>{node.statement}</ClassroomText>
										</span>
									</button>
								);
							})
						)}
					</div>

					{selectedTarget && targetOverlap?.looksUnrelated && !semanticScoreById.has(selectedTarget.id) && (
						<div
							role="status"
							data-testid="sky-merge-unrelated-warning"
							className="mt-3 flex items-start gap-2 rounded-xl border border-[color-mix(in_oklab,var(--miss)_45%,var(--line))] bg-[color-mix(in_oklab,var(--miss)_8%,var(--board))] px-3 py-2 font-ui text-xs text-[var(--chalk-soft)]"
						>
							<AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--miss)]" />
							<p className="leading-snug">
								<span className="font-medium text-[var(--chalk)]">Different ideas?</span>{" "}
								Combining is permanent —{" "}
								<span className="font-medium text-[var(--chalk)]">
									<ClassroomText variant="inline">{sourceNode.name}</ClassroomText>
								</span>
								&apos;s text is replaced by{" "}
								<span className="font-medium text-[var(--chalk)]">
									<ClassroomText variant="inline">{selectedTarget.name}</ClassroomText>
								</span>
								.
							</p>
						</div>
					)}

					{selectedTarget && (
						<div
							className="mt-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] px-3 py-2 font-ui text-xs text-[var(--dust)]"
							data-testid="sky-merge-preview"
						>
							{previewLoading ? (
								<p>Checking impact…</p>
							) : preview ? (
								<div className="space-y-0.5">
									<p className="text-[var(--chalk)]">
										{preview.provenanceLinesMerged} source{" "}
										{preview.provenanceLinesMerged === 1 ? "link" : "links"} combined ·{" "}
										{preview.chainsRewritten} {preview.chainsRewritten === 1 ? "connection" : "connections"} kept
										{preview.chainsDropped > 0 ? ` · ${preview.chainsDropped} duplicate pruned` : ""}
									</p>
									<p className="text-[length:var(--lh-ui-micro)]">
										Saved citations and Flashcards linked to either star stay connected.
									</p>
								</div>
							) : null}
						</div>
					)}

					{error && (
						<p role="alert" data-testid="sky-merge-error" className="mt-3 font-ui text-xs text-[var(--miss)]">
							{error}
						</p>
					)}
				</div>

				<div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-5 py-3">
					<button
						type="button"
						disabled={merging}
						onClick={onClose}
						className="cursor-pointer rounded-lg px-3 py-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)] disabled:opacity-50"
					>
						Cancel
					</button>
					<button
						type="button"
						disabled={!targetId || merging || previewLoading}
						onClick={() => void handleConfirm()}
						data-testid="sky-merge-confirm"
						className="cursor-pointer rounded-lg bg-[var(--ink)] px-3.5 py-1.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
					>
						<StableLabel active={merging ? "merging" : "idle"} labels={{ idle: "Combine stars", merging: "Combining…" }} />
					</button>
				</div>
		</HostDialog>
	);
}
