"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	chainSourceDirectory,
	folderEntryCheck,
	toggleSourceEntries,
	type GraphChain,
	type GraphNode,
	type SourceDirectory,
	type SourceEntry,
	type SourceEntrySelection,
	type SourceFolder,
} from "@/src/core";
import type { OrganizationChange } from "./source-folder-tree";
import { useServerEvent, useServerResync } from "./server-events";
import { HostSheet } from "@/components/platform/host-sheet";
import { DeleteSourceDialog } from "@/components/delete-source-dialog";
import { ChainTableBody } from "@/components/sky/chain-table-body";
import type { ChainSort, ChainSortCol } from "@/components/sky/chain-table-header";

export { ChainTableBody, type ChainSort, type ChainSortCol };

/**
 * Full-bleed workspace sheet wrapping `ChainTableBody`: owns query, sort,
 * selection, expansion, `/api/graph/sources` directory sync, and `DeleteSourceDialog`.
 */
export function ChainTableOverlay({
	open,
	nodes,
	chains: storedChains,
	sessions,
	fileSources,
	onClose,
	selectMode,
	controlledSelection,
	onSelectionChange,
	keyboardActive = true,
	registerInteraction = true,
	pickerChrome = false,
}: {
	open: boolean;
	pickerChrome?: boolean;
	registerInteraction?: boolean;
	keyboardActive?: boolean;
	nodes: GraphNode[];
	chains: GraphChain[];
	sessions: Record<string, string>;
	fileSources: Record<string, string>;
	onClose: () => void;
	selectMode?: boolean;
	controlledSelection?: ReadonlySet<string>;
	onSelectionChange?: (next: ReadonlySet<string>) => void;
}) {
	const [query, setQuery] = useState("");
	const [sourceFilter, setSourceFilter] = useState<"all" | "lesson" | "notes">("all");
	const [sort, setSort] = useState<ChainSort>({ col: "created", dir: -1 });
	const [internalSelection, setInternalSelection] = useState<ReadonlySet<string>>(() => new Set());
	const [ideaSelectActive, setIdeaSelectActive] = useState(false);
	const [ideaSelection, setIdeaSelection] = useState<ReadonlySet<string>>(() => new Set());
	const [expandedClusters, setExpandedClusters] = useState<ReadonlySet<string>>(() => new Set());
	const [expandedChains, setExpandedChains] = useState<ReadonlySet<string>>(() => new Set());
	const [deletion, setDeletion] = useState<{ sources: SourceEntry[]; folders: SourceFolder[] } | null>(null);
	const deleteOpen = deletion !== null;
	const [directory, setDirectory] = useState<SourceDirectory | undefined>();
	const [directoryPending, setDirectoryPending] = useState(true);
	const visibleDirectory = useMemo(() => directory && chainSourceDirectory(directory), [directory]);
	const [directoryFailure, setDirectoryFailure] = useState("");
	const [entrySelection, setEntrySelection] = useState<SourceEntrySelection>(() => ({ sources: new Set(), folders: new Set() }));

	useEffect(() => {
		if (!visibleDirectory) return;
		setEntrySelection((previous) => {
			const sources = new Set([...previous.sources].filter((id) => visibleDirectory.sources.some((s) => s.id === id)));
			const folders = new Set([...previous.folders].filter((id) => visibleDirectory.organization.folders.some((f) => f.id === id)));
			return sources.size === previous.sources.size && folders.size === previous.folders.size ? previous : { sources, folders };
		});
	}, [visibleDirectory]);

	const requestVersion = useRef(0);
	const directoryOpening = useRef(0);
	const directoryRequest = useRef<AbortController | null>(null);
	const mutationTail = useRef<Promise<unknown>>(Promise.resolve());

	const readDirectory = useCallback(async () => {
		const version = ++requestVersion.current;
		directoryRequest.current?.abort();
		const request = new AbortController();
		directoryRequest.current = request;
		try {
			const response = await fetch("/api/graph/sources", { cache: "no-store", signal: request.signal });
			if (!response.ok) throw new Error("Could not read source organization.");
			const body = (await response.json()) as SourceDirectory;
			if (!request.signal.aborted && version === requestVersion.current) {
				setDirectory(body);
				setDirectoryPending(false);
				setDirectoryFailure("");
			}
		} catch (error) {
			if (!request.signal.aborted && version === requestVersion.current) {
				setDirectoryFailure(error instanceof Error ? error.message : String(error));
			}
		}
	}, []);

	useEffect(() => {
		if (open) void readDirectory();
		return () => {
			requestVersion.current++;
			directoryOpening.current++;
			directoryRequest.current?.abort();
			directoryRequest.current = null;
			setDirectory(undefined);
			setDirectoryPending(true);
			setIdeaSelectActive(false);
			setIdeaSelection(new Set());
		};
	}, [open, readDirectory]);

	useServerEvent("sources-changed", () => { if (open) void readDirectory(); });
	useServerEvent("chats-changed", () => { if (open) void readDirectory(); });
	useServerResync(() => { if (open) void readDirectory(); });

	const changeOrganization: OrganizationChange = (action) => {
		const opening = directoryOpening.current;
		const operation = mutationTail.current.catch(() => {}).then(async () => {
			try {
				const response = await fetch("/api/graph/sources", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(action),
				});
				const body = await response.json();
				if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not save source organization.");
				if (opening === directoryOpening.current) {
					requestVersion.current++;
					setDirectory(body as SourceDirectory);
					setDirectoryPending(false);
					setDirectoryFailure("");
				}
				if (action.action === "rename-source") {
					const entry = (body as SourceDirectory).sources.find((s) => s.id === action.id);
					window.dispatchEvent(new CustomEvent(entry?.kind === "chat" ? "lh:chat-renamed" : "lh:source-renamed", { detail: { id: action.id, title: action.name } }));
				}
				return typeof body.createdFolderId === "string" ? body.createdFolderId : undefined;
			} catch (error) {
				setDirectoryFailure(error instanceof Error ? error.message : String(error));
				throw error;
			}
		});
		mutationTail.current = operation;
		return operation;
	};

	const selectedSources = new Set([...entrySelection.sources].filter((id) => visibleDirectory?.sources.some((s) => s.id === id)));
	const selectedFolders = new Set([...entrySelection.folders].filter((id) => directory?.organization.folders.some((f) => f.id === id)));
	const fullySelectedFolders = new Set(
		[...selectedFolders].filter((id) => visibleDirectory && folderEntryCheck(visibleDirectory, id, { sources: selectedSources, folders: selectedFolders }).checked),
	);
	const toggleEntries = (kind: "source" | "folder", id: string, checked: boolean) => {
		if (visibleDirectory) setEntrySelection((previous) => toggleSourceEntries(visibleDirectory, previous, kind, id, checked));
	};

	const browseIdeaSelect = !selectMode && ideaSelectActive;
	const selection = controlledSelection ?? internalSelection;
	const applySelection = (next: ReadonlySet<string>) => {
		if (onSelectionChange) onSelectionChange(next);
		else setInternalSelection(next);
	};
	const handleToggleIdeaSelect = () => {
		if (browseIdeaSelect) {
			setIdeaSelectActive(false);
			setIdeaSelection(new Set());
			return;
		}
		setEntrySelection({ sources: new Set(), folders: new Set() });
		setIdeaSelectActive(true);
	};

	const handleSheetClose = () => {
		if (browseIdeaSelect) {
			setIdeaSelectActive(false);
			setIdeaSelection(new Set());
			return "handled-without-close" as const;
		}
		onClose();
		return "closed" as const;
	};

	if (!open) return null;

	const toggleNodes = (ids: string[], next: boolean) => {
		const s = new Set(selection);
		for (const id of ids) {
			if (next) s.add(id);
			else s.delete(id);
		}
		applySelection(s);
	};
	const toggleIdeaNodes = (ids: string[], next: boolean) => {
		setIdeaSelection((prev) => {
			const s = new Set(prev);
			for (const id of ids) {
				if (next) s.add(id);
				else s.delete(id);
			}
			return s;
		});
	};
	const toggleIn = (set: ReadonlySet<string>, id: string) => {
		const s = new Set(set);
		if (s.has(id)) s.delete(id);
		else s.add(id);
		return s;
	};

	return (
		<HostSheet
			open={open}
			variant="workspace"
			registerInteraction={registerInteraction}
			interactionEnabled={keyboardActive}
			onClose={handleSheetClose}
			testId="chain-table-overlay"
			className="bg-[var(--board)]"
		>
			{directoryFailure && <p role="alert" className="px-3 py-1 text-xs text-[var(--miss)]">{directoryFailure}</p>}
			<ChainTableBody
				pickerChrome={pickerChrome}
				keyboardActive={keyboardActive && !deleteOpen}
				directory={directory}
				onOrganizationChange={directory ? changeOrganization : undefined}
				selectedFolders={selectedFolders}
				selectedSources={selectedSources}
				onToggleSource={(id, next) => toggleEntries("source", id, next)}
				onToggleFolder={(id, next) => toggleEntries("folder", id, next)}
				sourceInventoryPending={directoryPending}
				nodes={nodes}
				chains={storedChains}
				sessions={sessions}
				fileSources={fileSources}
				query={query}
				onQuery={setQuery}
				sourceFilter={sourceFilter}
				onSourceFilter={setSourceFilter}
				sort={sort}
				onSort={(col) =>
					setSort((prev) =>
						prev.col === col
							? { col, dir: prev.dir === 1 ? -1 : 1 }
							: { col, dir: col === "name" ? 1 : -1 },
					)
				}
				selection={selectMode ? selection : browseIdeaSelect ? ideaSelection : selection}
				expandedClusters={expandedClusters}
				expandedChains={expandedChains}
				onToggleCluster={(key, nextOpen) =>
					setExpandedClusters((prev) => (nextOpen !== undefined && prev.has(key) === nextOpen ? prev : toggleIn(prev, key)))
				}
				onToggleChain={(id) => setExpandedChains((prev) => toggleIn(prev, id))}
				onToggleNodes={browseIdeaSelect ? toggleIdeaNodes : toggleNodes}
				onClear={() => {
					if (selectMode) applySelection(new Set());
					else if (browseIdeaSelect) setIdeaSelection(new Set());
					else setEntrySelection({ sources: new Set(), folders: new Set() });
				}}
				onDelete={() =>
					setDeletion({
						sources: directory?.sources.filter((s) => selectedSources.has(s.id)) ?? [],
						folders: directory?.organization.folders.filter((f) => fullySelectedFolders.has(f.id)) ?? [],
					})
				}
				onClose={onClose}
				selectMode={selectMode}
				onSelect={onClose}
				ideaSelectActive={browseIdeaSelect}
				onToggleIdeaSelect={!selectMode ? handleToggleIdeaSelect : undefined}
			/>
			{!selectMode && (
				<DeleteSourceDialog
					open={deleteOpen}
					sources={deletion?.sources ?? []}
					folders={deletion?.folders ?? []}
					onClose={() => setDeletion(null)}
					onDelete={(deleteSessions) => {
						const opening = directoryOpening.current;
						const operation = mutationTail.current.catch(() => {}).then(async () => {
							let graphRevision: number | undefined;
							try {
								const response = await fetch("/api/graph/sources", {
									method: "DELETE",
									headers: { "Content-Type": "application/json" },
									body: JSON.stringify({
										sourceIds: deletion?.sources.map((s) => s.id) ?? [],
										folderIds: deletion?.folders.map((f) => f.id) ?? [],
										deleteSessions,
									}),
								});
								const body = await response.json();
								if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not delete sources.");
								graphRevision = body.graphRevision;
								if (opening === directoryOpening.current) {
									requestVersion.current++;
									setDirectory(body as SourceDirectory);
									setDirectoryPending(false);
									setDirectoryFailure("");
								}
								setEntrySelection({ sources: new Set(), folders: new Set() });
							} finally {
								void readDirectory();
								window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { graphRevision } }));
							}
						});
						mutationTail.current = operation;
						return operation;
					}}
				/>
			)}
		</HostSheet>
	);
}
