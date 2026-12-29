"use client";

import { useContext, useMemo, type ReactNode } from "react";
import {
	isReservedCoreTool,
	type ArtifactPartProps,
	type CoreSlotPolicy,
	type LhViewPart,
	type PluginBackgroundResult,
	type PluginToolRenderProps,
} from "@/src/core";
import { findSeededToolSlot, usePlugins } from "@/components/plugins";
import { type PluginMount } from "@/components/plugin-manager";
import { artifactRenderers } from "@/components/artifacts";
import { ToolCallCard } from "@/components/artifacts/tool-call-card";
import { DispatchCard } from "@/components/artifacts/dispatch-card";
import { PluginWorkerCard } from "@/components/artifacts/plugin-worker-card";
import { JobsContext } from "@/components/jobs-context";
import { PluginCodeBlock, RendererMount } from "@/components/plugin-code-block";

import { BUILTIN_MERMAID_LANGUAGE, reservedToolRendererNames } from "@/components/plugin-renderer-meta";
export { BUILTIN_MERMAID_LANGUAGE, PluginCodeBlock, reservedToolRendererNames };

/** Preserve native text (and an honest image attachment note) when no details
 * payload exists. Never serialize image bytes/base64 into the transcript. */
export function nativeToolResultText(result: PluginToolRenderProps["result"]): string | undefined {
	if (!result) return;
	return result.content.map(block => block.type === "text" ? block.text : `[Image attached to the model: ${block.mimeType}]`).join("\n");
}

export function toolFallbackPart(part: LhViewPart): ArtifactPartProps["part"] {
	return {
		...part, type: part.type, state: part.state ?? "input-available", toolCallId: part.toolCallId ?? "",
		output: part.output ?? part.result?.details ?? nativeToolResultText(part.result),
	};
}

/** Ordinary tools retain the expandable trace; accepted background calls use
 * the native dispatch/status card. Custom renderers replace either default body.
 * Disabled, failed, or uninstalled renderers never make native results vanish. */
export function PluginToolRenderer({ part, fallback: suppliedFallback }: { part: LhViewPart; fallback?: ReactNode }) {
	const { snapshot, slotManifests } = usePlugins();
	const jobs = useContext(JobsContext);
	const toolName = part.type.slice("tool-".length);
	const background = part.background as PluginToolRenderProps["background"];
	const pluginId = background?.pluginId, taskId = background?.taskId, status = background?.status;
	const registration = snapshot.toolRenderers.find(entry => entry.renderer.toolName === toolName);
	const seededToolSlot = findSeededToolSlot(snapshot, slotManifests, toolName);
	const content = part.result?.content, details = part.result?.details, isError = part.result?.isError;
	const mount = useMemo<PluginMount>(() => (container, signal) => {
		if (!registration || !isToolState(part.state)) return;
		return registration.renderer.mount(container, {
			toolName, toolCallId: part.toolCallId ?? "", input: part.input, state: part.state,
			output: part.output, errorText: part.errorText,
			...(content ? { result: { content, details, isError: isError ?? false } } : {}),
			...(pluginId !== undefined && taskId !== undefined && status !== undefined ? { background: { pluginId, taskId, status } } : {}), signal,
		});
	}, [registration, toolName, part.toolCallId, part.input, part.state, part.output, part.errorText, content, details, isError, pluginId, taskId, status]);
	// Native ACK details identify dispatch even before the jobs feed catches up.
	// A later synthetic result must not turn back into its original dispatch.
	const ack = details as { jobId?: unknown; dispatched?: unknown } | null | undefined;
	const dispatched = !background && part.state === "output-available" && !isError && (
		jobs.some(job => job.kind === "plugin" && job.toolCallId === part.toolCallId) ||
		(ack !== null && typeof ack === "object" && typeof ack.jobId === "string" && ack.dispatched === true)
	);
	if (part.pluginQuestion) return <p role="status" className="text-xs text-muted-foreground">Question unavailable</p>;
	// Plugin tools opting into `slot.placement === "in-place"` (either via live
	// registration OR SSR `initialSlotManifests`) share the exact same host-owned
	// `<ExhibitStage kind="plugin" />` reservation & in-place crossfade as visual/demo.
	const liveSlot = registration?.renderer.slot;
	const seededDecl = seededToolSlot?.decl;
	const placement = liveSlot?.placement ?? seededDecl?.placement;
	if (dispatched && placement === "in-place") {
		const slotPolicyOverride: CoreSlotPolicy = {
			mode: "in-place-slot",
			preset: liveSlot?.preset ?? seededDecl?.slot ?? "visual",
			...(liveSlot?.band ?? seededDecl?.band ? { band: liveSlot?.band ?? seededDecl?.band } : {}),
			...(liveSlot?.sizing ?? seededDecl?.sizing ? { sizing: liveSlot?.sizing ?? seededDecl?.sizing } : {}),
			...(liveSlot?.presentation ?? seededDecl?.presentation
				? { presentation: liveSlot?.presentation ?? seededDecl?.presentation }
				: {}),
			...(liveSlot?.label ?? seededDecl?.pendingLabel ? { label: liveSlot?.label ?? seededDecl?.pendingLabel } : {}),
			...(liveSlot?.heldLabel ?? seededDecl?.heldLabel ? { heldLabel: liveSlot?.heldLabel ?? seededDecl?.heldLabel } : {}),
		};
		return (
			<DispatchCard
				kind="plugin"
				toolCallId={part.toolCallId ?? ""}
				input={part.input}
				slotPolicyOverride={slotPolicyOverride}
				stageLabel={seededDecl?.label}
				renderDelivered={(delivered) => (
					<PluginWorkerCard
						result={delivered.data.result as PluginBackgroundResult}
						toolCallId={part.toolCallId ?? ""}
					/>
				)}
			/>
		);
	}
	const fallback = suppliedFallback ?? (dispatched
		? <DispatchCard kind="plugin" toolCallId={part.toolCallId ?? ""} />
		// Plugin tool results may carry learner-facing text/images, so their
		// generic fallback keeps the content-bearing card (core lookups are asides).
		: <ToolCallCard part={toolFallbackPart(part)} />);
	if (!registration || !isToolState(part.state)) return fallback;
	return <RendererMount registration={registration} mount={mount} label={`Plugin tool (${toolName})`} fallback={fallback} />;
}

function isToolState(state: unknown): state is PluginToolRenderProps["state"] {
	return state === "input-streaming" || state === "input-available" || state === "output-available" || state === "output-error";
}

/** Called by chat's default tool branch AFTER its explicit question/dock
 * handling. Built-in cards and the hidden settled plan call remain exclusive;
 * only the generic fallback slot is extensible by plugins. */
export function ToolPartRenderer({ part }: { part: LhViewPart }) {
	// Attempts/unreadable metadata must never fall through to raw payloads or
	// validator error text, including when the renderer is missing.
	if (part.pluginQuestion) return <p role="status" className="text-xs text-muted-foreground">Question unavailable</p>;
	const toolName = part.type.slice("tool-".length);
	const Builtin = Object.hasOwn(artifactRenderers, toolName) ? artifactRenderers[toolName] : undefined;
	const reserved = Boolean(Builtin) || isReservedCoreTool(toolName);
	// Streaming built-in tools are narrated by the unified TeacherPresence row
	// (teacher-at-work-and-on-board.md §2) — never flash raw JSON LiveToolCard on the board.
	if (reserved && part.state === "input-streaming") return null;
	if (Builtin) return <Builtin part={part as ArtifactPartProps["part"]} />;
	if (reserved) return null;
	return <PluginToolRenderer part={part} />;
}
