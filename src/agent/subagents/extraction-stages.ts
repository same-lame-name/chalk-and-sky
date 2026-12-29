/**
 * Extraction stage definitions, TypeBox schemas, validation laws, prompts,
 * source-view rendering, and stage runners (`runExtractor`, `runNotesExtractor`,
 * `runAuditor`) extracted from `src/agent/subagents/extraction.ts`.
 */
import type { Usage } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type, type Static } from "typebox";
import type { PiEngine } from "../models.ts";
import type {
	AuditVerdicts,
	ChatRecord,
	SessionFindings,
} from "../../core/contracts.ts";
import type { DerivedGraph } from "../../core/graph.ts";
import { messageViewLines } from "../../core/coverage.ts";
import { failedOutputCallIds, type LhMessage } from "../../core/native-messages.ts";
import { runSubmitAgent, healStringifiedArrays } from "./submit-agent.ts";

export function transcriptView(record: ChatRecord): string {
	return proseView(record.messages, record.title);
}

export function proseView(
	messages: ReadonlyArray<LhMessage>,
	title?: string,
	failedOutputCalls: ReadonlySet<string> = failedOutputCallIds(messages),
): string {
	const lines = messages.flatMap((message) => messageViewLines(message, message.id, failedOutputCalls));
	const head = title && title.length > 0 ? `# ${title}\n\n` : "";
	return head + lines.join("\n\n");
}

const propositionProps = {
	id: Type.String({ description: 'Local id: "p1", "p2", … — referenced by chains in this call.' }),
	name: Type.String({
		description:
			"A very short label — established terminology, the term the discipline itself uses, a glossary " +
			"headword a textbook would print ('Will to power', 'Divine command theory'). Not a sentence, " +
			"needn't be unique or self-contained: this becomes the node's global label in the graph.",
	}),
	statement: Type.String({
		description:
			"One true, self-contained, world-facing core idea at full precision. Never about the " +
			'learner, the teacher, or the reading: not "the learner understands X" but "X". A misconception ' +
			"enters as its TRUE correction.",
	}),
	aliases: Type.Optional(
		Type.Array(Type.String(), {
			description: "Verbatim phrasings the source used for the same proposition, if any.",
		}),
	),
};

const endpoint = (role: string) =>
	Type.String({
		description:
			`The id this ${role} — EITHER an existing graph idea id from THE GRAPH SO FAR in the prompt, ` +
			'verbatim ("n_…"), OR the local id of a proposition in this submission ("p1", …).',
	});

const chainSchema = Type.Object({
	premises: Type.Array(endpoint("premise uses"), {
		minItems: 1,
		description:
			"Premise ids used TOGETHER: they jointly entail the conclusion; independent reasons are separate chains.",
	}),
	conclusion: endpoint("conclusion is"),
});

const propositionsDescription =
	"Only the NEW core ideas this stretch contributes — ideas the prompt's THE GRAPH SO FAR already " +
	"holds are referenced by id in chains, never restated here.";
const chainsDescription =
	"Every argument this stretch makes — including arguments that join new ideas to established " +
	"ones; conclusions reusable by id as premises of later chains; bare ideas (no argument) ride " +
	"the propositions list alone; pass [] when none — never omit the field.";

const findingsSchema = Type.Object({
	propositions: Type.Array(Type.Object(propositionProps), {
		description: propositionsDescription,
	}),
	chains: Type.Array(chainSchema, {
		description: chainsDescription,
	}),
});

const sessionPropositionProps = {
	...propositionProps,
	messageId: Type.String({
		description:
			"The message id of the ONE passage in this stretch that most directly states or explains this " +
			'proposition — copy it EXACTLY from that passage\'s "TEACHER [id]" label.',
	}),
};

const sessionFindingsSchema = Type.Object({
	propositions: Type.Array(Type.Object(sessionPropositionProps), {
		description: propositionsDescription,
	}),
	chains: Type.Array(chainSchema, {
		description: chainsDescription,
	}),
});

type FindingsSubmit = Static<typeof findingsSchema>;
type SessionFindingsSubmit = Static<typeof sessionFindingsSchema>;

