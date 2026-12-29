"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ChatKind } from "@/src/core";

interface ActiveSessionKindValue {
	kind: ChatKind | null;
	setKind: (kind: ChatKind | null) => void;
}

const ActiveSessionKindContext = createContext<ActiveSessionKindValue>({
	kind: null,
	setKind: () => {},
});

/** Tracks the active session's kind (`teach` | `practice` | `arena`) so RoomRail highlights the right door. */
export function ActiveSessionProvider({ children }: { children: ReactNode }) {
	const [kind, setKind] = useState<ChatKind | null>(null);
	const value = useMemo(() => ({ kind, setKind }), [kind]);
	return <ActiveSessionKindContext.Provider value={value}>{children}</ActiveSessionKindContext.Provider>;
}

export function useActiveSessionKind(): ChatKind | null {
	return useContext(ActiveSessionKindContext).kind;
}

export function useRegisterActiveSessionKind(kind: ChatKind): void {
	const { setKind } = useContext(ActiveSessionKindContext);
	useEffect(() => {
		setKind(kind);
		return () => setKind(null);
	}, [kind, setKind]);
}
