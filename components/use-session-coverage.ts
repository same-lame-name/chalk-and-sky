"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useActivity } from "@/components/activity-dock";
import { useSettingsSaved } from "@/components/settings-signal";
import {
	fetchGraphRead,
	type GraphRead,
	type SessionCoverage,
} from "@/components/extraction-coverage";

export async function fetchSessionCoverage(chatId: string): Promise<SessionCoverage | null> {
	try {
		const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/coverage`, { cache: "no-store" });
		if (!res.ok) return null;
		const body = (await res.json()) as { coverage?: SessionCoverage | null };
		return body.coverage ?? null;
	} catch {
		return null;
	}
}

/**
 * Shared Sky extraction-coverage polling hook used by both `SkySyncPill`
 * (Board Header) and `CoverageMenuBlock` (Sidebar session menu).
 * Loads coverage + graph settings in parallel, reloads on `graph` settings
 * saves and activity-feed transitions, and polls at 2s strictly while an
 * extraction for `chatId` is running.
 */
export function useSessionCoverage({
	chatId,
	enabled = true,
	refreshKey = 0,
	optimisticRunning = false,
	initialCoverage,
	initialGraphRead,
	onCoverage,
}: {
	chatId: string;
	enabled?: boolean;
	refreshKey?: number;
	optimisticRunning?: boolean;
	initialCoverage?: SessionCoverage | null;
	initialGraphRead?: GraphRead | null;
	onCoverage?: (next: SessionCoverage) => void;
}) {
	const { feed, refresh: refreshActivity } = useActivity();
	const [coverage, setCoverage] = useState<SessionCoverage | null | undefined>(() => initialCoverage);
	const [graphRead, setGraphRead] = useState<GraphRead | null>(() => initialGraphRead ?? null);
	const [settingsTick, setSettingsTick] = useState(0);
	const onCoverageRef = useRef(onCoverage);
	onCoverageRef.current = onCoverage;

	const extractionRunningHere = feed.extractions.some((run) => run.chatId === chatId);

	useSettingsSaved((section) => {
		if (section === "graph") setSettingsTick((t) => t + 1);
	});

	const reload = useCallback(async () => {
		if (!enabled) return;
		const [next, nextGraph] = await Promise.all([fetchSessionCoverage(chatId), fetchGraphRead()]);
		if (nextGraph !== null) setGraphRead(nextGraph);
		setCoverage(next);
		if (next !== null) onCoverageRef.current?.(next);
	}, [chatId, enabled]);

	useEffect(() => {
		if (!enabled) return;
		let alive = true;
		void Promise.all([fetchSessionCoverage(chatId), fetchGraphRead()]).then(([next, nextGraph]) => {
			if (!alive) return;
			if (nextGraph !== null) setGraphRead(nextGraph);
			setCoverage(next);
			if (next !== null) onCoverageRef.current?.(next);
		});
		return () => {
			alive = false;
		};
	}, [chatId, enabled, refreshKey, settingsTick, extractionRunningHere]);

	const isRunning = coverage?.running === true || optimisticRunning || extractionRunningHere;
	useEffect(() => {
		if (!enabled || !isRunning) return;
		const timer = window.setInterval(() => void reload(), 2000);
		return () => window.clearInterval(timer);
	}, [enabled, isRunning, reload]);

	return {
		coverage,
		graphRead,
		extractionRunningHere,
		isRunning,
		reload,
		refreshActivity,
	};
}