const auditSchema = Type.Object({
	links: Type.Array(
		Type.Object({
			id: Type.String({ description: 'The proposition id from the findings ("p1", …).' }),
			linkTo: Type.String({
				description:
					"The id of the EXISTING graph node this proposition IS — your identity verdict. EQUIVALENCE BIAS (2026-09-27): paraphrases, rewordings, and compressions of the same claim MERGE; only genuinely distinct propositions stay apart.",
			}),
		}),
		{ description: "Identity verdicts — which findings propositions ARE existing graph nodes. A proposition absent from here = create a new node. Pass [] when none — never omit the field." },
	),
});

export type NotesFindings = SessionFindings;

function fillFindings<T extends { propositions: Array<{ aliases?: string[] }>; chains: unknown }>(raw: T): T {
	return {
		...raw,
		propositions: raw.propositions.map((p) => ({ ...p, aliases: p.aliases ?? [] })),
	};
}

function fillNotesFindings(raw: FindingsSubmit): FindingsSubmit {
	return fillFindings({
		...raw,
		propositions: raw.propositions.map((p) => {
			const stripped = { ...p } as typeof p & { messageId?: unknown };
			delete stripped.messageId;
			return stripped;
		}),
	});
}

function validateFindingsChains(value: FindingsSubmit, existingIds: ReadonlySet<string>): string | null {
	const ids = new Set(value.propositions.map((p) => p.id));
	for (const chain of value.chains) {
		if (chain.premises.length === 0) {
			return "chains: premises must name at least one proposition — a proposition with no argument stays in the propositions list alone.";
		}
		const unknown = [...chain.premises, chain.conclusion].find((id) => !ids.has(id) && !existingIds.has(id));
		if (unknown !== undefined) {
			return `chains: "${unknown}" is neither a submitted proposition id nor an existing idea id from THE GRAPH SO FAR — every premise and conclusion must resolve.`;
		}
		if (chain.premises.includes(chain.conclusion)) {
			return "chains: a conclusion cannot be its own premise.";
		}
	}
	return null;
}

function validateSessionAnchors(value: SessionFindingsSubmit, batchIds: ReadonlySet<string>): string | null {
	for (const p of value.propositions) {
		if (p.messageId.trim().length === 0) {
			return `propositions: "${p.id}" is missing its messageId — copy the message id from the brackets of the passage (TEACHER [id]) that most directly states or explains it.`;
		}
		if (!batchIds.has(p.messageId)) {
			return `propositions: "${p.id}" names messageId "${p.messageId}", which is not a passage of THIS stretch — copy the id from the brackets of one of this stretch's own TEACHER [id] passages.`;
		}
	}
	return null;
}

const asSessionFindings = (
	raw: {
		propositions: Array<{ id: string; name: string; statement: string; aliases?: string[]; messageId?: string }>;
		chains: Array<{ premises: string[]; conclusion: string }>;
	},
): SessionFindings => ({
	propositions: raw.propositions.map((p) => ({ ...p, aliases: p.aliases ?? [] })),
	chains: raw.chains,
});

function fillAudit(raw: Static<typeof auditSchema>): AuditVerdicts {
	return { links: raw.links };
}

export function validateAuditVerdicts(
	value: AuditVerdicts,
	validPropIds: ReadonlySet<string>,
	validNodeIds: ReadonlySet<string>,
): string | null {
	const seenPropIds = new Set<string>();
	for (const link of value.links) {
		if (!validPropIds.has(link.id)) {
			return `links: "${link.id}" is not one of the proposed finding ids — use only finding ids from propositions.`;
		}
		if (seenPropIds.has(link.id)) {
			return `links: finding "${link.id}" is linked more than once — supply at most one linkTo per finding.`;
		}
		seenPropIds.add(link.id);
		if (!validNodeIds.has(link.linkTo)) {
			return `links: linkTo "${link.linkTo}" does not exist in the learner's Sky — only link to real existing record ids returned by candidates/tools.`;
		}
	}
	return null;
}

