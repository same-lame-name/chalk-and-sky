"use client";

import { useCallback, useEffect, useState } from "react";
import type { ModelCatalogRefreshOutcome, ModelCatalogResponse } from "@/src/core";
import { onSettingsSaved } from "@/components/settings-signal";

// Shared stale-while-revalidate catalog. Metadata refreshes retain the last
// good snapshot; connection changes clear selectable models immediately.
let catalogCache: ModelCatalogResponse | undefined;
let catalogError = false;
let catalogErrorMessage: string | null = null;
let catalogRemoteWarning: string | null = null;
let catalogLastOutcome: ModelCatalogRefreshOutcome | null = null;
let lastRequestWasForce = false;
let catalogInflight: Promise<void> | undefined;
let catalogInflightIsManual = false;
let catalogInflightStartedAt = 0;
let catalogGeneration = 0;
let stopCatalogSignals: (() => void) | undefined;
const catalogReaders = new Set<() => void>();
const publishCatalog = () => { for (const reader of catalogReaders) reader(); };

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
	try {
		const data = (await response.json()) as { error?: unknown; message?: unknown };
		if (typeof data.error === "string" && data.error.trim()) return data.error.trim();
		if (typeof data.message === "string" && data.message.trim()) return data.message.trim();
	} catch {}
	return fallback;
}

function fetchCatalog(revalidate = false, coalesce = false, force = false): void {
	if (revalidate) {
		// Coalesce bursty automatic revalidations launched within the same window;
		// explicit caller refresh() always starts a fresh request.
		if (coalesce && !force && catalogInflight && Date.now() - catalogInflightStartedAt < 250) return;
		catalogGeneration++;
		catalogInflight = undefined;
	}
	if (catalogInflight) return;
	const generation = catalogGeneration;
	catalogInflightStartedAt = Date.now();
	lastRequestWasForce = force;
	catalogInflightIsManual = force;
	catalogError = false;
	catalogErrorMessage = null;
	if (force) {
		catalogRemoteWarning = null;
		catalogLastOutcome = null;
	}
	const req = (force
		? fetch("/api/models", { method: "POST" }).then(async (r) => {
			if (!r.ok) {
				throw new Error(await readErrorMessage(r, "Couldn't refresh the model catalog. Check your connection and try again."));
			}
			const body = (await r.json()) as {
				catalog?: ModelCatalogResponse;
				outcome?: ModelCatalogRefreshOutcome;
				remoteWarning?: string;
			};
			if (!body.catalog) throw new Error("Couldn't refresh the model catalog. Check your connection and try again.");
			return {
				catalog: body.catalog,
				outcome: body.outcome ?? "updated",
				remoteWarning: typeof body.remoteWarning === "string" && body.remoteWarning.trim() ? body.remoteWarning.trim() : null,
			};
		})
		: fetch("/api/models").then(async (r) => {
			if (!r.ok) {
				throw new Error(await readErrorMessage(r, "Couldn't load the model catalog. Check your connection and try again."));
			}
			return {
				catalog: (await r.json()) as ModelCatalogResponse,
				outcome: null as ModelCatalogRefreshOutcome | null,
				remoteWarning: null as string | null,
			};
		}))
		.then((res) => {
			if (generation === catalogGeneration) {
				catalogCache = res.catalog;
				catalogError = false;
				catalogErrorMessage = null;
				catalogRemoteWarning = res.remoteWarning;
				if (force) catalogLastOutcome = res.outcome;
			}
		})
		.catch((err: unknown) => {
			if (generation === catalogGeneration) {
				catalogError = true;
				catalogErrorMessage = err instanceof Error && err.message.trim()
					? err.message.trim()
					: force
						? "Couldn't refresh the model catalog. Check your connection and try again."
						: "Couldn't load the model catalog. Check your connection and try again.";
				catalogRemoteWarning = null;
				if (force) catalogLastOutcome = null;
			}
		})
		.finally(() => {
			if (generation === catalogGeneration) {
				catalogInflight = undefined;
				catalogInflightIsManual = false;
				publishCatalog();
			}
		});
	catalogInflight = req;
	publishCatalog();
}

export interface UseModelCatalogResult {
	catalog: ModelCatalogResponse | undefined;
	failed: boolean;
	errorMessage: string | null;
	remoteWarning: string | null;
	lastOutcome: ModelCatalogRefreshOutcome | null;
	/** True while any catalog fetch (background GET or manual POST) is in flight. */
	refreshing: boolean;
	/** True ONLY while an explicit user-triggered `refresh({ force: true })` POST is in flight. */
	manualRefreshing: boolean;
	refresh: (opts?: { force?: boolean }) => void;
}

export function useModelCatalog(): UseModelCatalogResult {
	const [snapshot, setSnapshot] = useState(() => ({
		catalog: catalogCache,
		failed: catalogError,
		errorMessage: catalogErrorMessage,
		remoteWarning: catalogRemoteWarning,
		lastOutcome: catalogLastOutcome,
		refreshing: catalogInflight !== undefined,
		manualRefreshing: catalogInflight !== undefined && catalogInflightIsManual,
	}));
	useEffect(() => {
		const first = catalogReaders.size === 0;
		const read = () => setSnapshot({
			catalog: catalogCache,
			failed: catalogError,
			errorMessage: catalogErrorMessage,
			remoteWarning: catalogRemoteWarning,
			lastOutcome: catalogLastOutcome,
			refreshing: catalogInflight !== undefined,
			manualRefreshing: catalogInflight !== undefined && catalogInflightIsManual,
		});
		catalogReaders.add(read);
		if (first) {
			stopCatalogSignals = onSettingsSaved((section) => {
				if (section === "keys" || section === "claudeCode" || section === "antigravity") {
					catalogGeneration++;
					catalogInflight = undefined;
					catalogInflightIsManual = false;
					catalogCache = undefined;
					catalogRemoteWarning = null;
					fetchCatalog();
				} else if (section === "models") {
					fetchCatalog(true, false);
				}
			});
			fetchCatalog(true, true);
		} else fetchCatalog();
		read();
		return () => {
			catalogReaders.delete(read);
			if (!catalogReaders.size) {
				stopCatalogSignals?.();
				stopCatalogSignals = undefined;
				catalogGeneration++;
				catalogInflight = undefined;
				catalogInflightIsManual = false;
				catalogInflightStartedAt = 0;
				catalogErrorMessage = null;
				catalogRemoteWarning = null;
				catalogLastOutcome = null;
				lastRequestWasForce = false;
			}
		};
	}, []);
	const refresh = useCallback((opts?: { force?: boolean }) => {
		const force = opts?.force !== undefined ? Boolean(opts.force) : (catalogError && lastRequestWasForce);
		fetchCatalog(true, false, force);
	}, []);
	return { ...snapshot, refresh };
}
