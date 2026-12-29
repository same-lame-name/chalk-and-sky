import * as fs from "node:fs/promises";
import { Type, type Static } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";
import { stripSourceCitationWrapper } from "../../core/chains.ts";
import type { JobRecord, VisualToolInput } from "../../core/contracts.ts";
import type { JobStore } from "../../core/ports.ts";
import { checkLearnerImage, probeLearnerImageDimensions } from "./learner-image.ts";
import { checkPdfPage, checkPdfPageFromBytes } from "./pdf-figure.ts";
import { resolveSourcePath } from "./fs-shared.ts";

/**
 * Async sub-agent job tools (vision §2.5; W2/W6 kinds + the pi-model
 * protocol). SERVER-EXECUTED: each call creates the job record, fires the
 * background runner (via the injected spawn seam — the agent layer never
 * imports one), and resolves IMMEDIATELY with a fire-and-forget ack. The
 * teacher's turn does NOT end at the call; the result arrives later as a
 * steer message that wakes the teacher in a new turn. See contracts.ts
 * "THE ASYNC PROTOCOL".
 */

/** What the job tools need at execute time (injected by the composition root). */
export interface JobToolContext {
	chatId: string;
	/** Creates the job record (deduped by toolCallId). */
	jobStore: JobStore;
	/** Fire the background runner for a fresh job — fire-and-forget. The
	 *  input rides along because the spawn happens MID-STREAM, before
	 *  onFinish persists the tool part — a transcript scan would race it. */
	spawn: (job: JobRecord, input: ResearchInput | DemoInput | VisualToolInput | PdfInput) => void;
	/** Search-provider availability, retained for existing composition seams.
	 *  Research dispatch does not depend on it: web_fetch is keyless and
	 *  web_search reports a missing provider as a recoverable tool result. */
	searchAvailable?: () => boolean;
	/** Optional corpus/blob PDF loader so `pdf` and `visual({ pdf })` work with `sourceId` (and optional folder `filePath`)
	 *  across desktop local files, folders, and browser-uploaded blobs. */
	resolvePdfSource?: (sourceId: string, filePath?: string) => Promise<{ bytes: Uint8Array; label: string }>;
}

export const researchInputSchema = Type.Object({
	question: Type.String({
		description: "Specific research question (researcher sees nothing else of the session).",
	}),
	context: Type.Optional(
		Type.String({
			description: "1-2 sentences of session context.",
		}),
	),
});

export const demoInputSchema = Type.Object({
	title: Type.String({ description: "Short demo card title." }),
	brief: Type.String({
		description: "Self-contained spec: concept, controls, formulas/constants, interactions, visual style.",
	}),
	size: Type.Optional(
		Type.Union([Type.Literal("compact"), Type.Literal("standard"), Type.Literal("tall")], {
			description: "Reserved height band: compact, standard (default), or tall.",
		}),
	),
});

export const visualInputSchema = Type.Object({
	brief: Type.String({
		description: "Self-contained figure spec: coordinates, labels, proportions, orientation (or features/crop to mark on image/pdf).",
	}),
	aspect: Type.Optional(
		Type.Union(
			[Type.Literal("landscape"), Type.Literal("square"), Type.Literal("wide"), Type.Literal("portrait")],
			{ description: "Reserved aspect ratio: landscape (default), square, wide, or portrait." },
		),
	),
	image: Type.Optional(
		Type.String({ description: "Learner image path to annotate. Mutually exclusive with `pdf`." }),
	),
	pdf: Type.Optional(
		Type.Object({
			sourceId: Type.Optional(Type.String({ minLength: 1, description: "Attached material sourceId." })),
			filePath: Type.Optional(Type.String({ minLength: 1, description: "Relative PDF path inside an attached folder." })),
			path: Type.Optional(Type.String({ minLength: 1, description: "Unattached local desktop PDF path." })),
			page: Type.Integer({ minimum: 1, description: "1-based page number." }),
		}, {
			description: "PDF page to crop/annotate (`sourceId` or `path`, plus `page`). Mutually exclusive with `image`.",
		}),
	),
});

