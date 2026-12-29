"use client";

import type { PdfResult, ResearchResult, SubagentArtifactData } from "@/src/core";
import type { LhViewMessage, PluginBackgroundResult, SubagentResultMeta } from "@/src/core";
import {
	formatAbortedJobLabel,
	formatPdfArrivalRow,
	formatPdfFailureLabel,
	formatResearchArrivalRow,
	isSubagentFailure,
	SUBAGENT_SYSTEM_PHRASES,
} from "@/src/core";
import { BoardActivityDrawer, BoardActivityRow } from "@/components/board-activity-row";
import { DemoOutputCard } from "@/components/artifacts/demo-card";
import { PdfBriefCard, ResearchBriefCard } from "@/components/artifacts/job-card";
import { VisualOutputCard } from "@/components/artifacts/visual-card";
import { PluginWorkerCard } from "@/components/artifacts/plugin-worker-card";

/**
 * The sub-agent result delivery card (contracts.ts "THE ASYNC PROTOCOL" §4,
 * unified onto `<BoardActivityRow />` & `src/core/classroom-phrases.ts` in
 * Initiative 19 — Law 4):
 *
 *   research / pdf — ONE canonical chronological `<BoardActivityRow />` landing
 *     at arrival directly above the wake turn that cites it (dispatch folded
 *     into the calling step's `ActivityRunBlock` — zero duplicate rows).
 *   demo / visual — Exhibit artifacts (ordinarily rendered in place inside
 *     `<ChalkWaveSlot />` via `DeliveredArtifactsContext`, falling back here
 *     only when the dispatch fell off the paginated tail).
 *   plugin — Persisted worker outcome (`collapsed | card | plain`).
 */
export function SubagentSteerCard({ message }: { message: LhViewMessage }) {
	const meta = (message.metadata as { subagentResult?: SubagentResultMeta } | undefined)?.subagentResult;
	const disclosureKey = meta?.toolCallId ? `steer-${meta.toolCallId}` : `steer-${message.id}`;
	const artifactPart = message.parts.find((p) => p.type === "data-subagent-artifact");
	const data = artifactPart?.data as SubagentArtifactData | undefined;

	if (!data) {
		const aborted = message.parts.find((p) => p.type === "data-subagent-aborted") as
			| { data?: { kind?: string; failure?: string } }
			| undefined;
		if (typeof aborted?.data?.failure === "string") {
			return (
				<BoardActivityRow
					state="error"
					testId="job-delivery-failure"
					label={SUBAGENT_SYSTEM_PHRASES.deliveryFailureGeneric}
				/>
			);
		}
		if (aborted?.data) return <AbortedBadge kind={aborted.data.kind ?? "plugin"} />;
		return (
			<BoardActivityRow
				state="note"
				label={SUBAGENT_SYSTEM_PHRASES.missingArtifactFallback}
			/>
		);
	}

	switch (data.kind) {
		case "plugin":
			return (
				<PluginWorkerCard
					result={data.result as PluginBackgroundResult}
					toolCallId={meta?.toolCallId ?? ""}
					disclosureKey={disclosureKey}
				/>
			);
		case "research": {
			const research = data.result as ResearchResult;
			if (isSubagentFailure("research", research)) {
				const detail = typeof research?.brief === "string" && research.brief.trim()
					? research.brief.trim()
					: null;
				if (!detail) {
					return (
						<BoardActivityRow
							state="error"
							testId="research-brief-card"
							label={SUBAGENT_SYSTEM_PHRASES.researchArrivalFailed}
						/>
					);
				}
				return (
					<BoardActivityRow
						state="error"
						testId="research-brief-card"
						disclosureKey={disclosureKey}
						label={SUBAGENT_SYSTEM_PHRASES.researchArrivalFailed}
					>
						<BoardActivityDrawer>
							<p className="text-[var(--miss)]">{detail}</p>
						</BoardActivityDrawer>
					</BoardActivityRow>
				);
			}
			return (
				<ResearchCompleteBadge
					result={research}
					disclosureKey={disclosureKey}
				/>
			);
		}
		case "pdf": {
			const pdf = data.result as PdfResult;
			if (isSubagentFailure("pdf", pdf)) {
				const detail = typeof pdf?.brief === "string" && pdf.brief.trim()
					? pdf.brief.trim()
					: null;
				if (!detail) {
					return (
						<BoardActivityRow
							state="error"
							testId="pdf-brief-card"
							label={formatPdfFailureLabel(pdf)}
						/>
					);
				}
				return (
					<BoardActivityRow
						state="error"
						testId="pdf-brief-card"
						disclosureKey={disclosureKey}
						label={formatPdfFailureLabel(pdf)}
					>
						<BoardActivityDrawer>
							<p className="text-[var(--miss)]">{detail}</p>
						</BoardActivityDrawer>
					</BoardActivityRow>
				);
			}
			return <PdfCompleteBadge result={pdf} disclosureKey={disclosureKey} />;
		}
		case "demo":
			return <DemoOutputCard output={data.result} messageId={message.id} initialInverted={data.ui?.inverted ?? false} />;
		case "visual":
			return <VisualOutputCard output={data.result} messageId={message.id} initialInverted={data.ui?.inverted} />;
	}
}

function AbortedBadge({ kind }: { kind: string }) {
	return (
		<BoardActivityRow
			state="aborted"
			testId="job-aborted-badge"
			label={formatAbortedJobLabel(kind)}
		/>
	);
}

function PdfCompleteBadge({ result, disclosureKey }: { result: PdfResult; disclosureKey: string }) {
	const { label, meta } = formatPdfArrivalRow(result);
	return (
		<BoardActivityRow
			state="expandable"
			testId="pdf-complete-badge"
			disclosureKey={disclosureKey}
			unmountWhenClosed={false}
			label={label}
			meta={meta}
		>
			<PdfBriefCard output={result} />
		</BoardActivityRow>
	);
}

function ResearchCompleteBadge({ result, disclosureKey }: { result: ResearchResult; disclosureKey: string }) {
	const { label, meta } = formatResearchArrivalRow(result);
	return (
		<BoardActivityRow
			state="expandable"
			testId="research-complete-badge"
			disclosureKey={disclosureKey}
			unmountWhenClosed={false}
			label={label}
			meta={meta}
		>
			<ResearchBriefCard output={result} />
		</BoardActivityRow>
	);
}
