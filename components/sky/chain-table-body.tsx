"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
	chainsForSelection,
	chainSourceDirectory,
	folderEntryCheck,
	fuzzyScore,
	sessionModeWritesToSky,
	skySelectionConnections,
	sourceFileLabel,
	type GraphChain,
	type GraphNode,
	type SourceDirectory,
} from "@/src/core";
import { sourceNameMatches, SourceFolderTree, type OrganizationChange } from "@/components/source-folder-tree";
import { useChainNavigation } from "@/components/chain-navigation";
import { NotebookInlineInput } from "@/components/notebook-picker";
import { VOICE } from "@/components/teacher-voice";
import { ChainTableColumns, ChainTableHeader, type ChainSort, type ChainSortCol } from "./chain-table-header";
import { ChainClusterRow, type ClusterGroup } from "./chain-table-row";
import { ChainSelectionBar } from "./chain-selection-bar";

/** Pure body of the All-Ideas / ChainTable surface (state arrives via props). */
export function ChainTableBody({
	nodes,
	chains: storedChains,
	sessions,
	fileSources,
	query,
	onQuery,
	sort,
	onSort,
	selection,
	expandedClusters,
	expandedChains,
	onToggleCluster,
	onToggleChain,
	onToggleNodes,
	onClear,
	onDelete,
	onClose,
	selectMode,
	onSelect,
	ideaSelectActive = false,
	onToggleIdeaSelect,
	directory: fullDirectory,
	onOrganizationChange,
	selectedFolders = new Set<string>(),
	selectedSources = new Set<string>(),
	onToggleSource = () => {},
	onToggleFolder = () => {},
	keyboardActive = true,
	sourceInventoryPending = false,
	pickerChrome = false,
	sourceFilter = "all",
	onSourceFilter,
}: {
	sourceInventoryPending?: boolean;
	pickerChrome?: boolean;
	keyboardActive?: boolean;
	sourceFilter?: "all" | "lesson" | "notes";
	onSourceFilter?: (next: "all" | "lesson" | "notes") => void;
	directory?: SourceDirectory;
	onOrganizationChange?: OrganizationChange;
	selectedFolders?: ReadonlySet<string>;
	selectedSources?: ReadonlySet<string>;
	onToggleSource?: (id: string, next: boolean) => void;
	onToggleFolder?: (id: string, next: boolean) => void;
	nodes: GraphNode[];
	chains: GraphChain[];
	sessions: Record<string, string>;
	fileSources: Record<string, string>;
	query: string;
	onQuery: (v: string) => void;
	sort: ChainSort;
	onSort: (col: ChainSortCol) => void;
	selection: ReadonlySet<string>;
	expandedClusters: ReadonlySet<string>;
	expandedChains: ReadonlySet<string>;
	onToggleCluster: (key: string, open?: boolean) => void;
	onToggleChain: (id: string) => void;
	onToggleNodes: (ids: string[], next: boolean) => void;
	onClear: () => void;
	onDelete: () => void;
	onClose: () => void;
	selectMode?: boolean;
	onSelect?: () => void;
	ideaSelectActive?: boolean;
	onToggleIdeaSelect?: () => void;
}) {
	const [creatingFolder, setCreatingFolder] = useState(false);
	const pickingIdeas = Boolean(selectMode || ideaSelectActive);
	const showCheckboxes = Boolean(pickingIdeas || selectedSources.size > 0 || selectedFolders.size > 0);
	const tableRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const navigation = useChainNavigation(tableRef, searchRef, keyboardActive);
	const deferredQuery = useDeferredValue(query);

	const [searchFolds, setSearchFolds] = useState({ query: deferredQuery, ids: new Set<string>() });
	useEffect(() => { setSearchFolds({ query: deferredQuery, ids: new Set() }); }, [deferredQuery]);
	const foldedClusters = searchFolds.query === deferredQuery ? searchFolds.ids : new Set<string>();
	const toggleCluster = (id: string) => {
		if (!deferredQuery.trim()) { onToggleCluster(id); return; }
		setSearchFolds((previous) => {
			const ids = new Set(previous.query === deferredQuery ? previous.ids : []);
			if (ids.has(id)) ids.delete(id); else ids.add(id);
			return { query: deferredQuery, ids };
		});
	};

	const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
	const directory = useMemo(() => fullDirectory && chainSourceDirectory(fullDirectory), [fullDirectory]);
	const hiddenSourceIds = useMemo(
		() => new Set(fullDirectory?.sources.filter((s) => s.kind === "chat" && !sessionModeWritesToSky(s.chatKind)).map((s) => s.id)),
		[fullDirectory],
	);
	const sourceRecords = useMemo(() => new Map(directory?.sources.map((s) => [s.id, s])), [directory]);
	const matchesSource = useCallback(
		(birth: string) =>
			sourceNameMatches(
				directory,
				birth,
				sourceRecords.get(birth)?.label ?? sessions[birth] ?? (fileSources[birth] === undefined ? null : sourceFileLabel(fileSources[birth])),
				deferredQuery,
			),
		[directory, sourceRecords, sessions, fileSources, deferredQuery],
	);

	const chains = useMemo(() => chainsForSelection(nodes, storedChains), [nodes, storedChains]);
	const sourceChains = useMemo(
		() => chains.filter((chain) => !hiddenSourceIds.has(byId.get(chain.conclusion)?.provenance[0]?.chatId ?? "")),
		[chains, byId, hiddenSourceIds],
	);
	const searching = deferredQuery.trim() !== "";
	const allSourceNodes = useMemo(() => {
		const membership = new Map<string, Set<string>>();
		for (const chain of sourceChains) {
			const birth = byId.get(chain.conclusion)?.provenance[0]?.chatId;
			if (!birth) continue;
			const members = membership.get(birth) ?? new Set<string>();
			for (const id of [...chain.premises, chain.conclusion]) members.add(id);
			membership.set(birth, members);
		}
		return membership;
	}, [sourceChains, byId]);

	const visibleChains = useMemo(() => {
		if (!searching) return sourceChains;
		const scored = sourceChains
			.map((chain) => {
				const birth = byId.get(chain.conclusion)?.provenance[0]?.chatId;
				let best: number | null = birth && matchesSource(birth) ? 0 : null;
				for (const id of [...chain.premises, chain.conclusion]) {
					const node = byId.get(id);
					if (!node) continue;
					const s = fuzzyScore(deferredQuery, node.name, node.statement, ...node.aliases);
					if (s === null) continue;
					if (best === null || s > best) best = s;
				}
				return best === null ? null : { chain, best };
			})
			.filter((r): r is { chain: (typeof chains)[number]; best: number } => r !== null);
		return scored
			.sort((a, b) => b.best - a.best || (a.chain.id < b.chain.id ? -1 : 1))
			.map(({ chain }) => chain);
	}, [sourceChains, byId, deferredQuery, searching, matchesSource]);

	const groups = useMemo(() => {
		if (sourceInventoryPending) return [];
		const map = new Map<string, ClusterGroup>();
		for (const source of directory?.sources ?? []) {
			if (searching && !matchesSource(source.id)) continue;
			map.set(source.id, {
				key: source.id,
				birth: source.id,
				label: source.label,
				kind: source.kind === "missing" ? null : source.kind,
				chains: [],
				nodeIds: [],
				newestCreatedAt: "",
			});
		}
		for (const chain of visibleChains) {
			const conclusion = byId.get(chain.conclusion);
			const birth = conclusion?.provenance[0]?.chatId ?? null;
			const key = birth ?? "\0unlabeled";
			let group = map.get(key);
			if (!group) {
				const label =
					birth === null
						? null
						: sourceRecords.get(birth)?.label ?? sessions[birth] ?? (fileSources[birth] === undefined ? null : sourceFileLabel(fileSources[birth]));
				const kind =
					birth === null ? null : sessions[birth] !== undefined ? "chat" : fileSources[birth] !== undefined ? "notes" : null;
				group = { key, birth, label, kind, chains: [], nodeIds: [], newestCreatedAt: "" };
				map.set(key, group);
			}
			group.chains.push(chain);
			for (const id of [...chain.premises, chain.conclusion]) {
				if (!group.nodeIds.includes(id)) group.nodeIds.push(id);
				const createdAt = byId.get(id)?.createdAt ?? "";
				if (createdAt > group.newestCreatedAt) group.newestCreatedAt = createdAt;
			}
		}
		const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
		const placements = directory?.organization.placements ?? {};
		const rawList = [...map.values()].filter((group) => {
			if (group.kind !== "chat" || group.chains.length > 0 || group.nodeIds.length > 0) return true;
			return Boolean(group.birth && placements[group.birth]?.folderId);
		});
		const list =
			sourceFilter === "all"
				? rawList
				: rawList.filter((group) => (sourceFilter === "notes" ? group.kind === "notes" : group.kind === "chat"));
		for (const group of list) if (!group.newestCreatedAt && group.birth) group.newestCreatedAt = sourceRecords.get(group.birth)?.createdAt ?? "";

		const nameKey = (g: ClusterGroup) => g.label ?? "\uffff";
		const cmpName = (a: ClusterGroup, b: ClusterGroup) => collator.compare(nameKey(a), nameKey(b)) * (sort.col === "name" ? sort.dir : 1);
		const cmpProps = (a: ClusterGroup, b: ClusterGroup) =>
			sort.dir === -1 ? b.nodeIds.length - a.nodeIds.length : a.nodeIds.length - b.nodeIds.length;
		const cmpCreated = (a: ClusterGroup, b: ClusterGroup) =>
			sort.dir === -1 ? b.newestCreatedAt.localeCompare(a.newestCreatedAt) : a.newestCreatedAt.localeCompare(b.newestCreatedAt);
		list.sort((a, b) =>
			sort.col === "created" ? cmpCreated(a, b) || cmpName(a, b) : sort.col === "props" ? cmpProps(a, b) || cmpName(a, b) : cmpName(a, b),
		);
		for (const group of list) {
			const chainName = (chain: (typeof chains)[number]) => byId.get(chain.conclusion)?.name ?? chain.conclusion;
			const chainSize = (chain: (typeof chains)[number]) => chain.premises.length + 1;
			const chainDate = (chain: (typeof chains)[number]) => byId.get(chain.conclusion)?.createdAt ?? "";
			const cName = (a: (typeof chains)[number], b: (typeof chains)[number]) => collator.compare(chainName(a), chainName(b)) * (sort.col === "name" ? sort.dir : 1);
			const cProps = (a: (typeof chains)[number], b: (typeof chains)[number]) =>
				sort.dir === -1 ? chainSize(b) - chainSize(a) : chainSize(a) - chainSize(b);
			const cDate = (a: (typeof chains)[number], b: (typeof chains)[number]) =>
				sort.dir === -1 ? chainDate(b).localeCompare(chainDate(a)) : chainDate(a).localeCompare(chainDate(b));
			group.chains.sort((a, b) =>
				sort.col === "created" ? cDate(a, b) || cName(a, b) : sort.col === "props" ? cProps(a, b) || cName(a, b) : cName(a, b),
			);
		}
		return list;
	}, [visibleChains, byId, sessions, fileSources, sort, directory, sourceRecords, searching, matchesSource, sourceInventoryPending, sourceFilter]);

	const derived = useMemo(() => {
		const selectedNodes = [...selection].map((id) => byId.get(id)).filter((n): n is GraphNode => n !== undefined);
		return chainsForSelection(selectedNodes, storedChains);
	}, [selection, byId, storedChains]);

	const selectionConnections = useMemo(
		() => (pickingIdeas && selection.size > 0 ? skySelectionConnections(selection, nodes, storedChains) : { selectedIds: [], relatedIds: [], expandedIds: [] }),
		[pickingIdeas, selection, nodes, storedChains],
	);
	const relatedIdSet = useMemo(() => new Set(selectionConnections.relatedIds), [selectionConnections.relatedIds]);

	const fullySelectedFolders = directory
		? new Set([...selectedFolders].filter((id) => folderEntryCheck(directory, id, { sources: selectedSources, folders: selectedFolders }).checked))
		: selectedFolders;
	const singleSelectedIdea =
		selectionConnections.selectedIds.length === 1 ? byId.get(selectionConnections.selectedIds[0]!) : undefined;
	const isLedgerEmpty =
		nodes.length === 0 &&
		(directory?.organization.folders.length ?? 0) === 0 &&
		(directory?.sources.length ?? 0) === 0;

	return (
		<div
			ref={tableRef}
			tabIndex={-1}
			data-testid="chain-table"
			className="relative flex h-full min-h-0 flex-col text-[var(--chalk)] outline-none [&_[data-chain-nav-active=true]]:bg-[var(--ink-wash)] [&_[data-chain-nav-row]]:outline-none [&_[data-chain-nav-row]]:scroll-mt-8 [&_[data-chain-nav-row]]:scroll-mb-16"
		>
			<ChainTableHeader
				pickerChrome={pickerChrome}
				nodeCount={nodes.length}
				chainCount={chains.length}
				isLedgerEmpty={isLedgerEmpty}
				sourceFilter={sourceFilter}
				onSourceFilter={onSourceFilter}
				canCreateFolder={Boolean(onOrganizationChange)}
				onRequestCreateFolder={() => setCreatingFolder(true)}
				selectMode={selectMode}
				ideaSelectActive={ideaSelectActive}
				onToggleIdeaSelect={onToggleIdeaSelect}
				query={query}
				onQuery={onQuery}
				searchRef={searchRef}
				onClose={onClose}
			/>

			<div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
				<div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-2 py-2 sm:px-6">
					{(!isLedgerEmpty || creatingFolder) && <ChainTableColumns sort={sort} onSort={onSort} />}

					{creatingFolder && onOrganizationChange && (
						<div className="px-3 pt-2" data-testid="new-folder-row">
							<NotebookInlineInput
								ariaLabel={VOICE.notebooks.newAction}
								testId="source-name-input"
								onSubmit={async (name) => {
									const id = await onOrganizationChange({ action: "create-folder", name, parentId: null });
									onQuery("");
									if (id) navigation.focusRow(["folder", id]);
									setCreatingFolder(false);
								}}
								onCancel={() => setCreatingFolder(false)}
							/>
						</div>
					)}
					{groups.length === 0 && (directory?.organization.folders.length ?? 0) === 0 && (
						!searching && nodes.length === 0 ? (
							<div data-testid="chain-table-nomatch" className="flex flex-col items-center justify-center px-6 py-16 text-center">
								<p className="lh-chrome-title text-lg text-[var(--chalk)]">{VOICE.knowledge.emptyTitle}</p>
								<p className="mt-1.5 max-w-sm font-ui text-xs leading-relaxed text-[var(--dust)]">
									{VOICE.knowledge.emptyBody}
								</p>
							</div>
						) : (
							<div data-testid="chain-table-nomatch" className="px-4 pt-4 text-xs text-[var(--dust)]">
								{VOICE.knowledge.indexNoMatch}
							</div>
						)
					)}

					<SourceFolderTree
						groups={groups}
						directory={directory}
						query={deferredQuery}
						sort={sort}
						onAction={onOrganizationChange}
						onFolderCreated={(id, parentId) => {
							onQuery("");
							for (let parent: string | null = parentId; parent !== null; parent = directory?.organization.folders.find((folder) => folder.id === parent)?.parentId ?? null) {
								onToggleCluster(parent, true);
							}
							if (id) navigation.focusRow(["folder", id]);
						}}
						showSelection={showCheckboxes}
						sourceSelection={pickingIdeas ? undefined : { sources: selectedSources, folders: selectedFolders }}
						expanded={expandedClusters}
						collapsedForSearch={foldedClusters}
						onToggleExpanded={toggleCluster}
						selection={selection}
						selectedFolders={selectedFolders}
						onToggleNodes={onToggleNodes}
						onToggleFolder={onToggleFolder}
						allowEmptySelection={!pickingIdeas}
						allSourceNodes={allSourceNodes}
						renderSource={(group, depth) => (
							<ChainClusterRow
								key={group.key}
								group={group}
								depth={depth}
								open={searching ? !foldedClusters.has(group.key) : expandedClusters.has(group.key)}
								byId={byId}
								directory={directory}
								allSourceNodes={allSourceNodes}
								pickingIdeas={pickingIdeas}
								ideaSelectActive={ideaSelectActive}
								showCheckboxes={showCheckboxes}
								selection={selection}
								selectedSources={selectedSources}
								relatedIdSet={relatedIdSet}
								expandedChains={expandedChains}
								onToggleCluster={toggleCluster}
								onToggleChain={onToggleChain}
								onToggleNodes={onToggleNodes}
								onToggleSource={onToggleSource}
								onOrganizationChange={onOrganizationChange}
							/>
						)}
					/>
				</div>
			</div>

			<ChainSelectionBar
				selectMode={selectMode}
				ideaSelectActive={ideaSelectActive}
				selectionCount={selection.size}
				derivedChainCount={derived.length}
				selectedSourceCount={selectedSources.size}
				fullySelectedFolderCount={fullySelectedFolders.size}
				selectionConnections={selectionConnections}
				singleSelectedIdea={singleSelectedIdea}
				onClear={onClear}
				onDelete={onDelete}
				onSelect={onSelect}
				onClose={onClose}
			/>
		</div>
	);
}
