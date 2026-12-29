import assert from "node:assert/strict";
import { it } from "node:test";
import type { PluginSessionViewInput } from "learnharness-plugin-api";
import { fitReferenceOverflow, referenceFor } from "../src/reference.ts";

const question = {
  id: "q",
  kind: "quiz",
  question: "$x^2$?",
  context: "**Context**",
  mode: "single-select",
  options: [{ value: "b", label: "$b$", description: "do not leak old quiz description" }, { value: "a", label: "$a$" }],
  occurrence: { messageId: "m", contentIndex: 0, toolCallId: "q", toolName: "quiz" },
};

function input(extra = {}): PluginSessionViewInput {
  return { type: "answer", question, revealed: true, available: true, ...extra } as unknown as PluginSessionViewInput;
}

it("preserves exact host option order and Markdown without quiz descriptions", () => {
  const reference = referenceFor(input())!;
  assert.equal(reference.question, "$x^2$?"); assert.equal(reference.context, "**Context**");
  assert.deepEqual(reference.options, [{ label: "$b$" }, { label: "$a$" }]); assert.equal(reference.extra, "Not sure yet");
});

it("unrevealed or unavailable native questions produce no reference", () => {
  assert.equal(referenceFor(input({ revealed: false })), undefined); assert.equal(referenceFor(input({ available: false })), undefined);
});

it("includes applicable non-quiz option descriptions without learner selections", () => {
  const reference = referenceFor(input({ question: { ...question, kind: "ask" }, draft: { values: ["a"], text: "private" } }))!;
  assert.equal(reference.options[0]!.description, "do not leak old quiz description");
  assert.equal(JSON.stringify(reference).includes("private"), false); assert.equal(reference.extra, "Other…");
});

it("text-mode questions have no artificial option rows", () => {
  const reference = referenceFor(input({ question: { ...question, mode: "text", kind: "explain" } }))!;
  assert.equal(reference.options.length, 0); assert.equal(reference.extra, undefined);
});

it("native practice uses the supplied statement, not model solution or draft", () => {
  const reference = referenceFor({ type: "thinking", problem: { statement: "Solve $x$", modelSolution: "secret" }, draft: { thinking: "unsent" } } as unknown as PluginSessionViewInput)!;
  assert.equal(reference.question, "Solve $x$"); assert.equal(JSON.stringify(reference).includes("secret"), false);
});

it("plugin questions and plugin practice problems pin ONLY their public prompt/statement, never payload or solutions", () => {
  const pluginQ = referenceFor({
    type: "plugin-question-answer",
    revealed: true,
    available: true,
    question: { label: "Coding question" },
    input: { question: "Implement `fib(n)`.", payload: { secret: "PRIVATE_PAYLOAD", modelSolution: "PRIVATE_SOLUTION" } },
  } as unknown as PluginSessionViewInput)!;
  assert.equal(pluginQ.label, "Coding question");
  assert.equal(pluginQ.question, "Implement `fib(n)`.");
  assert.deepEqual(pluginQ.options, []);
  assert.equal(JSON.stringify(pluginQ).includes("PRIVATE_"), false);

  assert.equal(
    referenceFor({
      type: "plugin-question-answer",
      revealed: false,
      available: true,
      question: { label: "Coding question" },
      input: { question: "Hidden check" },
    } as unknown as PluginSessionViewInput),
    undefined,
  );

  const pluginP = referenceFor({
    type: "plugin-problem-submission",
    available: true,
    problem: { label: "Coding problem" },
    input: { statement: "Solve two-sum in $O(n)$.", modelSolution: "PRIVATE_SOLUTION", payload: { secret: true } },
  } as unknown as PluginSessionViewInput)!;
  assert.equal(pluginP.label, "Coding problem");
  assert.equal(pluginP.question, "Solve two-sum in $O(n)$.");
  assert.deepEqual(pluginP.options, []);
  assert.equal(JSON.stringify(pluginP).includes("PRIVATE_"), false);
  assert.equal(JSON.stringify(pluginP).includes("secret"), false);
});

it("ordinary text, unavailable, and malformed plugin inputs start blank", () => {
  for (const type of ["text", "plugin-question-answer", "plugin-problem-submission", "unavailable"]) {
    assert.equal(referenceFor({ type, input: { payload: { secret: true } } } as unknown as PluginSessionViewInput), undefined);
  }
});

it("fitReferenceOverflow proportionally scales overflowing KaTeX blocks without touching narrow equations", () => {
  const makeEl = (scrollWidth: number, clientWidth: number, fontSizePx = 16) => {
    const styles = new Map<string, string>();
    const dataset: Record<string, string | undefined> = {};
    const host = { clientWidth };
    return {
      scrollWidth,
      clientWidth,
      dataset,
      style: {
        set fontSize(v: string) { styles.set("font-size", v); },
        get fontSize() { return styles.get("font-size") ?? ""; },
        removeProperty(k: string) { styles.delete(k); },
      },
      closest: () => host,
      _baseFontSize: fontSizePx,
    };
  };
  const wideEq = makeEl(480, 360, 16);
  const narrowEq = makeEl(120, 360, 16);
  const fakeRoot = {
    clientWidth: 400,
    dataset: {} as Record<string, string | undefined>,
    querySelectorAll: () => [wideEq, narrowEq],
  } as unknown as HTMLElement;

  const prevGetComputedStyle = globalThis.getComputedStyle;
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = (el: unknown) => {
    if (el === fakeRoot) return { paddingLeft: "20px", paddingRight: "20px", fontSize: "14.5px" };
    return { fontSize: `${(el as { _baseFontSize?: number })._baseFontSize ?? 16}px` };
  };
  try {
    const changed = fitReferenceOverflow(fakeRoot);
    assert.equal(changed, true);
    assert.equal(wideEq.dataset.dpFitted, "1");
    const scaledPx = parseFloat(wideEq.style.fontSize);
    assert.ok(scaledPx > 10 && scaledPx < 13, `expected scaled font-size ~11.93px, got ${scaledPx}`);
    assert.equal(narrowEq.dataset.dpFitted, undefined);
    assert.equal(narrowEq.style.fontSize, "");
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});
