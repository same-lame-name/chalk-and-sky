"use client";

import { BookIcon, BookOpenIcon, FileTextIcon } from "lucide-react";
import { formatChainLine, type chainsForSelection, type GraphNode, type SourceDirectory } from "@/src/core";
import { EditableSourceName, SourceDragRow, type OrganizationChange } from "@/components/source-folder-tree";
import { chainRow } from "@/components/chain-navigation";
import { ClassroomText } from "@/components/classroom-text";
import { VOICE } from "@/components/teacher-voice";
import {
	TreeCell,
	TreeCheckbox,
	TreeDisclosure,
	TreeGuide,
	TreeSelectionSpacer,
	TreeSeparator,
	treeBranchLayout,
	treeRowLayout,
} from "@/components/tree-presentation";

export interface ClusterGroup {
	key: string;
	birth: string | null;
	label: string | null;
	kind: "chat" | "notes" | null;
	chains: ReturnType<typeof chainsForSelection>;
	nodeIds: string[];
	newestCreatedAt: string;
}

function Expander({ open, onClick, testid, label }: { open: boolean; onClick: () => void; testid: string; label: string }) {
	return <TreeDisclosure open={open} onClick={onClick} data-testid={testid} aria-label={label} />;
}

function RowCheckbox({
	checked,
	disabled = false,
	indeterminate = false,
	className,
	onToggle,
	testid,
	label,
}: {
	checked: boolean;
	disabled?: boolean;
	indeterminate?: boolean;
	className?: string;
	onToggle: (next: boolean) => void;
	testid: string;
	label: string;
}) {
	return (
		<TreeCheckbox
			disabled={disabled}
			checked={checked}
			indeterminate={indeterminate}
			className={className}
			data-testid={testid}
			aria-label={label}
			onChange={(e) => onToggle(e.target.checked)}
		/>
	);
}

export interface ChainClusterRowProps {
	group: ClusterGroup;
	depth: number;
	open: boolean;
	byId: ReadonlyMap<string, GraphNode>;
	directory?: SourceDirectory;
	allSourceNodes: ReadonlyMap<string, ReadonlySet<string>>;
	pickingIdeas: boolean;
	ideaSelectActive: boolean;
	showCheckboxes: boolean;
	selection: ReadonlySet<string>;
	selectedSources: ReadonlySet<string>;
	relatedIdSet: ReadonlySet<string>;
	expandedChains: ReadonlySet<string>;
	onToggleCluster: (key: string) => void;
	onToggleChain: (id: string) => void;
	onToggleNodes: (ids: string[], next: boolean) => void;
	onToggleSource: (id: string, next: boolean) => void;
	onOrganizationChange?: OrganizationChange;
}

