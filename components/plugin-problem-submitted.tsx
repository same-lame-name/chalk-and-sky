"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRightIcon } from "lucide-react";
import {
	clonePluginQuestionJson,
	freezePluginQuestionValue,
	readPluginProblemSubmission,
	type PluginCleanup,
	type PluginProblemSnapshot,
	type PluginProblemSubmission,
} from "@/src/core";
import { BrailleSpinner } from "./braille-spinner";
import { ChalkWaveVeil } from "./chalk-wave-slot";
import type { ProblemRendererRegistration } from "./plugin-manager";
import { usePlugins } from "./plugins";
import { problemMountContext } from "./plugin-problem-dock";
import { Fold } from "./fold";
import { safeFirstSentence } from "./practice-cards";
import { extractOutcomeVerdict, extractPayloadLanguage } from "./room/plugin-board-summary";
import type { PendingSubmissionPreview } from "./session-core";
import { TeacherMark } from "./teacher-mark";
import { ThinkingBlock } from "./thinking-block";
import { SubmittedImages } from "./submitted-images";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type PluginCardHeaderMode = "standalone" | "embedded";

/** Pure structural frame shared by both settled and pending submission cards for geometry continuity. */
function SubmissionCardFrame({
	testId,
	headerMode,
	header,
	children,
	footer,
}: {
	testId: string;
	headerMode?: PluginCardHeaderMode;
	header: ReactNode;
	children: ReactNode;
	footer?: ReactNode;
}) {
	return (
		<div
			data-testid={testId}
			data-header-mode={headerMode}
			className="rounded-[14px] border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-[var(--chalk)]"
		>
			{header}
			{children}
			{footer}
		</div>
	);
}

export function PluginProblemSubmitted(props: {
	data: unknown;
	snapshot?: PluginProblemSnapshot | null;
	chatId: string;
	headerMode?: PluginCardHeaderMode;
}) {
	const { snapshot } = usePlugins();
	const registration = props.snapshot
		? snapshot.problemRenderers?.find(
				(entry) =>
					entry.pluginId === props.snapshot!.pluginId &&
					entry.renderer.id === props.snapshot!.typeId &&
					entry.renderer.supportedContractVersions.includes(props.snapshot!.contractVersion),
			)
		: undefined;
	return <PluginProblemSubmittedContent {...props} registration={registration} />;
}

export function PluginProblemSubmittedContent({
	data,
	snapshot,
	chatId,
	registration,
	headerMode = "standalone",
}: {
	data: unknown;
	snapshot?: PluginProblemSnapshot | null;
	chatId: string;
	registration?: ProblemRendererRegistration;
	headerMode?: PluginCardHeaderMode;
}) {
	const submitted = readPluginProblemSubmission(data);
	return submitted ? (
		<SubmittedBody
			submitted={submitted}
			snapshot={snapshot}
			chatId={chatId}
			registration={registration}
			headerMode={headerMode}
		/>
	) : (
		<p role="status">Problem unavailable</p>
	);
}

