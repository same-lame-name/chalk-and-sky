"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Home } from "@/components/home/home";
import type { HomeGreetingRow } from "@/components/home/home-greeting";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host";
import type { ModelsSettings } from "@/src/core";

export function SettingsRouteView({
	initialConfigured,
	rendering,
	hasRecent,
	initialChats,
	initialNowMs,
	initialModels,
}: {
	initialConfigured: boolean;
	rendering: boolean;
	hasRecent: boolean;
	initialChats?: HomeGreetingRow[];
	initialNowMs?: number;
	initialModels?: ModelsSettings;
}) {
	const router = useRouter();
	const { open, isOpen } = useSettingsDialog();
	const wasOpenRef = useRef(false);
	useEffect(() => {
		open("appearance");
	}, [open]);
	useEffect(() => {
		if (isOpen) {
			wasOpenRef.current = true;
		} else if (wasOpenRef.current) {
			wasOpenRef.current = false;
			notifyNavigationPending("/");
			router.replace("/");
		}
	}, [isOpen, router]);
	return (
		<div className="relative h-dvh">
			<RoomArrivalCurtain label="Opening Settings…" />
			<Home
				initialConfigured={initialConfigured}
				rendering={rendering}
				hasRecent={hasRecent}
				arrivalCurtain={false}
				initialChats={initialChats}
				initialNowMs={initialNowMs}
				initialModels={initialModels}
			/>
		</div>
	);
}