const CURRICULUM_NOTE_LINE_RE =
	/^\[Curriculum (?:context|update)\]|^Curriculum:|^Active step:|^Step summary:|^Prerequisites:|^Verifiable objectives|^Objectives:|^Grounded source anchors|^Source anchors:|^Pedagogical spine|^(?:- )?Author lens:|^(?:- )?Key derivations:|^(?:- )?Notation conventions:|^(?:- )?(?:Book-specific|Common|Threshold) pitfalls:|^(?:- )?Architect teaching notes:|^- \[\d+\.\d+\]|^- \[obj_|^- \[source:/i;

const EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS = 2_800;

/**
 * Build a compact, read-only pedagogical context note (curriculum unit title,
 * objectives, source anchors, pedagogical spine, `curriculum-delta` updates,
 * referenced `[sky:...]` ids, and practice/check/modality diagnostics) appended
 * alongside the teacher prose so the extractor understands the conceptual target
 * without inflating coverage (bounded to <= 2,800 chars, WS-5 P-24).
 */
export function buildExtractionPedagogyNote(messages: ReadonlyArray<LhMessage>): string {
	const curriculumHeaderLines: string[] = [];
	const seenHeaderLines = new Set<string>();
	const skyRefs = new Set<string>();
	const diagnosticNotes: string[] = [];
	const seenDiag = new Set<string>();

	const errorCallIds = new Set<string>();
	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		if (
			m.isError ||
			(m.toolName === "record_lesson_evidence" &&
				typeof m.details === "object" &&
				m.details !== null &&
				(m.details as { ok?: unknown }).ok === false)
		) {
			errorCallIds.add(m.toolCallId);
		}
	}

	const collectSkyFromText = (text: string) => {
		for (const match of text.matchAll(/\[sky:([A-Za-z0-9_-]{3,80})\]/g)) {
			if (match[1]) skyRefs.add(match[1]);
		}
	};

	for (const m of messages) {
		if (
			m.role === "custom" &&
			(m.customType === "curriculum-context" || m.customType === "curriculum-delta") &&
			typeof m.content === "string"
		) {
			for (const rawLine of m.content.split(/\r?\n/)) {
				const trimmed = rawLine.trim();
				if (!trimmed || !CURRICULUM_NOTE_LINE_RE.test(trimmed)) continue;
				if (!seenHeaderLines.has(trimmed) && curriculumHeaderLines.length < 36) {
					seenHeaderLines.add(trimmed);
					curriculumHeaderLines.push(trimmed);
				}
			}
			collectSkyFromText(m.content);
		} else if (m.role === "custom" && m.customType === "graph-context") {
			if (typeof m.content === "string") {
				collectSkyFromText(m.content);
				for (const match of m.content.matchAll(/^- \[([A-Za-z0-9_-]{3,80})\]/gm)) {
					if (match[1]) skyRefs.add(match[1]);
				}
			}
			if (m.details && typeof m.details === "object") {
				const det = m.details as { propositions?: unknown; picks?: unknown };
				const list = Array.isArray(det.propositions)
					? det.propositions
					: Array.isArray(det.picks)
						? det.picks
						: [];
				for (const item of list) {
					if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
						const id = (item as { id: string }).id.trim();
						if (id) skyRefs.add(id);
					}
				}
			}
		} else if (m.role === "assistant" && Array.isArray(m.content)) {
			if (m.stopReason === "error" || m.stopReason === "aborted") continue;
			for (const b of m.content) {
				if (b.type === "text") {
					collectSkyFromText(b.text);
				} else if (b.type === "toolCall" && !errorCallIds.has(b.id)) {
					const args = (b.arguments ?? {}) as Record<string, unknown>;
					if (Array.isArray(args.target)) {
						for (const t of args.target) {
							if (typeof t === "string" && t.trim()) skyRefs.add(t.trim());
						}
					}
					if (b.name === "conclude" || b.name === "record_explanation_grade") {
						const misc = typeof args.misconception === "string" ? args.misconception.trim() : "";
						const verdict = typeof args.verdict === "string" ? args.verdict.trim().slice(0, 160) : "";
						const entry =
							misc ||
							(b.name === "conclude" && args.outcome && args.outcome !== "dismissed"
								? `${String(args.outcome)}: ${verdict}`
								: "");
						if (entry && !seenDiag.has(entry) && diagnosticNotes.length < 10) {
							seenDiag.add(entry);
							diagnosticNotes.push(`- ${entry}`);
						}
					} else if (b.name === "record_lesson_evidence" && args.status === "gap") {
						const misc = typeof args.misconception === "string" ? args.misconception.trim() : "";
						const summary =
							typeof args.evidenceSummary === "string" ? args.evidenceSummary.trim().slice(0, 180) : "";
						const entry = misc || summary;
						if (entry && !seenDiag.has(entry) && diagnosticNotes.length < 10) {
							seenDiag.add(entry);
							diagnosticNotes.push(`- ${entry}`);
						}
					}
				}
			}
		}
	}

	const sections: string[] = [];
	if (curriculumHeaderLines.length > 0) {
		sections.push(
			[
				"ACTIVE CURRICULUM CONTEXT (background framing — extract only ideas actually taught in the prose):",
				...curriculumHeaderLines,
			].join("\n"),
		);
	}
	if (skyRefs.size > 0) {
		sections.push(`REFERENCED EXISTING SKY IDS IN THIS LESSON: ${[...skyRefs].slice(0, 24).join(", ")}`);
	}
	if (diagnosticNotes.length > 0) {
		sections.push(
			[
				"CHECK & PRACTICE DIAGNOSTICS (extract any corrected conceptual truths, never learner-specific statements):",
				...diagnosticNotes,
			].join("\n"),
		);
	}
	if (sections.length === 0) return "";

	// Enforce hard 2,800-char ceiling cleanly without slicing mid-section if avoidable.
	const full = sections.join("\n");
	if (full.length <= EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS) return full;

	// Prioritize Sky refs & diagnostics, trimming curriculum header lines cleanly to fit budget.
	const tailSections = sections.slice(curriculumHeaderLines.length > 0 ? 1 : 0);
	const tailText = tailSections.join("\n");
	if (curriculumHeaderLines.length > 0) {
		const headerBudget = EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS - tailText.length - (tailText ? 1 : 0);
		if (headerBudget > 160) {
			const kept: string[] = [
				"ACTIVE CURRICULUM CONTEXT (background framing — extract only ideas actually taught in the prose):",
			];
			let used = kept[0]!.length;
			for (const line of curriculumHeaderLines) {
				if (used + 1 + line.length > headerBudget) break;
				kept.push(line);
				used += 1 + line.length;
			}
			const combined = [kept.join("\n"), tailText].filter(Boolean).join("\n");
			return combined.length <= EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS
				? combined
				: combined.slice(0, EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS);
		}
	}
	return full.slice(0, EXTRACTION_PEDAGOGY_NOTE_MAX_CHARS);
}