// Single flat Type.Object (never top-level Type.Union/anyOf) for universal provider compatibility (Gemini, OpenAI strict, custom endpoints).
export const pdfInputSchema = Type.Object({
	sourceId: Type.Optional(Type.String({ minLength: 1, description: "Attached material sourceId (mutually exclusive with `path`)." })),
	filePath: Type.Optional(Type.String({ minLength: 1, description: "Relative PDF path inside an attached folder." })),
	path: Type.Optional(Type.String({ minLength: 1, description: "Unattached local desktop PDF path (mutually exclusive with `sourceId`)." })),
	question: Type.String({
		description: "Specific content or question to extract (reader sees nothing else of the session).",
	}),
});

/**
 * The per-call dispatch: create the job (idempotent by toolCallId), fire the
 * runner, and return the ack. Shared by all three tools — only kind differs.
 */
function dispatch(
	ctx: JobToolContext,
	kind: JobRecord["kind"],
	toolCallId: string,
	ack: string,
	input: ResearchInput | DemoInput | VisualToolInput | PdfInput,
): string {
	const existing = ctx.jobStore.findJobByToolCallId(ctx.chatId, toolCallId);
	const job = existing ?? ctx.jobStore.createJob({ kind, chatId: ctx.chatId, toolCallId, input });
	if (!existing) ctx.spawn(job, input);
	return `Dispatched (job ${job.id}). ${ack}`;
}

const RESEARCH_ACK =
	"This call is fire-and-forget: continue your turn and keep teaching — do not wait, poll, or mention waiting. " +
	"The researched brief arrives as a new message when ready and the lesson resumes from it; cite its sources when you use them.";
const DEMO_ACK =
	"Reserved an in-place frame on the board for this demo (fire-and-forget): continue your turn and keep teaching around it — " +
	"do not wait, poll, or mention waiting. When the tested demo finishes, it fills that exact reserved frame in place and you " +
	"will receive a notification with its builder notes so you can guide the learner through its controls.";
const VISUAL_ACK =
	"Reserved an in-place frame on the board for this figure (fire-and-forget): continue your turn and keep teaching around it — " +
	"do not wait, poll, or mention waiting. When the verified figure finishes, it fills that exact reserved frame in place and you " +
	"will receive a notification with its maker notes so you can reference its elements.";
const PDF_ACK =
	"This call is fire-and-forget: continue your turn and keep teaching — do not wait, poll, or mention waiting. " +
	"The document brief arrives as a new message when ready; weave it into the lesson and cite its pages.";

const RESEARCH_DESCRIPTION =
	"Async fire-and-forget web-research subagent for facts, current data, or niche specifics. " +
	"Resolves immediately; the cited brief arrives as a later message.";
const DEMO_DESCRIPTION =
	"Async fire-and-forget subagent that builds and tests an interactive single-file HTML demo. " +
	"Reserves an in-place frame at this exact position on the board; builder notes arrive when it lands.";
const VISUAL_DESCRIPTION =
	"Async fire-and-forget subagent that authors and visually verifies one SVG figure (or annotates `image` or crops/annotates `pdf` — pass at most one). " +
	"Reserves an in-place frame at this exact position on the board; maker notes arrive when it lands.";
const PDF_DESCRIPTION =
	"Async fire-and-forget vision-capable PDF reader returning a page-cited brief. " +
	"Pass `sourceId` (+ optional `filePath`) for attached materials or `path` for unattached local PDFs (prefer `read_material` action='inspect_page' for 1-2 pages synchronously).";

