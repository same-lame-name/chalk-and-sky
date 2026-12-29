"use client";

/**
 * Lifted General Preferences Context (`state` + `actions`, React 19 `use()`).
 *
 * Replaces the retired `components/construction.ts` localStorage split-brain:
 * `developerMode` and `showTeacherThinking` now live in `settings.json`
 * (`GeneralSettings`), seed synchronously on frame 0 from `app/layout.tsx`
 * (zero flash), and synchronize immediately across tabs/windows when
 * `PUT /api/settings/general` lands.
 */

import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FACTORY_SETTINGS, resolveSettings, type GeneralSettings, type UserSettings } from "@/src/core";
import { useNotifyHub } from "@/components/server-events";
import { useSettingsSaved } from "@/components/settings-signal";

export interface GeneralPreferencesState {
	readonly developerMode: boolean;
	readonly showTeacherThinking: boolean;
}

export interface GeneralPreferencesActions {
	onGeneralChange: (delta: GeneralSettings | undefined) => void;
}

export interface GeneralPreferencesContextValue {
	state: GeneralPreferencesState;
	actions: GeneralPreferencesActions;
}

const DEFAULT_STATE: GeneralPreferencesState = {
	developerMode: FACTORY_SETTINGS.general.developerMode,
	showTeacherThinking: FACTORY_SETTINGS.general.showTeacherThinking,
};

const NOOP = () => {};

const GeneralPreferencesContext = createContext<GeneralPreferencesContextValue>({
	state: DEFAULT_STATE,
	actions: { onGeneralChange: NOOP },
});

function normalizeGeneralState(delta: GeneralSettings | undefined): GeneralPreferencesState {
	return {
		developerMode: delta?.developerMode ?? FACTORY_SETTINGS.general.developerMode,
		showTeacherThinking: delta?.showTeacherThinking ?? FACTORY_SETTINGS.general.showTeacherThinking,
	};
}

export function GeneralPreferencesProvider({
	initialGeneral,
	children,
}: {
	initialGeneral?: GeneralSettings;
	children: ReactNode;
}) {
	const [state, setState] = useState<GeneralPreferencesState>(() => normalizeGeneralState(initialGeneral));

	const onGeneralChange = useCallback((delta: GeneralSettings | undefined) => {
		setState(normalizeGeneralState(delta));
	}, []);

	const reloadFromServer = useCallback(() => {
		void fetch("/api/settings")
			.then((res) => (res.ok ? (res.json() as Promise<{ settings?: UserSettings | null }>) : null))
			.then((body) => {
				if (!body) return;
				const resolved = resolveSettings(body.settings ?? null).general;
				setState({
					developerMode: resolved.developerMode,
					showTeacherThinking: resolved.showTeacherThinking,
				});
			})
			.catch(() => {});
	}, []);

	useSettingsSaved((section) => {
		if (section === "general") reloadFromServer();
	});

	const hub = useNotifyHub();
	const reloadRef = useRef(reloadFromServer);
	reloadRef.current = reloadFromServer;
	useEffect(() => {
		if (!hub) return;
		const off = hub.onResync(() => reloadRef.current());
		return () => { off(); };
	}, [hub]);

	const value = useMemo<GeneralPreferencesContextValue>(
		() => ({ state, actions: { onGeneralChange } }),
		[state, onGeneralChange],
	);

	return <GeneralPreferencesContext value={value}>{children}</GeneralPreferencesContext>;
}

export function useGeneralPreferences(): GeneralPreferencesContextValue {
	return use(GeneralPreferencesContext);
}

/** True when Settings → General → Developer mode is ON (default false). */
export function useDeveloperMode(): boolean {
	return use(GeneralPreferencesContext).state.developerMode;
}

/** True when settled turns show the collapsed "Thought it through" fold (default true). */
export function useShowTeacherThinking(): boolean {
	return use(GeneralPreferencesContext).state.showTeacherThinking;
}
