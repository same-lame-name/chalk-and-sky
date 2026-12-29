"use client";

import { createContext, use, useMemo, type ReactNode, type RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import type { ChatKind, Phase3, PlanTree, SessionModeSpec } from "@/src/core";

export interface ChatRoomState {
	readonly chatId: string;
	readonly kind: ChatKind;
	readonly sessionModeSpec: SessionModeSpec;
	readonly sessionPhase: Phase3 | (string & {});
	readonly modeReadOnly: boolean;
	readonly busy: boolean;
	readonly compacting: boolean;
	readonly hasPlan: boolean;
	readonly planTree: PlanTree | null;
	readonly hasActiveCheck: boolean;
	readonly practiceEnded: boolean;
	/** Healthy global strong-slot model when it differs from this room's pinned model (1-click recovery). */
	readonly globalStrongModel?: { readonly provider: string; readonly id: string; readonly thinkingLevel?: string } | null;
}

export interface ChatRoomActions {
	readonly openPlan: () => void;
	readonly openSetup: () => void;
	readonly openSettingsRooms: () => void;
	readonly openSettingsProviders?: () => void;
	readonly openRoomModelPicker?: () => void;
	readonly useGlobalModel?: () => Promise<boolean>;
	readonly syncFromServer: () => Promise<void>;
	readonly sendText: (text: string) => void;
}

export interface ChatRoomMeta {
	readonly scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	readonly sessionFindScopeRef: RefObject<HTMLDivElement | null>;
	readonly composerInputRef: RefObject<HTMLDivElement | null>;
	readonly transcriptColumnRef: RefObject<HTMLDivElement | null>;
}

export interface ChatRoomContextValue {
	readonly state: ChatRoomState;
	readonly actions: ChatRoomActions;
	readonly meta: ChatRoomMeta;
}

export const ChatRoomContext = createContext<ChatRoomContextValue | null>(null);

/**
 * Lifted `{ state, actions, meta }` room provider for active classroom sessions
 * (Teaching, Practice, and any plugin-declared `PluginSessionMode`).
 * Allows room sub-surfaces and future extensions to read shared room identity,
 * lifecycle flags, actions, and DOM refs without multi-level prop drilling.
 */
export function ChatRoomProvider({
	state,
	actions,
	meta,
	children,
}: ChatRoomContextValue & { children: ReactNode }) {
	const value = useMemo<ChatRoomContextValue>(() => ({ state, actions, meta }), [state, actions, meta]);
	return <ChatRoomContext value={value}>{children}</ChatRoomContext>;
}

export function useOptionalChatRoom(): ChatRoomContextValue | null {
	return use(ChatRoomContext);
}

export function useChatRoom(): ChatRoomContextValue {
	const value = use(ChatRoomContext);
	if (!value) throw new Error("useChatRoom must be used inside <ChatRoomProvider>.");
	return value;
}
