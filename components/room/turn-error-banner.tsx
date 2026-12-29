"use client";

import { useState, type ReactNode } from "react";
import {
	AlertCircleIcon,
	CheckCircle2Icon,
	ChevronRightIcon,
	ClockIcon,
	CreditCardIcon,
	KeyRoundIcon,
	Minimize2Icon,
} from "lucide-react";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { openModelPicker } from "@/components/setup-cta";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { StableLabel } from "@/components/ui/stable-label";
import { prettyModel } from "@/components/usage-format";
import { useOptionalChatRoom } from "@/components/room/chat-room-context";
import { cn } from "@/lib/utils";
import { classifyProviderError, type ProviderErrorKind } from "@/src/core";

interface TurnErrorShellProps {
	lead: ReactNode;
	actions: ReactNode;
	detailsMessage: string;
	detailsOpen: boolean;
	onToggleDetails: () => void;
	variant: ProviderErrorKind;
}

function TurnErrorShell({
	lead,
	actions,
	detailsMessage,
	detailsOpen,
	onToggleDetails,
	variant,
}: TurnErrorShellProps) {
	return (
		<div
			role="alert"
			data-testid="turn-error-banner"
			data-error-variant={variant}
			data-transcript-anchor=""
			className="my-2 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-sm text-[var(--chalk)]"
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				{lead}
				<div className="flex items-center gap-2">
					{actions}
					<button
						type="button"
						data-testid="turn-error-details-toggle"
						aria-expanded={detailsOpen}
						onClick={(e) => {
							blurAfterPointerClick(e);
							onToggleDetails();
						}}
						className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
					>
						<ChevronRightIcon
							aria-hidden="true"
							className={cn("size-3.5 shrink-0", DISCLOSURE_CHEVRON_CLASS, detailsOpen && "rotate-90")}
						/>
						<StableLabel
							active={detailsOpen ? "open" : "closed"}
							align="start"
							labels={{
								closed: VOICE.sessionControls.seeErrorDetails,
								open: VOICE.sessionControls.hideErrorDetails,
							}}
						/>
					</button>
				</div>
			</div>
			<DisclosureMotion open={detailsOpen} unmountWhenClosed>
				<pre
					data-testid="turn-error-details"
					className="lh-code mt-2.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--board-deep)] p-2.5 text-xs text-[var(--dust)]"
				>
					{detailsMessage || "Unknown error"}
				</pre>
			</DisclosureMotion>
		</div>
	);
}

interface TurnErrorVariantProps {
	message: string;
	retryable: boolean;
	onRetry: () => void;
	detailsOpen: boolean;
	onToggleDetails: () => void;
}

function UseGlobalModelAction() {
	const room = useOptionalChatRoom();
	const [switching, setSwitching] = useState(false);
	const globalModel = room?.state.globalStrongModel;
	const applyGlobal = room?.actions.useGlobalModel;
	if (!globalModel || !applyGlobal) return null;
	return (
		<Button
			variant="quiet"
			size="sm"
			disabled={switching}
			data-testid="turn-error-use-global-model"
			className="border-[var(--ink)]/35 bg-[var(--ink-wash)] text-[var(--ink)] hover:border-[var(--ink)]/55 hover:bg-[color-mix(in_oklab,var(--ink)_18%,transparent)]"
			onClick={() => {
				setSwitching(true);
				void applyGlobal().finally(() => setSwitching(false));
			}}
		>
			<StableLabel
				active={switching ? "switching" : "idle"}
				labels={{
					idle: `Use ${prettyModel(globalModel.id)}`,
					switching: "Switching…",
				}}
			/>
		</Button>
	);
}

function SwitchModelAction() {
	const room = useOptionalChatRoom();
	if (!room) return null;
	return (
		<Button
			variant="quiet"
			size="sm"
			data-testid="turn-error-switch-model"
			onClick={() => {
				if (room.actions.openRoomModelPicker) room.actions.openRoomModelPicker();
				else openModelPicker();
			}}
		>
			Switch model
		</Button>
	);
}

function ReconnectProviderAction() {
	const room = useOptionalChatRoom();
	if (!room) return null;
	return (
		<Button
			variant="quiet"
			size="sm"
			data-testid="turn-error-reconnect-provider"
			onClick={room.actions.openSettingsProviders ?? room.actions.openSetup}
		>
			Reconnect provider
		</Button>
	);
}

function RetryTurnAction({ retryable, onRetry }: { retryable: boolean; onRetry: () => void }) {
	return retryable ? (
		<Button variant="quiet" size="sm" data-testid="retry-failed-turn" onClick={onRetry}>
			Try again
		</Button>
	) : null;
}

