"use client";

import type { LhViewPart, PluginBackgroundMeta, PluginBackgroundResult } from "@/src/core";
import { BoardActivityDrawer, BoardActivityRow } from "@/components/board-activity-row";
import { PluginToolRenderer } from "@/components/plugin-renderers";
import { PluginWorkerResultSurface } from "@/components/plugin-worker-result";
import { ClassroomText } from "@/components/classroom-text";
import { usePlugins } from "@/components/plugins";

/** A later marker is not a native tool result: the original call keeps its ack.
 * Preserve explicit data (including null/false) instead of treating it as absent. */
export function pluginBackgroundPart(result: PluginBackgroundResult, toolCallId: string): LhViewPart & { background: PluginBackgroundMeta } {
	return {
		type: `tool-${result.toolName}`,
		toolCallId,
		input: result.input,
		state: result.outcome.status === "succeeded" ? "output-available" : "output-error",
		output: Object.hasOwn(result, "data") ? result.data : result.outcome,
		...(result.outcome.status !== "succeeded" ? { errorText: result.outcome.error.message } : {}),
		background: { pluginId: result.pluginId, taskId: result.outcome.id, status: result.outcome.status },
	};
}

/** Persisted presentation remains readable without any installed/enabled plugin.
 * Only the body is extensible: identity/status and formatter errors remain host-owned. */
export function PluginWorkerCard({
	result,
	toolCallId,
	disclosureKey,
}: {
	result: PluginBackgroundResult;
	toolCallId: string;
	disclosureKey?: string;
}) {
	const { snapshot } = usePlugins();
	const registration = snapshot.toolRenderers.find(entry => entry.renderer.toolName === result.toolName);
	const presentation = registration?.renderer.backgroundPresentation ?? "collapsed";
	const part = pluginBackgroundPart(result, toolCallId);
	const fallback = (
		<div data-testid="plugin-worker-fallback" className="space-y-2 text-sm">
			<div className="[&_p:first-child]:mt-0 [&_p:last-child]:mb-0"><ClassroomText>{result.text}</ClassroomText></div>
			<BoardActivityRow
				state="expandable"
				testId="plugin-worker-task-details"
				label="Task details"
				unmountWhenClosed={false}
				disclosureKey={disclosureKey ? `${disclosureKey}:details` : undefined}
			>
				<BoardActivityDrawer>
					<pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{JSON.stringify({
						input: result.input,
						outcome: result.outcome,
						...(Object.hasOwn(result, "data") ? { data: result.data } : {}),
					}, null, 2)}</pre>
				</BoardActivityDrawer>
			</BoardActivityRow>
		</div>
	);
	return (
		<section data-testid="plugin-worker-card" className="space-y-2">
			{result.formatError && <p role="alert" className="text-xs text-[var(--miss)]">Result formatting failed: {result.formatError}</p>}
			<PluginWorkerResultSurface
				label={result.toolName}
				status={result.outcome.status}
				text={result.text}
				presentation={presentation}
				disclosureKey={disclosureKey}
			>
				<PluginToolRenderer part={part} fallback={fallback} />
			</PluginWorkerResultSurface>
		</section>
	);
}
