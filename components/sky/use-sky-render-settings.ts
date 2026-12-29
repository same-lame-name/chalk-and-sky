"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RENDER_SETTINGS_EVENT } from "./graph-render-advanced";
import { DEFAULT_RENDER_SETTINGS, sanitizeRenderSettings, type GraphRenderSettings } from "@/src/core";

/**
 * Server-persisted graph render settings (`/api/graph/render-settings`):
 * loads once after mount without clobbering faster local edits, syncs across
 * Settings -> Graph via `RENDER_SETTINGS_EVENT`, and debounces PUTs.
 */
export function useSkyRenderSettings() {
	const [settings, setSettings] = useState<GraphRenderSettings>(DEFAULT_RENDER_SETTINGS);
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const userTouched = useRef(false);
	const pendingPhysicsReheat = useRef(false);
	const serverLoaded = useRef(false);
	const savePending = useRef(false);

	const saveToServer = useCallback((s: GraphRenderSettings) => {
		fetch("/api/graph/render-settings", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(s),
		}).catch((err) => console.error("[graph] settings save failed:", err));
	}, []);

	const changeSettings = useCallback((update: (cur: GraphRenderSettings) => GraphRenderSettings) => {
		userTouched.current = true;
		setSettings((cur) => {
			const next = update(cur);
			if (JSON.stringify(next.physics) !== JSON.stringify(cur.physics)) {
				pendingPhysicsReheat.current = true;
			}
			return next;
		});
	}, []);

	useEffect(() => {
		fetch("/api/graph/render-settings")
			.then((res) => (res.ok ? (res.json() as Promise<unknown>) : null))
			.then((raw) => {
				if (raw !== null && !userTouched.current) setSettings(sanitizeRenderSettings(raw));
			})
			.catch(() => {
				// server unreachable -> in-memory defaults keep working
			})
			.finally(() => {
				serverLoaded.current = true;
				if (savePending.current) {
					savePending.current = false;
					saveToServer(settingsRef.current);
				}
			});
	}, [saveToServer]);

	useEffect(() => {
		const onSettingsSync = (event: Event) => {
			const detail = (event as CustomEvent<GraphRenderSettings>).detail;
			if (!detail) return;
			const next = sanitizeRenderSettings(detail);
			if (JSON.stringify(next.physics) !== JSON.stringify(settingsRef.current.physics)) {
				pendingPhysicsReheat.current = true;
			}
			setSettings(next);
		};
		window.addEventListener(RENDER_SETTINGS_EVENT, onSettingsSync);
		return () => window.removeEventListener(RENDER_SETTINGS_EVENT, onSettingsSync);
	}, []);

	useEffect(() => {
		if (!userTouched.current) return;
		if (!serverLoaded.current) {
			savePending.current = true;
			return;
		}
		const id = setTimeout(() => saveToServer(settings), 400);
		return () => clearTimeout(id);
	}, [settings, saveToServer]);

	return {
		settings,
		changeSettings,
		pendingPhysicsReheat,
	};
}
