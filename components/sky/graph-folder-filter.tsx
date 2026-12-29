"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FolderIcon, FunnelIcon } from "lucide-react";
import { graphFolderCheck, toggleGraphFolder, type SourceFolder, type SourceOrganization } from "@/src/core";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { useInteractionLayers, type CloseReason } from "@/components/interaction-layers";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { Hint } from "@/components/ui/hint";
import { TreeCheckbox } from "@/components/tree-presentation";
import { CLIENT_PREF_KEYS, readClientPrefJson, writeClientPrefJson } from "@/components/platform/client-prefs";
import { cn } from "@/lib/utils";

/**
 * View-only Sky Notebook filter: ticked notebooks narrow which stars and
 * connections render on the Sky canvas without mutating any data. Choice is
 * persisted per device; deleted notebooks silently drop out.
 */

const STORAGE_KEY = CLIENT_PREF_KEYS.graphFolderFilter;

export function useGraphFolderSelection(organization: SourceOrganization | undefined) {
	const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
	useEffect(() => {
		const ids = readClientPrefJson<string[]>(
			STORAGE_KEY,
			(raw) => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : null),
			[],
		);
		if (ids.length > 0) setSelected(new Set(ids));
	}, []);
	const save = useCallback((next: ReadonlySet<string>) => {
		setSelected(next);
		writeClientPrefJson(STORAGE_KEY, [...next]);
	}, []);
	useEffect(() => {
		if (!organization) return;
		const existing = new Set(organization.folders.map((f) => f.id));
		if ([...selected].some((id) => !existing.has(id))) save(new Set([...selected].filter((id) => existing.has(id))));
	}, [organization, selected, save]);
	return { selected, setSelected: save };
}