export const SESSION_MESSAGE_ID_RULE =
	"For each new proposition, copy the message ID of the passage that most directly states or explains it into messageId.";

export const SESSION_PREAMBLE =
	"You are the extraction stage of a learning application. You read one stretch of a source — a teaching " +
	"session, rendered as the teacher's prose in reading order — and report what it teaches as findings " +
	"for the learner's global knowledge graph, building on everything already extracted from this source.";

export const NOTES_PREAMBLE =
	"You are the extraction stage of a learning application. You read one stretch of a source — the " +
	"author's personal notes, rendered in reading order — and report what it teaches as findings for the " +
	"learner's global knowledge graph, building on everything already extracted from this source.";

export const EXTRACTION_CORE = {
	entailment: `Each chain is premises that JOINTLY entail a conclusion. Entailment is the only link that earns a
chain — where the real connection is historical or narrative (who argued what, how a debate or
exposition unfolds), there is no chain; keep the pieces as bare ideas or drop them. The direction of
the graph is upward: foundational ideas at the bottom, derived ideas above them, each chain showing
how its conclusion follows from what is more established — do not submit connections that carry no
derivation.`,
	knowledge: `The graph holds TRUE ideas about the world, nothing else — never anything about the learner, the
teacher, or this reading: not "the learner understands X" but X. A misconception enters as its TRUE
correction. Each statement is one self-contained idea at full precision. Wrap any mathematical formulas,
expressions, or symbolic variables in LaTeX delimiters ($...$ inline; $$...$$ for display math) — never
bare TeX like a_{L+1} or S_0.`,
	standalone: `Every idea must stand
alone for a reader who never saw this source: names and statements may not lean on the source's own
scaffolding (claim numbering, axiom tags, arc labels); a claim that only matters as part of how this
document is organized is not knowledge — drop it.`,
	continuation: `When the prompt carries THE GRAPH SO FAR, you are continuing a source already partly extracted: build
on it. Reference an existing idea by its id ("n_…") instead of restating it, and prefer chains that
lean on established conclusions as premises — derive new material from what is already derived. Do
not re-derive a conclusion the graph already holds unless the route is genuinely different.`,
	submission: `SUBMIT with one submit_findings call: every NEW core idea with a short name and a precise statement,
and every chain as premises + conclusion. A chain's premises and conclusion may be ids from this
submission OR existing ids from THE GRAPH SO FAR, verbatim. Premises within one chain are used
TOGETHER — independent arguments for the same conclusion are separate chains. A conclusion may
reappear, by id, as a premise of later chains. A bare idea that no argument uses rides the
propositions list alone. Include every field even when empty — "chains": [] when the source makes no
arguments. The tool's field descriptions carry the details.`,
} as const;

