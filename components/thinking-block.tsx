"use client";

import { ChevronRightIcon } from "lucide-react";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import {
	resolveDisclosureOpen,
	setAllDisclosures,
	useDisclosureState,
} from "@/components/platform/disclosure-store";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { cn } from "@/lib/utils";
import type { ImageContent } from "@earendil-works/pi-ai";
import { SubmittedImages } from "./submitted-images";
import { PathText } from "@/components/file-path-chip";

/** The unified user-thinking row (owner round, 2026-10-05): ONE visual
 *  language for every surface where the learner's own thinking renders —
 *  practice thinking traces, the reading channel lifted above the answered
 *  card, the quiz answer's thinking inside its container. It arrives as
 *  a trigger row in the exact register of the agent's reasoning rows
 *  (muted label + chevron + hover affordance); expanding opens the quote
 *  block — rail, 50% opacity, italics. The italics + the half-opacity
 *  text are the inner-voice signature; the rail marks it as learner
 *  material. No shell, no border: document material, full width.
 *
 *  The glance-level law (owner): user thinking = rail + 50% italic;
 *  agent thinking = no rail.
 *
 *  THE DOCUMENT, ALL-IN (owner rounds two+three, 2026-10-07): no chat
 *  sides — user rows are full-width CARD-COLOR BANDS (the band is the
 *  authorship mark against the agent's transparent prose) with the rail
 *  along the left edge. ONE geometry everywhere, in cards and out: the
 *  band padding is a tight 5px (round three: halved — subtle, not tall),
 *  and the left gap MATCHES it, so the rail fills the rest of the 3ch
 *  inset — total inset stays 3ch (the chevron-alignment law with the
 *  agent's flush rows survives). Round five (owner, 2026-10-07): the
 *  rail narrows again (gap 14px, rail calc(3ch-14px) — the wide rail
 *  was distracting); band padding 4px; pr-4 so the expanded text wraps
 *  EARLY. In-card rows (on the card's own background) take NO band —
 *  the accent step read too light (owner verdict); rail only, identical
 *  heights (`inCard`). `defaultOpen` marks transcript rows, which
 *  arrive EXPANDED (clearly conveyed that the thinking was sent).
 *
 *  ⌘T (toggle-user-thinking) sets EVERY row to one state via the module
 *  store below — one source of truth, no provider tree: rows subscribe on
 *  mount; explicit sets (and only those) stomp individual toggles. */

// ── The ⌘T store (backed by unified platform/disclosure-store.ts) ───────────
export function currentUserThinkingOpen(): boolean {
	return resolveDisclosureOpen("thinking", true);
}

export function setAllUserThinkingOpen(open: boolean) {
	setAllDisclosures("thinking", open);
}

export function ThinkingBlock({
	label = "your thinking",
	text,
	images,
	testId,
	dataCommit,
	defaultOpen = false,
	inCard = false,
}: {
	label?: string;
	text: string;
	images?: readonly Readonly<ImageContent>[];
	testId?: string;
	/** The practice marker's register flag (commit vs nudge). */
	dataCommit?: boolean;
	/** Transcript rows arrive expanded (owner, 2026-10-07). */
	defaultOpen?: boolean;
	/** On the card's own background: tighter vertical spacing. */
	inCard?: boolean;
}) {
	const [open, setOpen] = useDisclosureState("thinking", defaultOpen);
	return (
		<div
			data-testid={testId}
			data-commit={dataCommit === undefined ? undefined : dataCommit ? "true" : "false"}
			style={{ borderLeft: "2px solid color-mix(in oklab, var(--ink) 50%, transparent)" }}
			className={cn(
				"lh-card-enter w-full py-0.5 pl-4 pr-2 [overflow-anchor:none]",
				inCard ? "my-1.5" : "my-3",
			)}
		>
			<button
				type="button"
				data-testid={testId ? `${testId}-trigger` : undefined}
				onClick={(e) => {
					setOpen((v) => !v);
					blurAfterPointerClick(e);
				}}
				aria-expanded={open}
				className="flex w-full cursor-pointer items-center gap-1.5 lh-aside text-[var(--ink)]/85 transition-colors hover:text-[var(--ink)]"
			>
				<span className="flex w-4 shrink-0 items-center justify-center">
					<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0", DISCLOSURE_CHEVRON_CLASS, open ? "rotate-90" : "rotate-0")} />
				</span>
				<span>{label}</span>
			</button>
			<DisclosureMotion open={open} unmountWhenClosed>
				<div>
					{text && (
						<span className="mt-1.5 block whitespace-pre-wrap lh-thinking">
							<PathText text={text} />
						</span>
					)}
					<SubmittedImages images={images} />
				</div>
			</DisclosureMotion>
		</div>
	);
}