function SubmittedBody({
	submitted,
	snapshot,
	chatId,
	registration,
	headerMode,
}: {
	submitted: PluginProblemSubmission;
	snapshot?: PluginProblemSnapshot | null;
	chatId: string;
	registration?: ProblemRendererRegistration;
	headerMode: PluginCardHeaderMode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const header = useRef<HTMLSpanElement>(null);
	const footer = useRef<HTMLDivElement>(null);
	const [failed, setFailed] = useState(false);
	const bound =
		snapshot?.problemId === submitted.problemId &&
		snapshot.pluginId === submitted.pluginId &&
		snapshot.typeId === submitted.typeId &&
		snapshot.contractVersion === submitted.contractVersion;
	const mount = bound ? registration?.renderer.mountSubmitted : undefined;

	useIsoLayoutEffect(() => {
		setFailed(false);
		if (!mount || !snapshot || !root.current) return;
		const controller = new AbortController();
		const container = root.current.ownerDocument.createElement("div");
		const suffix = root.current.ownerDocument.createElement("span");
		const footerContainer = root.current.ownerDocument.createElement("div");
		suffix.className = "inline-flex items-center";
		root.current.append(container);
		header.current?.append(suffix);
		footer.current?.append(footerContainer);
		let cleanup: void | PluginCleanup;
		const dispose = (fn: void | PluginCleanup) => {
			try {
				if (fn) void Promise.resolve(fn()).catch(() => {});
			} catch {}
		};
		const release = () => {
			controller.abort();
			const fn = cleanup;
			cleanup = undefined;
			dispose(fn);
			container.remove();
			suffix.remove();
			footerContainer.remove();
		};
		const fail = () => {
			if (!controller.signal.aborted) {
				release();
				setFailed(true);
			}
		};
		try {
			Promise.resolve(
				mount(
					container,
					Object.freeze({
						...problemMountContext(snapshot, chatId, controller.signal),
						submission: freezePluginQuestionValue(clonePluginQuestionJson(submitted.submission)),
						...(snapshot.requiresProcessing && submitted.processing
							? {
									processing: freezePluginQuestionValue(
										clonePluginQuestionJson(submitted.processing),
									) as PluginProblemSubmission["processing"],
								}
							: {}),
						headerContainer: suffix,
						footerContainer,
					}),
				),
			).then((value) => {
				if (controller.signal.aborted) dispose(value);
				else cleanup = value;
			}, fail);
		} catch {
			fail();
		}
		return release;
	}, [mount, snapshot?.problemId, chatId, submitted.submittedAt]);

	const language = extractPayloadLanguage(snapshot?.input.payload);
	const verdict = extractOutcomeVerdict(submitted.processing);

	const headerSlot =
		headerMode === "embedded" ? (
			<div
				data-testid="plugin-problem-verdict-header"
				className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--line)]/60 pb-2.5 font-ui text-xs font-medium text-[var(--dust)]"
			>
				<span className="inline-flex min-w-0 items-center gap-2">
					{verdict ? <TeacherMark kind={verdict.markKind} size="sm" srText="" /> : null}
					<span className="truncate text-[var(--chalk-soft)]">
						{language ?? snapshot?.label ?? "Submission"}
					</span>
				</span>
				<span ref={header} className="inline-flex shrink-0 items-center" />
			</div>
		) : (
			<div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--dust)]">
				{snapshot?.label ?? "Problem"}
				<span ref={header} className="inline-flex items-center" />
			</div>
		);

	return (
		<SubmissionCardFrame
			testId="plugin-problem-submitted"
			headerMode={headerMode}
			header={headerSlot}
			footer={<div ref={footer} />}
		>
			<div ref={root} hidden={!mount || failed} />
			{(!mount || failed) && (
				<div className="whitespace-pre-wrap text-sm">
					{typeof submitted.submission === "string"
						? submitted.submission
						: JSON.stringify(submitted.submission, null, 2)}
					{submitted.processing && (
						<pre className="mt-2 overflow-auto text-xs">{JSON.stringify(submitted.processing, null, 2)}</pre>
					)}
				</div>
			)}
			<SubmittedImages images={submitted.images?.submission} />
			{(submitted.thinking !== "" || !!submitted.images?.thinking?.length) && (
				<ThinkingBlock
					label="your thinking"
					text={submitted.thinking}
					images={submitted.images?.thinking}
					inCard
				/>
			)}
		</SubmissionCardFrame>
	);
}

/**
 * Board-native folded practice submission row (`Attempt N · Language`),
 * co-located with `PluginProblemSubmitted` so `ChatTranscript` stays lean.
 */