function composeExtractionInstructions(preamble: string, goal: string, selection: string): string {
	return `${preamble}\n\n${goal}\n${EXTRACTION_CORE.entailment}\n\n${EXTRACTION_CORE.knowledge}\n\n${selection} ${EXTRACTION_CORE.standalone}\n\n${EXTRACTION_CORE.continuation}\n\n${EXTRACTION_CORE.submission}`;
}

export const EXTRACTOR_INSTRUCTIONS = `${composeExtractionInstructions(
	SESSION_PREAMBLE,
	`THE GOAL: uncover the source's CORE IDEAS and show how everything derives from the foundations. The
source teaches by arguing — ideas worked out from other ideas, down to a foundation the rest stands on.
Your deliverable is twofold: the core ideas themselves, and the chains of reasoning that derive them.`,
	`Extract the load-bearing ideas of the subject — what a reference on it would teach — not the full run
of the discourse. An idea earns its place only when the source's arguments run through it — examples,
notation glosses, and restatements that no argument needs are not core ideas.`,
)}\n\n${SESSION_MESSAGE_ID_RULE}`;

export const NOTES_EXTRACTOR_INSTRUCTIONS = composeExtractionInstructions(
	NOTES_PREAMBLE,
	`THE GOAL: bring the knowledge in these notes into the learner’s knowledge graph. Notes may contain
definitions, formulas, facts, arguments, or outlines without forming a complete lesson. Report the
substantive ideas and the reasoning the notes support. A useful representation of this material is
the deliverable, not a reconstruction of the subject from its foundations.`,
	`Keep the meaningful definitions, formulas, claims, and explanations, including ideas that have no
derivation. Use chains for reasoning the notes give, including direct inferences from their stated
relationships. A sketch need not spell out every intermediate step, but a topic outline or component
dependency alone is not a derivation. Where the notes just state an idea, record it as a proposition
rather than constructing an argument for it. Select enough detail to preserve the knowledge, without
expanding the note into a full treatment of the subject.`,
);

export function sourceDigest(graph: DerivedGraph, sourceId: string): string {
	const nameOf = new Map(graph.nodes.map((n) => [n.id, n.name]));
	const ours = graph.nodes.filter((n) => n.provenance.some((pt) => pt.chatId === sourceId));
	const ourChains = graph.chains.filter((c) => c.provenance.some((pt) => pt.chatId === sourceId));
	if (ours.length === 0 && ourChains.length === 0) return "";
	const lines: string[] = [];
	lines.push("THE GRAPH SO FAR — everything already extracted from this source (reference these ids verbatim):");
	for (const n of ours) lines.push(`  ${n.id} | ${n.name} | ${n.statement.replace(/\s+/g, " ")}`);
	if (ourChains.length > 0) {
		lines.push("DERIVATIONS ALREADY RECORDED (build on these; do not re-derive them):");
		for (const c of ourChains) {
			const names = c.premises.map((p) => nameOf.get(p) ?? p).join(" ∧ ");
			lines.push(`  [${c.premises.join(" + ")} ⇒ ${c.conclusion}]  ${names} ⇒ ${nameOf.get(c.conclusion) ?? c.conclusion}`);
		}
	}
	return lines.join("\n");
}

export type StepCallback = (
	usage: Usage,
	model: string,
	step: number,
	finishReason: string,
	tools: string,
) => void;

export function runExtractor(
	engine: PiEngine | undefined,
	sourceId: string,
	prompt: string,
	existingIds: ReadonlySet<string>,
	batchIds: ReadonlySet<string>,
	signal: AbortSignal | undefined,
	onStep: StepCallback,
): Promise<SessionFindings> {
	return runSubmitAgent<SessionFindingsSubmit>({
		role: "extractor",
		chatId: sourceId,
		toolName: "submit_findings",
		toolDescription: "Submit the session findings.",
		parameters: sessionFindingsSchema,
		fill: fillFindings,
		validate: (value) => validateSessionAnchors(value, batchIds) ?? validateFindingsChains(value, existingIds),
		systemPrompt: EXTRACTOR_INSTRUCTIONS,
		prompt,
		engine,
		maxTurns: 4,
		signal,
		onStep,
		neverSubmitted: "the extractor never submitted findings",
		prepareArguments: healStringifiedArrays,
	}).then(asSessionFindings);
}

