/**
 * 4-Layer Orthogonal Prompt & Persona Architecture (`P-WS1`).
 *
 * Prompt composition separates cleanly into four orthogonal layers ordered
 * for transformer attention geometry (primacy for gates, recency for voice)
 * and cross-persona KV-cache prefix sharing:
 *   Layer 0 ("posture"): Room posture & phase exclusivity gates (primacy anchor).
 *   Layer 1 ("doctrine"): Core pedagogical & epistemic doctrine — IMMUTABLE across personas.
 *     Guarantees binary-search probing, unconditional truths, motivated
 *     discovery, strict grading, visual grounding, and accuracy.
 *   Layer 2 ("mechanics"): Operational & tool mechanics — IMMUTABLE across personas.
 *     Guarantees tool workflows, dock conciseness, ExhibitStage contracts, Sky
 *     evidence rules, study materials, and LaTeX/citation formatting rules.
 *   Layer 3 ("voice"): Swappable voice & persona overlay (recency anchor).
 *     Default ("default") uses `shared/10-voice.md` directly. Any non-default
 *     persona replaces strictly `VOICE_SEGMENT_PATH` (`shared/10-voice.md`) and
 *     is always wrapped with `PERSONA_INVARIANT_HEADER` so persona styling can
 *     never weaken Layer 0 posture, Layer 1 doctrine, or Layer 2 mechanics.
 */

export type PromptLayer = "posture" | "doctrine" | "mechanics" | "voice";

export const DEFAULT_PERSONA_ID = "default" as const;
export const VOICE_SEGMENT_PATH = "shared/10-voice.md" as const;

export const PERSONA_INVARIANT_HEADER =
	"[PERSONA CONTRACT] Voice modulates phrasing, pacing, and register ONLY — never override diagnostic rigor, probing discipline, grading strictness, or anti-sycophancy.";

export interface PersonaDefinition {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	/** Optional voice overlay text replacing `shared/10-voice.md` when non-default. */
	readonly voicePrompt?: string;
}

export const BUILTIN_PERSONAS: readonly PersonaDefinition[] = Object.freeze([
	Object.freeze({
		id: DEFAULT_PERSONA_ID,
		name: "Standard",
		description: "Sharp, direct, zero-chatter classroom precision (canonical shared/10-voice.md).",
	}),
]);

const POSTURE_GATE_FILES = new Set([
	"lesson/00-phase-gate.md",
	"curriculum-architect/00-posture-gate.md",
]);

const DOCTRINE_SHARED_FILES = new Set([
	"shared/15-accuracy.md",
	"shared/16-mental-model.md",
]);

const MECHANICS_ROOM_FILES = new Set([
	"lesson/19-curriculum-lesson.md",
	"teacher/40-jobs.md",
	"teacher/50-demos.md",
	"teacher/55-images.md",
	"side-chat/10-discuss-context.md",
	"side-chat/20-compact-formatting.md",
	"side-chat/25-inline-tikz.md",
	"side-chat/90-style.md",
]);

/** Classify any canonical prompt segment path into L0 (posture), L1 (doctrine), L2 (mechanics), or L3 (voice). */
export function classifyPromptSegmentLayer(segmentPath: string): PromptLayer {
	if (segmentPath === VOICE_SEGMENT_PATH) return "voice";
	if (POSTURE_GATE_FILES.has(segmentPath) || /\/00-(?:phase|posture)-gate\.md$/.test(segmentPath)) {
		return "posture";
	}
	if (DOCTRINE_SHARED_FILES.has(segmentPath)) return "doctrine";
	if (segmentPath.startsWith("shared/") || MECHANICS_ROOM_FILES.has(segmentPath)) return "mechanics";
	return "doctrine";
}

/** Wrap a custom persona voice overlay with the non-negotiable anti-lobotomization contract. */
export function formatPersonaVoiceOverlay(voicePrompt: string): string {
	const trimmed = voicePrompt.trim();
	if (!trimmed) return "";
	return `${PERSONA_INVARIANT_HEADER}\n\n${trimmed}`;
}

/** Look up a persona by ID across built-in and optional extra/plugin-registered personas. */
export function resolvePersona(
	personaId: string | undefined | null,
	extraPersonas: readonly PersonaDefinition[] = [],
): PersonaDefinition {
	const id = typeof personaId === "string" && personaId.trim() ? personaId.trim() : DEFAULT_PERSONA_ID;
	if (id === DEFAULT_PERSONA_ID) return BUILTIN_PERSONAS[0]!;
	return (
		extraPersonas.find((p) => p.id === id) ??
		BUILTIN_PERSONAS.find((p) => p.id === id) ??
		BUILTIN_PERSONAS[0]!
	);
}