/** Admission check for the pdf tool: the resolved path must be a file. */
async function checkPdfPath(absolute: string): Promise<void> {
	try {
		if (!(await fs.stat(absolute)).isFile()) throw new Error("it is not a regular file");
	} catch (error) {
		const reason = (error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : error instanceof Error ? error.message : String(error);
		throw new Error(`Cannot open PDF ${absolute}: ${reason}`);
	}
}

/**
 * Per-request job tool registry: each tool closes over the composition root's
 * context (chatId + jobStore + the spawn seam), so concurrent chats never
 * share state. chat-handler wires it each turn; tests wire their own.
 *
 * Research remains available without a search-provider key; the role's
 * existing user-toggle filtering still applies outside this registry.
 */
export function jobTools(ctx: JobToolContext): Record<string, AgentTool<any>> {
	return {
		research: {
			name: "research",
			label: "research",
			description: RESEARCH_DESCRIPTION,
			parameters: researchInputSchema,
			execute: serverExecute("research", researchInputSchema, (input, { toolCallId }) =>
				dispatch(ctx, "research", toolCallId, RESEARCH_ACK, input),
			),
		},
		demo: {
			name: "demo",
			label: "demo",
			description: DEMO_DESCRIPTION,
			parameters: demoInputSchema,
			execute: serverExecute("demo", demoInputSchema, (input, { toolCallId }) => dispatch(ctx, "demo", toolCallId, DEMO_ACK, input)),
		},
		visual: {
			name: "visual",
			label: "visual",
			description: VISUAL_DESCRIPTION,
			parameters: visualInputSchema,
			// An unusable image path, PDF or page fails the CALL (no job is created), so
			// the teacher corrects it in the same turn. A blank image path means no image.
			execute: serverExecute("visual", visualInputSchema, async ({ image, ...rest }, { toolCallId, signal }) => {
				let input: VisualToolInput = image?.trim() ? { ...rest, image } : rest;
				if (!ctx.jobStore.findJobByToolCallId(ctx.chatId, toolCallId)) {
					if (input.image !== undefined && input.pdf !== undefined) throw new Error("Pass either image or pdf, not both.");
					if (input.image !== undefined) {
						const absolute = await checkLearnerImage(input.image);
						const dims = await probeLearnerImageDimensions(absolute, signal);
						if (dims) {
							input = { ...input, sourceWidth: dims.width, sourceHeight: dims.height };
						}
					}
					if (input.pdf !== undefined) {
						const pdfSpec = input.pdf;
						const rawPdfSourceId = pdfSpec.sourceId?.trim();
						const pdfSourceId = rawPdfSourceId ? stripSourceCitationWrapper(rawPdfSourceId) : "";
						const pdfFilePath = pdfSpec.filePath?.trim() || undefined;
						const pdfPath = pdfSpec.path?.trim();
						if (pdfSourceId) {
							if (!ctx.resolvePdfSource) {
								throw new Error(`Cannot resolve PDF sourceId "${pdfSourceId}" in this environment.`);
							}
							if (pdfSourceId !== pdfSpec.sourceId) {
								input = { ...input, pdf: { ...pdfSpec, sourceId: pdfSourceId } };
							}
							const { bytes, label } = await ctx.resolvePdfSource(pdfSourceId, pdfFilePath);
							await checkPdfPageFromBytes(bytes, label, pdfSpec.page, signal);
						} else if (pdfPath) {
							await checkPdfPage(pdfPath, pdfSpec.page, signal);
						} else {
							throw new Error("pdf requires either `sourceId` or `path` alongside `page`.");
						}
					}
				}
				signal?.throwIfAborted();
				return dispatch(ctx, "visual", toolCallId, VISUAL_ACK, input);
			}),
		},
		pdf: {
			name: "pdf",
			label: "pdf",
			description: PDF_DESCRIPTION,
			parameters: pdfInputSchema,
			execute: serverExecute("pdf", pdfInputSchema, async (input, { toolCallId, signal }) => {
				// Admission uses the current boundary; the queued reader checks
				// again at job start. Preserve raw args/history and replay IDs.
				let normalizedInput = input;
				if (!ctx.jobStore.findJobByToolCallId(ctx.chatId, toolCallId)) {
					const rawSourceId = input.sourceId?.trim();
					const sourceId = rawSourceId ? stripSourceCitationWrapper(rawSourceId) : "";
					const filePath = input.filePath?.trim() || undefined;
					const rawPath = input.path?.trim();
					if (sourceId) {
						if (!ctx.resolvePdfSource) {
							throw new Error(`Cannot resolve PDF sourceId "${sourceId}" in this environment.`);
						}
						if (sourceId !== input.sourceId) {
							normalizedInput = { ...input, sourceId };
						}
						const { bytes } = await ctx.resolvePdfSource(sourceId, filePath);
						if (bytes.byteLength === 0) throw new Error(`PDF source "${sourceId}" is empty.`);
					} else if (rawPath) {
						await checkPdfPath(resolveSourcePath(rawPath));
					} else {
						throw new Error("pdf requires either `sourceId` (for an attached material) or `path` (for a local PDF).");
					}
				}
				signal?.throwIfAborted();
				return dispatch(ctx, "pdf", toolCallId, PDF_ACK, normalizedInput);
			}),
		},
	};
}

export type ResearchInput = Static<typeof researchInputSchema>;
export type DemoInput = Static<typeof demoInputSchema>;
export type VisualInput = Static<typeof visualInputSchema>;
export type PdfInput = Static<typeof pdfInputSchema>;