export function GraphFolderFilterControl({ organization, listed, selected, onChange }: {
	organization: SourceOrganization;
	/** Notebooks containing stars in Your Sky (subtree). */
	listed: ReadonlySet<string>;
	selected: ReadonlySet<string>;
	onChange: (next: ReadonlySet<string>) => void;
}) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const enterAt = useRef<"first" | "last" | null>(null);
	const interactions = useInteractionLayers();
	const close = useCallback((reason?: CloseReason) => {
		if (reason === "escape") triggerRef.current?.focus({ preventScroll: true });
		setOpen(false);
	}, []);
	const popupLayer = usePopoverDismiss(rootRef, open, close, { layerRootRef: panelRef });
	const controls = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>("[data-folder-filter-control]:not(:disabled)") ?? []);
	useLayoutEffect(() => {
		if (!open || !enterAt.current) return;
		const options = controls();
		(options.at(enterAt.current === "first" ? 0 : -1) ?? panelRef.current)?.focus();
		enterAt.current = null;
	}, [open]);
	const walk = (event: KeyboardEvent<HTMLDivElement>) => {
		const { key } = event;
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
		if (!open ? !interactions.isElementEligible(triggerRef.current) : !interactions.isElementEligible(panelRef.current)) return;
		event.preventDefault();
		event.stopPropagation();
		if (!open) {
			enterAt.current = key === "End" || key === "ArrowUp" ? "last" : "first";
			setOpen(true);
			return;
		}
		const options = controls();
		if (!options.length) return;
		const current = options.indexOf(event.target as HTMLElement);
		const delta = key === "ArrowDown" ? 1 : -1;
		const start = current < 0 ? (delta === 1 ? -1 : 0) : current;
		const index = key === "Home" ? 0 : key === "End" ? options.length - 1 : (start + delta + options.length) % options.length;
		options[index]?.focus();
	};
	const active = new Set([...selected].filter((id) => listed.has(id)));
	const choices = organization.folders.filter((f) => active.has(f.id) && !(f.parentId !== null && active.has(f.parentId)));
	const activeCount = choices.length;
	const soleName = activeCount === 1 ? choices[0]!.name : null;
	const collator = useMemo(() => new Intl.Collator(undefined, { sensitivity: "base", numeric: true }), []);
	const childrenOf = (parentId: string | null): SourceFolder[] => organization.folders
		.filter((f) => f.parentId === parentId && listed.has(f.id))
		.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
	const renderLevel = (parentId: string | null, depth: number): ReactNode => childrenOf(parentId).map((folder) => {
		const check = graphFolderCheck(organization, selected, folder.id, listed);
		return (
			<div key={folder.id}>
				<label data-testid={`graph-folder-option-${folder.id}`} className="flex cursor-pointer items-center gap-1.5 rounded-lg py-1.5 pr-2 transition-colors hover:bg-[var(--ink-wash)] has-[:focus-visible]:bg-[var(--ink-wash)]"
					style={{ paddingLeft: 8 + depth * 18 }}>
					<TreeCheckbox data-folder-filter-control checked={check.checked} indeterminate={check.indeterminate}
						aria-label={`Show notebook ${folder.name}`}
						onChange={(e) => onChange(toggleGraphFolder(organization, selected, folder.id, e.target.checked, listed))} />
					<FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
					<span className="min-w-0 flex-1 truncate font-ui text-xs text-[var(--chalk)]">{folder.name}</span>
				</label>
				{renderLevel(folder.id, depth + 1)}
			</div>
		);
	});
	return (
		<div ref={rootRef} className="lh-no-drag relative" onKeyDown={walk}>
			<Hint label={activeCount > 0 ? "Sky filtered by notebook" : "Filter by notebook"} side="bottom">
				<button
					type="button"
					ref={triggerRef}
					aria-expanded={open}
					aria-label={soleName !== null ? `Notebook filter: ${soleName}` : activeCount > 0 ? `Notebook filter: ${activeCount} selected` : "Filter by notebook"}
					data-testid="graph-folder-filter"
					data-active={activeCount > 0}
					onClick={(event) => {
						if (!open && event.detail === 0) enterAt.current = "first";
						setOpen(!open);
					}}
					className={cn(
						"flex h-9 cursor-pointer items-center gap-1.5 rounded-full font-ui text-xs transition-colors",
						activeCount > 0
							? "border border-[var(--ink)]/55 bg-[var(--board-raised)]/90 px-3 text-[var(--chalk)] shadow-sm backdrop-blur-md"
							: cn("border border-[var(--line)] bg-[var(--board-raised)]/80 px-2.5 backdrop-blur-md hover:border-[var(--line-strong)] hover:text-[var(--chalk)]", open ? "text-[var(--chalk)]" : "text-[var(--dust)]"),
					)}
				>
					<FunnelIcon aria-hidden="true" className={cn("size-3.5 shrink-0", activeCount > 0 && "text-[var(--ink)]")} />
					{soleName !== null
						? <span data-testid="graph-folder-filter-name" className="max-w-36 truncate">{soleName}</span>
						: activeCount > 0
							? <span className="tabular-nums">{activeCount}</span>
							: <span className="hidden sm:inline">Notebooks</span>}
				</button>
			</Hint>
			{open && (
				<div
					ref={panelRef}
					role="group"
					aria-label="Filter by notebook"
					tabIndex={-1}
					data-testid="graph-folder-filter-panel"
					style={{ zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
					className="absolute right-0 top-full mt-2 flex max-h-[60vh] w-64 flex-col rounded-xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_96%,transparent)] p-2 shadow-xl backdrop-blur-md"
				>
					<div className="mb-1 flex items-center justify-between gap-2 px-2">
						<span className="font-ui text-xs font-medium text-[var(--dust)]">Notebooks</span>
						{activeCount > 0 && (
							<button type="button" data-testid="graph-folder-filter-clear" data-folder-filter-control onClick={() => {
								(panelRef.current?.querySelector<HTMLElement>("input[data-folder-filter-control]") ?? panelRef.current)?.focus();
								onChange(new Set());
							}}
								className="cursor-pointer font-ui text-xs text-[var(--ink)] transition-opacity hover:opacity-80">Show all</button>
						)}
					</div>
					<div className="overflow-y-auto">
						{listed.size === 0
							? <p className="px-2 py-1 font-ui text-xs text-[var(--dust)]">No notebooks hold stars yet.</p>
							: renderLevel(null, 0)}
					</div>
				</div>
			)}
		</div>
	);
}
