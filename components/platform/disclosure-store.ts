"use client";

/**
 * Unified Disclosure Store (Phase 2C — modeled on upstream #801 DisclosureStore
 * and bridged cleanly with `<DisclosureMotion />`).
 *
 * One open/closed coordination store for every collapsible disclosure kind on
 * the classroom board (`thinking`, `why`, `teacherThinking`).
 * - Each block initializes from its kind's active keyboard override (if any for
 *   this page load) or its caller-supplied `defaultOpen`.
 * - A manual click toggles only that individual block.
 * - `setAllDisclosures(kind, open)` / `toggleAllDisclosures(kind, defaultOpen)`
 *   sets every mounted and subsequently-mounted block of that kind for this
 *   page load only (nothing persists across reload).
 * - `applyDisclosureDefault(kind, open)` clears any session keyboard override
 *   and syncs every mounted block when the user changes a preference.
 */

import { useEffect, useState } from "react";

export const DISCLOSURE_KINDS = ["thinking", "why", "teacherThinking"] as const;
export type DisclosureKind = (typeof DISCLOSURE_KINDS)[number];

type Listener = (open: boolean) => void;

const keyboardOverrides: Partial<Record<DisclosureKind, boolean>> = {};
const listeners: Record<DisclosureKind, Set<Listener>> = {
	thinking: new Set(),
	why: new Set(),
	teacherThinking: new Set(),
};

function broadcast(kind: DisclosureKind, open: boolean): void {
	for (const listener of listeners[kind]) listener(open);
}

/** Resolve initial/current state for a disclosure kind (keyboard override beats default). */
export function resolveDisclosureOpen(kind: DisclosureKind, defaultOpen: boolean): boolean {
	return keyboardOverrides[kind] ?? defaultOpen;
}

/** Explicitly set every mounted and future disclosure of `kind` for this page load. */
export function setAllDisclosures(kind: DisclosureKind, open: boolean): void {
	keyboardOverrides[kind] = open;
	broadcast(kind, open);
}

/** Flip all disclosures of `kind` based on current effective state. */
export function toggleAllDisclosures(kind: DisclosureKind, defaultOpen: boolean): boolean {
	const next = !resolveDisclosureOpen(kind, defaultOpen);
	setAllDisclosures(kind, next);
	return next;
}

/** Clear any keyboard override for `kind` and sync mounted blocks to a new setting default. */
export function applyDisclosureDefault(kind: DisclosureKind, open: boolean): void {
	delete keyboardOverrides[kind];
	broadcast(kind, open);
}

/** Subscribe a non-hook consumer to global sets for one disclosure kind. */
export function subscribeDisclosureKind(kind: DisclosureKind, listener: Listener): () => void {
	listeners[kind].add(listener);
	const current = keyboardOverrides[kind];
	if (current !== undefined) listener(current);
	return () => {
		listeners[kind].delete(listener);
	};
}

/** Reset session overrides (for hermetic tests). */
export function resetDisclosureStore(kind?: DisclosureKind): void {
	if (kind) delete keyboardOverrides[kind];
	else {
		for (const k of DISCLOSURE_KINDS) delete keyboardOverrides[k];
	}
}

/** React hook binding one disclosure instance to the shared kind store. */
export function useDisclosureState(kind: DisclosureKind, defaultOpen: boolean) {
	const [open, setOpen] = useState<boolean>(() => resolveDisclosureOpen(kind, defaultOpen));
	useEffect(() => {
		const set = listeners[kind];
		set.add(setOpen);
		const override = keyboardOverrides[kind];
		if (override !== undefined) setOpen(override);
		return () => {
			set.delete(setOpen);
		};
	}, [kind]);
	return [open, setOpen] as const;
}