/** One source cluster group row plus its nested reasoning chains and expandable proposition statements. */
export function ChainClusterRow({
	group,
	depth,
	open,
	byId,
	directory,
	allSourceNodes,
	pickingIdeas,
	ideaSelectActive,
	showCheckboxes,
	selection,
	selectedSources,
	relatedIdSet,
	expandedChains,
	onToggleCluster,
	onToggleChain,
	onToggleNodes,
	onToggleSource,
	onOrganizationChange,
}: ChainClusterRowProps) {
	const nameOf = (id: string) => byId.get(id)?.name ?? id;
	const dateOf = (id: string) => byId.get(id)?.createdAt.slice(0, 10) ?? "";
	const selectedCount = group.nodeIds.filter((id) => selection.has(id)).length;
	const empty = group.birth === null ? group.nodeIds.length === 0 : !allSourceNodes.get(group.birth)?.size;
	const rowChecked = pickingIdeas
		? selectedCount === group.nodeIds.length && group.nodeIds.length > 0
		: group.birth !== null && selectedSources.has(group.birth);
	const rowIndeterminate = pickingIdeas ? selectedCount > 0 && selectedCount < group.nodeIds.length : false;
	const revealCheckbox = showCheckboxes || rowChecked || rowIndeterminate;

	return (
		<div
			data-testid={`cluster-group-${group.key}`}
			{...treeBranchLayout({ depth, className: "border-b border-transparent", style: { marginLeft: depth * 36 } })}
		>
			{open && group.chains.length > 0 && (
				<TreeGuide selectionColumn depth={0} data-testid={`cluster-thread-${group.key}`} />
			)}
			<SourceDragRow
				{...chainRow(["source", group.key], depth, open)}
				kind="source"
				id={group.key}
				name={group.label ?? "unlabeled"}
				enabled={Boolean(onOrganizationChange && group.birth)}
				{...treeRowLayout({ className: "group/row rounded-lg py-2 transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_4%,transparent)]" })}
			>
				<RowCheckbox
					disabled={pickingIdeas ? group.nodeIds.length === 0 : !directory?.sources.some((s) => s.id === group.birth)}
					checked={rowChecked}
					indeterminate={rowIndeterminate}
					className={!revealCheckbox ? "opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100" : undefined}
					onToggle={(next) => {
						if (pickingIdeas) onToggleNodes(group.nodeIds, next);
						else if (group.birth) onToggleSource(group.birth, next);
					}}
					testid={`cluster-checkbox-${group.key}`}
					label={pickingIdeas ? `Select everything born in ${group.label ?? "unlabeled"}` : `Select source ${group.label ?? "unlabeled"}`}
				/>
				{group.chains.length > 0 ? (
					<Expander open={open} onClick={() => onToggleCluster(group.key)} testid={`cluster-toggle-${group.key}`} label={`Expand cluster ${group.label ?? "unlabeled"}`} />
				) : (
					<span aria-hidden="true" className="inline-block h-5 w-3.5 shrink-0" />
				)}
				<button
					type="button"
					data-source-icon
					data-testid={`source-icon-${group.key}`}
					aria-expanded={group.chains.length > 0 ? open : false}
					aria-label={group.chains.length > 0 ? `Expand source ${group.label ?? "unlabeled"}` : `${group.label ?? "unlabeled"} (no ideas yet)`}
					disabled={group.chains.length === 0}
					onClick={() => { if (group.chains.length > 0) onToggleCluster(group.key); }}
					className={`flex h-5 w-3.5 shrink-0 items-center justify-center rounded ${empty ? "text-[var(--dust-faint)]" : "text-[var(--dust)]"} ${group.chains.length > 0 ? "cursor-pointer transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]" : "cursor-default"}`}
				>
					{group.kind === "notes" ? (
						<FileTextIcon className="size-3.5 shrink-0" />
					) : open ? (
						<BookOpenIcon className="size-3.5 shrink-0" />
					) : (
						<BookIcon className="size-3.5 shrink-0" />
					)}
				</button>
				{onOrganizationChange && group.birth && group.kind !== null ? (
					<EditableSourceName name={group.label ?? ""} muted={empty} onSave={(name) => onOrganizationChange({ action: "rename-source", id: group.birth!, name })} />
				) : (
					<span className={`min-w-0 flex-1 truncate text-sm font-medium${empty ? " text-[var(--dust-faint)]" : ""}`}>
						{group.label ? <ClassroomText variant="inline">{group.label}</ClassroomText> : <span className="text-[var(--dust-faint)]">unlabeled</span>}
					</span>
				)}
				{group.kind === "notes" && (
					<span className="shrink-0 rounded-full border border-[var(--line)] px-1.5 py-0.5 font-ui text-xs font-medium text-[var(--dust)]">
						{VOICE.knowledge.indexNoteBadge}
					</span>
				)}
				<TreeCell widthClassName="w-14" align="right" className={`lh-data text-xs ${group.nodeIds.length === 0 ? "text-[var(--dust-faint)]" : "text-[var(--dust)]"}`}>
					{group.nodeIds.length}
				</TreeCell>
				<TreeCell widthClassName="w-20" align="right" className="lh-data text-xs text-[var(--dust)]">
					{group.newestCreatedAt.slice(0, 10)}
				</TreeCell>
			</SourceDragRow>

			{open &&
				group.chains.map((chain) => {
					const memberIds = [...chain.premises, chain.conclusion];
					const chainOpen = expandedChains.has(chain.id);
					const selectedInChain = memberIds.filter((id) => selection.has(id)).length;
					const conclusionSelected = selection.has(chain.conclusion);
					const conclusionRelated = ideaSelectActive && !conclusionSelected && relatedIdSet.has(chain.conclusion);
					return (
						<div key={chain.id} data-testid={`chain-block-${chain.id}`} {...treeBranchLayout({ className: "lh-chain-block" })}>
							{chainOpen && memberIds.length > 0 && (
								<TreeGuide selectionColumn depth={1} variant="compact" data-testid={`chain-thread-${chain.id}`} />
							)}
							<div
								{...chainRow(["chain", group.key, chain.id], depth + 1, chainOpen)}
								data-testid={`chain-row-${chain.id}`}
								aria-label={formatChainLine(chain, Object.fromEntries([...byId.entries()].map(([id, n]) => [id, { name: n.name }])))}
								{...treeRowLayout({ depth: 1, variant: "compact" })}
							>
								{pickingIdeas ? (
									<RowCheckbox
										checked={selectedInChain === memberIds.length && memberIds.length > 0}
										indeterminate={selectedInChain > 0 && selectedInChain < memberIds.length}
										onToggle={(next) => onToggleNodes(memberIds, next)}
										testid={`chain-checkbox-${chain.id}`}
										label={`Select chain ${nameOf(chain.conclusion)}`}
									/>
								) : (
									<TreeSelectionSpacer />
								)}
								<Expander open={chainOpen} onClick={() => onToggleChain(chain.id)} testid={`chain-toggle-${chain.id}`} label={`Expand chain ${nameOf(chain.conclusion)}`} />
								<div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
									<div className="flex flex-wrap items-center gap-1.5">
										{ideaSelectActive ? (
											<button
												type="button"
												data-testid={`prop-chip-${chain.conclusion}`}
												data-tentative-related={conclusionRelated ? "true" : undefined}
												aria-pressed={conclusionSelected}
												title={conclusionRelated ? "Connected to your selection — included if you practice with related ideas" : undefined}
												onClick={() => onToggleNodes([chain.conclusion], !conclusionSelected)}
												className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-left font-ui text-sm font-medium leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/60 ${
													conclusionSelected
														? "border-[var(--ink)]/65 bg-[var(--ink-wash)] text-[var(--ink)]"
														: conclusionRelated
															? "border-dashed border-[var(--ink)]/55 bg-[color-mix(in_oklab,var(--ink)_8%,var(--board))] text-[var(--chalk)] hover:border-[var(--ink)]"
															: "border-transparent text-[var(--chalk)] hover:border-[var(--line)] hover:bg-[var(--ink-wash)]/45"
												}`}
											>
												<ClassroomText variant="inline">{nameOf(chain.conclusion)}</ClassroomText>
											</button>
										) : (
											<span
												data-testid={`prop-chip-${chain.conclusion}`}
												className="font-ui text-sm font-medium leading-snug text-[var(--chalk)]"
											>
												<ClassroomText variant="inline">{nameOf(chain.conclusion)}</ClassroomText>
											</span>
										)}
									</div>
									{chain.premises.length > 0 && (
										<div className="flex flex-wrap items-center gap-1 text-xs">
											<span className="font-ui text-xs text-[var(--dust)]">
												{VOICE.knowledge.buildsOnPrefix}
											</span>
											{chain.premises.map((id, i) => {
												const premiseSelected = selection.has(id);
												const premiseRelated = ideaSelectActive && !premiseSelected && relatedIdSet.has(id);
												return (
													<span key={id} className="inline-flex items-center gap-1">
														{i > 0 && (
															<span data-testid={`chain-and-${chain.id}-${i}`} aria-hidden="true" className="px-0.5 text-[var(--dust)]">
																+
															</span>
														)}
														{ideaSelectActive ? (
															<button
																type="button"
																data-testid={`prop-chip-${id}`}
																data-tentative-related={premiseRelated ? "true" : undefined}
																aria-pressed={premiseSelected}
																title={premiseRelated ? "Connected to your selection — included if you practice with related ideas" : undefined}
																onClick={() => onToggleNodes([id], !premiseSelected)}
																className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/60 ${
																	premiseSelected
																		? "border-[var(--ink)]/65 bg-[var(--ink-wash)] font-medium text-[var(--ink)]"
																		: premiseRelated
																			? "border-dashed border-[var(--ink)]/55 bg-[color-mix(in_oklab,var(--ink)_8%,var(--board))] text-[var(--chalk)] hover:border-[var(--ink)]"
																			: "border-[var(--line)]/75 bg-[color-mix(in_oklab,var(--board-raised)_75%,var(--board))] text-[var(--chalk-soft)] hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
																}`}
															>
																<ClassroomText variant="inline">{nameOf(id)}</ClassroomText>
															</button>
														) : (
															<span
																data-testid={`prop-chip-${id}`}
																className="rounded-md border border-[var(--line)]/75 bg-[color-mix(in_oklab,var(--board-raised)_75%,var(--board))] px-1.5 py-0.5 text-xs text-[var(--chalk-soft)]"
															>
																<ClassroomText variant="inline">{nameOf(id)}</ClassroomText>
															</span>
														)}
													</span>
												);
											})}
										</div>
									)}
								</div>
								<TreeCell widthClassName="w-14" align="right" className="lh-data text-xs text-[var(--dust)]">
									{memberIds.length}
								</TreeCell>
								<TreeCell widthClassName="w-20" align="right" className="lh-data text-xs text-[var(--dust)]">
									{dateOf(chain.conclusion)}
								</TreeCell>
							</div>

							{chainOpen &&
								memberIds.map((id) => {
									const node = byId.get(id);
									if (!node) return null;
									const propSelected = selection.has(id);
									const propRelated = ideaSelectActive && !propSelected && relatedIdSet.has(id);
									return (
										<div
											key={id}
											{...chainRow(["prop", group.key, chain.id, id], depth + 2)}
											data-testid={`prop-row-${id}`}
											data-tentative-related={propRelated ? "true" : undefined}
											data-chain-statement
											{...treeRowLayout({
												depth: 2,
												variant: "detail",
												className: propRelated
													? "rounded-lg bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]"
													: undefined,
											})}
										>
											{pickingIdeas ? (
												<RowCheckbox
													checked={propSelected}
													onToggle={(next) => onToggleNodes([id], next)}
													testid={`prop-checkbox-${id}`}
													label={`Select node ${node.name}`}
												/>
											) : (
												<TreeSelectionSpacer />
											)}
											<ClassroomText
												mode="static"
												className="min-w-0 flex-1 text-[var(--chalk-soft)] [--lh-prose-size:var(--lh-size-chain-statement)] [--lh-prose-leading:1.55] [&_[data-streamdown=inline-code]]:[font-size:0.86em] [&_[data-streamdown=inline-code]]:[color:inherit]"
											>
												{node.statement}
											</ClassroomText>
											<TreeCell widthClassName="w-14" />
											<TreeCell widthClassName="w-20" />
										</div>
									);
								})}
						</div>
					);
				})}
			<TreeSeparator data-testid={`source-separator-${group.key}`} outside inset={depth === 0 ? 0 : 1} />
		</div>
	);
}