function QuotaExhaustedTurnErrorBanner({
	message,
	resetLabel,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps & { resetLabel: string | null }) {
	return (
		<TurnErrorShell
			variant="quota_exhausted"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<ClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
					<span className="font-medium text-[var(--chalk)]">Usage limit reached</span>
					{resetLabel ? (
						<span className="tabular-nums text-[var(--dust)]">· Resets in {resetLabel}</span>
					) : null}
				</div>
			}
			actions={
				<>
					<UseGlobalModelAction />
					<SwitchModelAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function RateLimitTurnErrorBanner({
	message,
	resetLabel,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps & { resetLabel: string | null }) {
	return (
		<TurnErrorShell
			variant="rate_limit"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<ClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
					<span className="font-medium text-[var(--chalk)]">Provider is busy right now</span>
					{resetLabel ? (
						<span className="tabular-nums text-[var(--dust)]">· Resets in {resetLabel}</span>
					) : null}
				</div>
			}
			actions={
				<>
					<UseGlobalModelAction />
					<SwitchModelAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function ContextLengthTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="context_length"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<Minimize2Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
					<span className="font-medium text-[var(--chalk)]">
						Context limit reached — tidy room memory or switch models
					</span>
				</div>
			}
			actions={
				<>
					<SwitchModelAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function IncompleteGenerationTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="incomplete_generation"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
					<span className="font-medium text-[var(--chalk)]">Reply stopped early at the output limit</span>
				</div>
			}
			actions={
				<>
					<SwitchModelAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function NetworkTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="network"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<span className="font-prose italic text-[var(--chalk-soft)]">
					I lost my train of thought for a moment.
				</span>
			}
			actions={<RetryTurnAction retryable={retryable} onRetry={onRetry} />}
		/>
	);
}

function BillingTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="billing"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<CreditCardIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--caution)]" />
					<span className="font-medium text-[var(--chalk)]">Provider credits exhausted</span>
				</div>
			}
			actions={
				<>
					<UseGlobalModelAction />
					<SwitchModelAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function AuthTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="auth"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
					<KeyRoundIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--miss)]" />
					<span className="font-medium text-[var(--chalk)]">Provider sign-in required</span>
				</div>
			}
			actions={
				<>
					<SwitchModelAction />
					<ReconnectProviderAction />
					<RetryTurnAction retryable={retryable} onRetry={onRetry} />
				</>
			}
		/>
	);
}

function GenericTurnErrorBanner({
	message,
	retryable,
	onRetry,
	detailsOpen,
	onToggleDetails,
}: TurnErrorVariantProps) {
	return (
		<TurnErrorShell
			variant="generic"
			detailsMessage={message}
			detailsOpen={detailsOpen}
			onToggleDetails={onToggleDetails}
			lead={
				<span className="font-prose italic text-[var(--chalk-soft)]">
					I lost my train of thought for a moment.
				</span>
			}
			actions={<RetryTurnAction retryable={retryable} onRetry={onRetry} />}
		/>
	);
}

function ModelSwitchedRecoveryBanner({
	switchedModelId,
	onRetry,
	onDismiss,
}: {
	switchedModelId: string;
	onRetry: () => void;
	onDismiss?: () => void;
}) {
	return (
		<div
			role="status"
			data-testid="turn-error-banner"
			data-error-variant="model-switched"
			data-transcript-anchor=""
			className="my-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-sm text-[var(--chalk)]"
		>
			<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
				<CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--tick)]" />
				<span className="font-medium text-[var(--chalk)]">
					Switched this room to {prettyModel(switchedModelId)}
				</span>
			</div>
			<div className="flex items-center gap-2">
				<Button variant="ink" size="sm" data-testid="retry-failed-turn" onClick={onRetry}>
					Try again
				</Button>
				{onDismiss ? (
					<Button variant="quiet" size="sm" data-testid="turn-error-dismiss" onClick={onDismiss}>
						Dismiss
					</Button>
				) : null}
			</div>
		</div>
	);
}

export interface TurnErrorBannerProps {
	message: string;
	retryable: boolean;
	onRetry: () => void;
	switchedModelId?: string | null;
	onDismiss?: () => void;
	detailsOpen: boolean;
	onToggleDetails: () => void;
}

/**
 * Calm Operate-mode turn error surface rendered at the foot of the transcript.
 * Uses centralized `classifyProviderError()` to dispatch to explicit variant
 * components across every provider without boolean mode flags.
 */
export function TurnErrorBanner(props: TurnErrorBannerProps) {
	const classified = classifyProviderError(props.message);
	if (
		props.switchedModelId &&
		props.retryable &&
		(classified.kind === "quota_exhausted" ||
			classified.kind === "rate_limit" ||
			classified.kind === "billing" ||
			classified.kind === "auth")
	) {
		return (
			<ModelSwitchedRecoveryBanner
				switchedModelId={props.switchedModelId}
				onRetry={props.onRetry}
				onDismiss={props.onDismiss}
			/>
		);
	}
	switch (classified.kind) {
		case "quota_exhausted":
			return <QuotaExhaustedTurnErrorBanner {...props} resetLabel={classified.resetLabel} />;
		case "rate_limit":
			return <RateLimitTurnErrorBanner {...props} resetLabel={classified.resetLabel} />;
		case "billing":
			return <BillingTurnErrorBanner {...props} />;
		case "auth":
			return <AuthTurnErrorBanner {...props} />;
		case "context_length":
			return <ContextLengthTurnErrorBanner {...props} />;
		case "incomplete_generation":
			return <IncompleteGenerationTurnErrorBanner {...props} />;
		case "network":
			return <NetworkTurnErrorBanner {...props} />;
		default:
			return <GenericTurnErrorBanner {...props} />;
	}
}