export function PluginProblemSubmissionFold({
	data,
	snapshot,
	chatId,
	attemptNumber,
	defaultOpen,
	isHistoricalLoad = false,
	foldWhen,
	ordinal,
}: {
	data: unknown;
	snapshot?: PluginProblemSnapshot | null;
	chatId: string;
	attemptNumber: number;
	defaultOpen: boolean;
	isHistoricalLoad?: boolean;
	foldWhen: boolean;
	ordinal: string;
}) {
	const submitted = readPluginProblemSubmission(data);
	const language = extractPayloadLanguage(snapshot?.input.payload);
	const verdict = extractOutcomeVerdict(submitted?.processing);
	const attemptLabel = language ? `Attempt ${attemptNumber} · ${language}` : `Attempt ${attemptNumber}`;
	const thinkingSnippet = submitted?.thinking.trim() ? safeFirstSentence(submitted.thinking.trim()) : "";
	const submissionAnchor = submitted ? `${submitted.problemId}:${attemptNumber}` : undefined;

	return (
		<div
			data-transcript-anchor=""
			data-turn-stage-anchor="true"
			data-submission-anchor={submissionAnchor}
			data-turn-ordinal={ordinal}
		>
			<Fold
				testId="plugin-problem-fold"
				mark={verdict ? <TeacherMark kind={verdict.markKind} srText={verdict.label} /> : undefined}
				hideMarkWhenOpen={Boolean(verdict)}
				summary={
					<>
						<span className="font-medium not-italic text-[var(--chalk-soft)] transition-colors group-hover:text-[var(--chalk)]">
							{attemptLabel}
						</span>
						{thinkingSnippet ? (
							<>
								<ArrowRightIcon aria-hidden="true" className="mx-1.5 inline size-3 shrink-0 align-[-0.1em] text-[var(--dust-faint)]" />
								“<span className="text-[var(--ink)]">{thinkingSnippet}</span>”
							</>
						) : null}
					</>
				}
				openSummary={<span>{attemptLabel}</span>}
				trailing={
					verdict ? (
						<span className={verdict.toneClass}>{verdict.label}</span>
					) : (
						language ?? snapshot?.label ?? "Submission"
					)
				}
				defaultOpen={defaultOpen}
				lazyBody={isHistoricalLoad && !defaultOpen}
				foldWhen={foldWhen}
				bodyClassName="pt-2"
			>
				<PluginProblemSubmitted
					data={data}
					snapshot={snapshot}
					chatId={chatId}
					headerMode="embedded"
				/>
			</Fold>
		</div>
	);
}

/**
 * Transient geometry-continuous preview anchored on the Board from Submit until
 * canonical adoption replaces it atomically with `PluginProblemSubmissionFold`.
 * Mirrors the settled card's exact outer summary header, card shell, code typography,
 * ThinkingBlock, and reserved verdict row height so `Running tests… → Tests passed/failed`
 * lands in place with near-zero vertical layout shift.
 */
export function PendingSubmissionPreviewCard({ preview }: { preview: PendingSubmissionPreview }) {
	const attemptLabel =
		preview.kind === "problem" && preview.attemptNumber !== undefined
			? preview.language
				? `Attempt ${preview.attemptNumber} · ${preview.language}`
				: `Attempt ${preview.attemptNumber}`
			: preview.label;

	return (
		<div
			data-testid="pending-submission-preview"
			data-transcript-anchor=""
			data-turn-stage-anchor="true"
			data-submission-anchor={preview.anchorKey}
			className="[overflow-anchor:none]"
		>
			{preview.kind === "problem" ? (
				<div className="-mx-1.5 flex min-h-[var(--lh-activity-row-min-h)] w-[calc(100%+0.75rem)] items-center gap-2.5 ps-1.5 pe-2 py-1.5 lh-aside">
					<span className="min-w-0 flex-1">{attemptLabel}</span>
				</div>
			) : null}
			<div className={preview.kind === "problem" ? "pt-2" : undefined}>
				<SubmissionCardFrame
					testId="pending-submission-preview-card"
					headerMode="embedded"
					header={
						<div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--line)]/60 pb-2.5 font-ui text-xs font-medium text-[var(--dust)]">
							<span className="truncate text-[var(--chalk-soft)]">
								{preview.language ?? preview.label}
							</span>
							<span
								role="status"
								aria-live="polite"
								className="inline-flex shrink-0 items-center gap-1.5 font-ui text-xs text-[var(--dust)]"
							>
								<BrailleSpinner decorative className="text-[var(--ink)]" />
								<span>Running tests…</span>
							</span>
						</div>
					}
					footer={
						<div
							aria-hidden="true"
							className="relative isolate mt-3 flex min-h-[2.25rem] items-center overflow-hidden rounded-[8px] border border-[var(--line)]/50 bg-[var(--board-deep)] px-3 font-ui text-xs text-[var(--dust-faint)]"
						>
							<ChalkWaveVeil className="opacity-35" />
							<span className="relative z-10">Test output</span>
						</div>
					}
				>
					{preview.code !== undefined ? (
						<pre
							dir="ltr"
							className="lh-code m-0 overflow-x-auto rounded-[12px] border border-[var(--line)] bg-[var(--board-deep)] px-3 py-2.5 text-[length:var(--lh-size-code-block)] leading-[1.62] whitespace-pre text-[var(--chalk)]"
						>
							<code>{preview.code}</code>
						</pre>
					) : null}
					{preview.thinking ? (
						<ThinkingBlock label="your thinking" text={preview.thinking} inCard />
					) : null}
				</SubmissionCardFrame>
			</div>
		</div>
	);
}
