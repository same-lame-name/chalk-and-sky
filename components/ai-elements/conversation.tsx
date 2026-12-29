"use client";

import { Button } from "@/components/ui/button";
import { ClassroomText } from "@/components/classroom-text";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import {
	TranscriptViewportProvider,
	useTranscriptViewport,
	useTranscriptViewportController,
	type TranscriptViewportControllerHandle,
} from "@/components/transcript-viewport-controller";
import { cn } from "@/lib/utils";
import { ArrowDownIcon } from "lucide-react";
import {
	useEffect,
	useRef,
	type ComponentProps,
	type HTMLAttributes,
	type MutableRefObject,
} from "react";

export type ConversationScrollContextValue = TranscriptViewportControllerHandle;

export function useConversationScroll(): ConversationScrollContextValue {
	return useTranscriptViewport();
}

export type ConversationProps = HTMLAttributes<HTMLDivElement> & {
	initial?: "instant" | "smooth";
	resize?: "instant" | "smooth";
	contextRef?: MutableRefObject<ConversationScrollContextValue | null>;
};

export const Conversation = ({
	className,
	children,
	initial = "smooth",
	resize: _resize,
	contextRef,
	...props
}: ConversationProps) => {
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const contentRef = useRef<HTMLDivElement | null>(null);
	const controller = useTranscriptViewportController({
		scrollRef,
		contentRef,
		initial,
	});

	useEffect(() => {
		if (!contextRef) return;
		contextRef.current = controller;
		return () => {
			if (contextRef.current === controller) contextRef.current = null;
		};
	}, [contextRef, controller]);

	return (
		<TranscriptViewportProvider value={controller}>
			<div
				className={cn("relative flex-1 overflow-y-hidden", className)}
				role="log"
				{...props}
			>
				{children}
			</div>
		</TranscriptViewportProvider>
	);
};

export type ConversationContentProps = HTMLAttributes<HTMLDivElement>;

export const ConversationContent = ({
	className,
	children,
	...props
}: ConversationContentProps) => {
	const { scrollRef, contentRef } = useConversationScroll();
	return (
		<div
			ref={scrollRef}
			tabIndex={-1}
			className="isolate h-full w-full overflow-y-auto outline-none [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] focus:outline-none focus-visible:outline-none"
		>
			<div
				ref={contentRef}
				className={cn("flex flex-col gap-8 p-4", className)}
				{...props}
			>
				{children}
			</div>
		</div>
	);
};

export function TurnStageRunway({ className }: { className?: string }) {
	const { stageRunwayPx } = useConversationScroll();
	return (
		<div
			data-turn-stage-runway=""
			aria-hidden="true"
			className={cn("w-full shrink-0", className)}
			style={{ height: stageRunwayPx }}
		/>
	);
}

export type ConversationEmptyStateProps = ComponentProps<"div"> & {
	title?: string;
	description?: string;
	icon?: React.ReactNode;
	below?: React.ReactNode;
};

export const ConversationEmptyState = ({
	className,
	title = "No messages yet",
	description = "Start a conversation to see messages here",
	icon,
	below,
	children,
	...props
}: ConversationEmptyStateProps) => (
	<div
		className={cn(
			"flex size-full flex-col items-center justify-center gap-3 px-6 py-8 text-center",
			className,
		)}
		{...props}
	>
		{children ?? (
			<>
				{icon && <div className="text-muted-foreground">{icon}</div>}
				<div className="space-y-3">
					<h2
						className="lh-title text-[var(--chalk)]"
						style={{ fontSize: "clamp(26px, calc(var(--lh-prose-size) * 1.85), 38px)" }}
					>
						{typeof title === "string" ? <ClassroomText variant="inline">{title}</ClassroomText> : title}
					</h2>
					{description && (
						<p className="mx-auto max-w-[38rem] lh-prose text-[var(--dust)]">
							{typeof description === "string" ? <ClassroomText variant="inline">{description}</ClassroomText> : description}
						</p>
					)}
				</div>
				{below}
			</>
		)}
	</div>
);

export type ConversationScrollButtonProps = ComponentProps<typeof Button>;

export const ConversationScrollButton = ({
	className,
	onClick,
	...props
}: ConversationScrollButtonProps) => {
	const { pillVariant, jumpToBottom, scrollRef } = useConversationScroll();
	const buttonRef = useRef<HTMLButtonElement | null>(null);
	const hadFocusRef = useRef(false);

	// Clean keyboard focus handoff on dismiss (Initiative 18 Phase 3):
	// if the pill held focus when it unmounts (after keyboard activation or
	// scrolling back to tail), return focus to the transcript scroller instead
	// of letting the browser drop focus to document.body.
	useEffect(() => {
		if (pillVariant !== "hidden") return;
		if (!hadFocusRef.current) return;
		hadFocusRef.current = false;
		scrollRef.current?.focus({ preventScroll: true });
	}, [pillVariant, scrollRef]);

	if (pillVariant === "hidden") return null;

	const isMoreBelow = pillVariant === "more-below";

	// Single bolted centered pill directly above the dock — never jumps between
	// center and corner. Shows "More below ↓" when streaming or dock/composer
	// growth occludes the tail, and a compact "↓" pill when scrolled up in
	// settled history (44x44px touch target on coarse pointers / mobile).
	return (
		<Button
			ref={buttonRef}
			aria-label={isMoreBelow ? "More below — scroll to latest" : "Scroll to latest"}
			data-testid={isMoreBelow ? "more-below-pill" : "scroll-to-latest-pill"}
			className={cn(
				"absolute bottom-4 rounded-full border-[var(--line)] bg-[var(--board-raised)]/95 font-ui text-xs text-[var(--chalk-soft)] shadow-sm backdrop-blur-sm hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
				isMoreBelow
					? "left-1/2 -translate-x-1/2 gap-1.5 px-3.5 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
					: "right-5 size-8 px-0 max-sm:size-11 [@media(pointer:coarse)]:size-11",
				className,
			)}
			onFocus={() => {
				hadFocusRef.current = true;
			}}
			onBlur={() => {
				// Preserve intent when blurring solely because the button is about to unmount.
				if (document.activeElement && document.activeElement !== document.body) {
					hadFocusRef.current = false;
				}
			}}
			onClick={(event) => {
				const keyboardActivated = event.detail === 0;
				hadFocusRef.current = keyboardActivated;
				if (!keyboardActivated) blurAfterPointerClick(event);
				onClick?.(event);
				void jumpToBottom("smooth").then(() => {
					if (keyboardActivated) {
						hadFocusRef.current = false;
						scrollRef.current?.focus({ preventScroll: true });
					}
				});
			}}
			size={isMoreBelow ? "sm" : "icon"}
			type="button"
			variant="outline"
			{...props}
		>
			{isMoreBelow && <span>More below</span>}
			<ArrowDownIcon className="size-3.5" aria-hidden="true" />
		</Button>
	);
};
