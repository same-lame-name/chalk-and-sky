"use client";

import type { ReactNode } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { HostDialog } from "@/components/host-dialog";
import {
	GLOBAL_SEARCH_LISTBOX_ID,
	GlobalSearchContext,
	globalSearchOptionId,
	splitHighlightSegments,
	useGlobalSearchContext,
	useGlobalSearchController,
} from "./global-search-state";
import {
	GlobalSearchEmpty,
	GlobalSearchFilters,
	GlobalSearchFooter,
	GlobalSearchGroup,
	GlobalSearchItem,
	GlobalSearchResultsBody,
	HighlightedSnippet,
} from "./global-search-results";

export { HighlightedSnippet, splitHighlightSegments };

function GlobalSearchRoot({
	open,
	onClose,
	children,
}: {
	open: boolean;
	onClose: () => void;
	children: ReactNode;
}) {
	const ctxValue = useGlobalSearchController({ open, onClose });

	return (
		<HostDialog
			open={open}
			onClose={() => {
				onClose();
				return "closed";
			}}
			initialFocusRef={ctxValue.meta.inputRef}
			aria-label="Global search"
			backdropProps={{
				"data-testid": "global-search-dialog",
				className: "lh-no-drag fixed inset-0 z-[60] flex items-start justify-center bg-black/45 px-4 pt-[8vh]",
			}}
			frame={
				<div className="lh-no-drag settings-dialog-pop flex min-h-[440px] max-h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-[var(--board-raised)] shadow-2xl" />
			}
		>
			<GlobalSearchContext value={ctxValue}>{children}</GlobalSearchContext>
		</HostDialog>
	);
}

function GlobalSearchInput() {
	const { state, actions, meta } = useGlobalSearchContext();
	const activeDescendant =
		state.navigableCount > 0 ? globalSearchOptionId(state.activeIndex) : undefined;

	return (
		<div className="lh-no-drag flex items-center gap-3 border-b border-[var(--line)] px-4 py-3">
			{state.loading ? (
				<BrailleSpinner decorative className="size-4 shrink-0 text-[var(--ink)]" />
			) : (
				<SearchIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />
			)}
			<input
				ref={meta.inputRef}
				type="text"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={state.navigableCount > 0}
				aria-controls={GLOBAL_SEARCH_LISTBOX_ID}
				aria-activedescendant={activeDescendant}
				value={state.query}
				onChange={(e) => actions.setQuery(e.target.value)}
				placeholder="Search curricula, materials, Your Sky, lessons, and side notes…"
				aria-label="Search curricula, materials, Your Sky, lessons, and side notes"
				data-testid="global-search-input"
				className="lh-no-drag min-w-0 flex-1 bg-transparent font-ui text-[length:var(--lh-ui-group)] text-[var(--chalk)] placeholder:text-[var(--dust)] focus:outline-none"
			/>
			{state.query && (
				<button
					type="button"
					data-testid="global-search-clear"
					onClick={(e) => {
						blurAfterPointerClick(e);
						actions.setQuery("");
						meta.inputRef.current?.focus();
					}}
					className="lh-no-drag cursor-pointer rounded-md px-2 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
				>
					Clear
				</button>
			)}
			<button
				type="button"
				data-testid="global-search-close"
				onClick={(e) => {
					blurAfterPointerClick(e);
					actions.close();
				}}
				aria-label="Close search"
				className="lh-no-drag inline-flex size-7 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
			>
				<XIcon aria-hidden="true" className="size-4" />
			</button>
		</div>
	);
}

export const GlobalSearch = {
	Root: GlobalSearchRoot,
	Input: GlobalSearchInput,
	Filters: GlobalSearchFilters,
	Group: GlobalSearchGroup,
	Item: GlobalSearchItem,
	Empty: GlobalSearchEmpty,
	Footer: GlobalSearchFooter,
};

export function GlobalSearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	return (
		<GlobalSearch.Root open={open} onClose={onClose}>
			<GlobalSearch.Input />
			<GlobalSearch.Filters />
			<GlobalSearchResultsBody />
			<GlobalSearch.Footer />
		</GlobalSearch.Root>
	);
}

export default GlobalSearchDialog;
