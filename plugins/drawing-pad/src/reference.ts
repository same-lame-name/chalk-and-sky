import type { PluginFrontendContext, PluginSessionViewInput } from "learnharness-plugin-api";

export interface Reference {
  label: string;
  question: string;
  context?: string;
  options: readonly { label: string; description?: string }[];
  multiple: boolean;
  extra?: string;
}

/** Only the host-selected, learner-facing projection is consumed here. */
export function referenceFor(input: PluginSessionViewInput): Reference | undefined {
  if (input.type === "thinking") return { label: "Problem", question: input.problem.statement, options: [], multiple: false };
  if (input.type === "plugin-problem-submission") {
    if (!input.available || typeof input.input?.statement !== "string" || !input.input.statement.trim()) return undefined;
    // Public problem statement only — never read payload, tests, or committed modelSolution.
    return { label: input.problem?.label || "Problem", question: input.input.statement, options: [], multiple: false };
  }
  if (input.type === "plugin-question-answer") {
    if (!input.revealed || !input.available || typeof input.input?.question !== "string" || !input.input.question.trim()) return undefined;
    // Public question prompt only — never read payload, tests, or modelSolution.
    return { label: input.question?.label || "Question", question: input.input.question, options: [], multiple: false };
  }
  if (input.type !== "answer" || !input.revealed || !input.available) return undefined;
  const question = input.question;
  const tool = question.occurrence.toolName;
  const label = tool === "probe" ? "Question" : tool === "recall" ? "Recall" : question.kind === "quiz"
    ? question.questionType === "predict" ? "Prediction" : "Check" : question.kind === "explain" ? "Explain" : "Question";
  return {
    label, question: question.question, context: question.context, multiple: question.mode === "multi-select",
    options: question.mode === "text" ? [] : question.options.map(option => ({ label: option.label,
      ...(question.kind !== "quiz" && option.description ? { description: option.description } : {}) })),
    ...(question.mode !== "text" && question.kind === "quiz" ? { extra: "Not sure yet" } :
      question.mode !== "text" && question.kind === "ask" ? { extra: "Other…" } : {}),
  };
}

export function mountReference(root: HTMLElement, ctx: PluginFrontendContext, reference: Reference, signal: AbortSignal): {
  slots: HTMLElement[]; dispose(): void;
} {
  const handles: { dispose(): void }[] = [];
  const slots: HTMLElement[] = [];
  const label = document.createElement("div");
  label.className = "drawing-pad-reference-label";
  label.textContent = reference.label + (reference.multiple ? " · select all that apply" : "");
  root.append(label);
  const markdown = (parent: HTMLElement, text: string, className: string) => {
    if (!text) return;
    const target = document.createElement("div"); target.className = className;
    parent.append(target); slots.push(target);
    handles.push(ctx.ui.mountMarkdown(target, { text }, { signal }));
  };
  markdown(root, reference.question, "drawing-pad-reference-question");
  if (reference.context) markdown(root, reference.context, "drawing-pad-reference-context");
  for (const option of reference.options) {
    const row = document.createElement("div"); row.className = "drawing-pad-reference-option";
    const mark = document.createElement("span"); mark.className = "drawing-pad-reference-mark";
    mark.dataset.multiple = String(reference.multiple);
    const body = document.createElement("div"); body.className = "drawing-pad-reference-option-body";
    row.append(mark, body); root.append(row);
    markdown(body, option.label, "drawing-pad-reference-option-label");
    if (option.description) markdown(body, option.description, "drawing-pad-reference-description");
  }
  if (reference.extra) {
    const extra = document.createElement("div");
    extra.className = "drawing-pad-reference-option drawing-pad-reference-extra";
    extra.textContent = reference.extra; root.append(extra);
  }
  return { slots, dispose() { for (const handle of handles) handle.dispose(); root.replaceChildren(); } };
}

const MIN_MATH_SCALE = 0.62;

/**
 * Proportionally scale wide KaTeX equations inside the world-pinned reference
 * card so display and inline math never overflow past the card's border.
 *
 * Uses strict Read -> Write DOM batching to prevent layout thrashing, and
 * scales via KaTeX's em-native `font-size` so both live layout and offscreen
 * `html-to-image` SVG exports preserve exact bounds and vertical rhythm.
 */
export function fitReferenceOverflow(root: HTMLElement): boolean {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(".katex-display > .katex, .katex"));
  if (candidates.length === 0) return false;
  const unique: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const el of candidates) {
    if (seen.has(el)) continue;
    seen.add(el);
    unique.push(el);
  }

  const cardWidth = root.clientWidth;
  if (cardWidth <= 0) return false;
  const widthKey = String(Math.round(cardWidth));
  const widthChanged = root.dataset.dpFitWidth !== widthKey;
  if (widthChanged) {
    for (const el of unique) {
      if (el.dataset.dpFitted === "1") {
        el.style.removeProperty("font-size");
        delete el.dataset.dpFitted;
      }
    }
    root.dataset.dpFitWidth = widthKey;
  }

  // Phase 1 (Read): measure all container widths, scroll widths, and base font sizes together.
  const rootStyle = typeof getComputedStyle === "function" ? getComputedStyle(root) : null;
  const padL = rootStyle ? parseFloat(rootStyle.paddingLeft) || 0 : 0;
  const padR = rootStyle ? parseFloat(rootStyle.paddingRight) || 0 : 0;
  const fallbackAvailable = Math.max(80, cardWidth - padL - padR);

  const updates: Array<{ el: HTMLElement; nextFontSizePx: number }> = [];
  for (const el of unique) {
    if (!widthChanged && el.dataset.dpFitted === "1") continue;
    const host = el.closest<HTMLElement>(".katex-display, .drawing-pad-reference-option-body, .drawing-pad-reference-question, .drawing-pad-reference-context") ?? root;
    const available = Math.min(fallbackAvailable, host.clientWidth > 0 ? host.clientWidth : fallbackAvailable);
    const needed = el.scrollWidth;
    if (needed > available + 1) {
      const basePx = (typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(el).fontSize) : NaN) || 15;
      const ratio = Math.max(MIN_MATH_SCALE, (available - 2) / needed);
      updates.push({ el, nextFontSizePx: Number((basePx * ratio).toFixed(2)) });
    }
  }

  // Phase 2 (Write): apply scaled font sizes in one clean write batch.
  if (updates.length === 0) return false;
  for (const { el, nextFontSizePx } of updates) {
    el.style.fontSize = `${nextFontSizePx}px`;
    el.dataset.dpFitted = "1";
  }
  return true;
}
