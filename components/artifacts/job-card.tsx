"use client";

import { ExternalLinkIcon } from "lucide-react";
import { BoardActivityDrawer } from "@/components/board-activity-row";
import { DispatchCard } from "@/components/artifacts/dispatch-card";
import { ClassroomText } from "@/components/classroom-text";
import { TeacherAside } from "@/components/teacher-aside";
import { isWebSourceUrl, type ArtifactPartProps, type PdfResult, type ResearchResult } from "@/src/core";

/**
 * The research tool-call box (contracts.ts "THE ASYNC PROTOCOL" §4).
 */
export function JobCard({ part }: ArtifactPartProps) {
	if (part.state !== "output-available") return null;
	return <DispatchCard toolCallId={part.toolCallId} kind="research" input={part.input} />;
}

/**
 * The pdf dispatch box (sources v0).
 */
export function PdfJobCard({ part }: ArtifactPartProps) {
	if (part.state !== "output-available") return null;
	return <DispatchCard toolCallId={part.toolCallId} kind="pdf" input={part.input} />;
}

/**
 * The PDF reading brief (sources v0) — subordinate Teacher-font reference card
 * (`.lh-brief-prose`) + consulted-pages footer. No redundant kicker above headings.
 */
export function PdfBriefCard({ output }: { output: unknown }) {
	const result = output as PdfResult | undefined;
	if (!result || typeof result.brief !== "string") {
		return (
			<TeacherAside testId="pdf-brief-card">
				I finished reading that PDF, though I couldn&apos;t display the summary here.
			</TeacherAside>
		);
	}
	const failed = result.brief.startsWith("PDF failed");
	if (failed) {
		return (
			<TeacherAside testId="pdf-brief-card">
				I couldn&apos;t read that PDF just now, so we&apos;ll carry on without it.
			</TeacherAside>
		);
	}
	const readList = result.pagesRead ?? result.pagesConsulted ?? [];
	const consultedList = result.pagesConsulted ?? [];
	return (
		<BoardActivityDrawer testId="pdf-brief-card" className="lh-brief-prose">
			<div className="lh-prose [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
				<ClassroomText>{result.brief}</ClassroomText>
			</div>
			{readList.length > 0 && (
				<div className="mt-3 border-t border-[var(--line)] pt-2 font-ui text-xs text-[var(--dust)]">
					Pages read: {readList.join(", ")}
				</div>
			)}
			{consultedList.length > readList.length && (
				<div className="mt-2 border-t border-[var(--line)] pt-2 font-ui text-xs text-[var(--dust)]">
					Pages consulted: {consultedList.join(", ")}
				</div>
			)}
		</BoardActivityDrawer>
	);
}

/**
 * The research brief — subordinate Teacher-font reference card (`.lh-drawer-prose`)
 * + source links. No redundant kicker above headings; failures stay in classroom voice.
 */
export function ResearchBriefCard({ output }: { output: unknown }) {
	const result = output as ResearchResult | undefined;
	if (!result || typeof result.brief !== "string") {
		return (
			<TeacherAside testId="research-brief-card">
				I finished checking that reference, though I couldn&apos;t display the notes here.
			</TeacherAside>
		);
	}
	const failed = result.brief.startsWith("Research failed");
	if (failed) {
		return (
			<TeacherAside testId="research-brief-card">
				I couldn&apos;t pull that reference up just now, so we&apos;ll work from what we have.
			</TeacherAside>
		);
	}
	return (
		<BoardActivityDrawer testId="research-brief-card" className="lh-brief-prose">
			<div className="lh-prose [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
				<ClassroomText>{result.brief}</ClassroomText>
			</div>
			{result.sources.length > 0 && (
				<div className="mt-3 border-t border-[var(--line)] pt-2">
					<div className="mb-1 font-ui text-xs font-medium text-[var(--dust)]">Sources</div>
					<ul className="flex flex-col gap-0.5 font-ui text-xs">
						{result.sources.map((s) => (
							<li key={s.url} className="truncate">
								{isWebSourceUrl(s.url) ? (
									<a
										href={s.url}
										target="_blank"
										rel="noopener noreferrer"
										className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[3px] px-0.5 -mx-0.5 text-[var(--ink)] underline decoration-[color-mix(in_oklab,var(--ink)_48%,transparent)] underline-offset-[3px] transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_10%,transparent)] hover:decoration-[var(--ink)]"
									>
										<span className="truncate">{s.title}</span>
										<ExternalLinkIcon aria-hidden="true" className="size-2.5 shrink-0 opacity-75" />
									</a>
								) : (
									<span className="text-[var(--dust)]">{s.title}</span>
								)}
							</li>
						))}
					</ul>
				</div>
			)}
		</BoardActivityDrawer>
	);
}