export function runNotesExtractor(
	engine: PiEngine | undefined,
	sourceId: string,
	prompt: string,
	existingIds: ReadonlySet<string>,
	signal: AbortSignal | undefined,
	onStep: StepCallback,
): Promise<NotesFindings> {
	return runSubmitAgent<FindingsSubmit>({
		role: "extractor",
		chatId: sourceId,
		toolName: "submit_findings",
		toolDescription: "Submit the notes findings.",
		parameters: findingsSchema,
		fill: fillNotesFindings,
		validate: (value) => validateFindingsChains(value, existingIds),
		systemPrompt: NOTES_EXTRACTOR_INSTRUCTIONS,
		prompt,
		engine,
		maxTurns: 4,
		signal,
		onStep,
		neverSubmitted: "the extractor never submitted findings",
		prepareArguments: healStringifiedArrays,
	}).then(asSessionFindings);
}

const AUDITOR_INSTRUCTIONS = `You reconcile newly extracted knowledge with existing graph records. The extractor has
already read the source and supplied its findings. Your task is to identify useful matches, not verify the source.

REVIEW THE PROVIDED RECORDS:
Your input already contains five ranked candidates per finding (or fewer when fewer exist). matches associates
finding ids with candidateIds; candidates contains each record once. For each finding, decide whether its main
knowledge point is already represented by one of these records. Link useful paraphrases, compressions and different
explanations of that same knowledge point. Otherwise leave the finding new. Shared subject matter alone is not a match.

A record's statement AND its matched aliases are accepted knowledge already in the graph. Use either as evidence
of what it represents; its name is just a label. If an accepted alias already states the incoming knowledge point,
recognize that match rather than reconsidering why the alias was grouped there. You are not redesigning earlier
nodes or finding the ideal granularity. Make a practical judgment, not a proof of exact logical equivalence.

After reviewing the candidates, an unmatched finding can remain new. You do not need to establish that no equivalent
exists anywhere in the graph. Additional tools are for a specific missing candidate or a named, promising source,
not for confirming every negative judgment. A fresh find_candidates search can add alternative wording; nextCursor
continues its fixed query. When a finding's phrasing is metaphor-heavy or uses unusual terminology and find_candidates
misses, use sky_search with a clean textbook phrasing to check for an existing match. Once a finding is decided,
revisit it only if another lookup actually supplies new evidence.

Complete this task by CALLING the submit_review TOOL with its links argument. A text message, including JSON
printed as text, does not submit a review. Each link supplies the finding's id and the existing record's id as linkTo.
Include only useful matches to existing records you have seen. Omitted findings become new nodes; use "links": []
when none match. Do not restate findings, invent relations, or justify verdicts in the output. The merger retains the
existing record's name and statement and adds the incoming wording as an alias with its provenance.`;

export function runAuditor(
	engine: PiEngine | undefined,
	sourceId: string,
	prompt: string,
	signal: AbortSignal | undefined,
	onStep: StepCallback,
	tools: Record<string, AgentTool<any>>,
	validation?: { validPropIds: ReadonlySet<string>; validNodeIds: ReadonlySet<string> },
): Promise<AuditVerdicts> {
	return runSubmitAgent({
		role: "auditor",
		chatId: sourceId,
		toolName: "submit_review",
		toolDescription: "Submit the identity verdicts ONLY (links) — never the propositions themselves.",
		parameters: auditSchema,
		fill: fillAudit,
		...(validation
			? {
					validate: (value: AuditVerdicts) =>
						validateAuditVerdicts(value, validation.validPropIds, validation.validNodeIds),
				}
			: {}),
		systemPrompt: AUDITOR_INSTRUCTIONS,
		prompt,
		engine,
		maxTurns: 8,
		signal,
		onStep,
		neverSubmitted: "the auditor never submitted a review",
		extraTools: tools,
		prepareArguments: healStringifiedArrays,
	});
}
