import assert from "node:assert/strict";
import test from "node:test";
import { PluginFrontendManager } from "../components/plugin-manager.ts";
import { SessionModel } from "../components/session-core.ts";
import type { PluginFrontendContext, PluginInfo, PluginProblemSnapshot, PluginProblemEditorProps, LhMessage } from "../src/core/index.ts";

const snapshot: PluginProblemSnapshot = { protocolVersion: 1, problemId: "p", pluginId: "fixture", typeId: "code", label: "Code", contractVersion: 1,
  input: { statement: "Code", mode: "composition", modelSolution: "solution", payload: {} }, problemSchema: { type: "object" }, submissionSchema: { type: "string" }, requiresProcessing: false, requiresSubmissionRefinement: false };
const occurrence = { messageId: "pose", contentIndex: 0, toolCallId: "call", toolName: "code_problem" };
const messages = [{ id: "pose", role: "assistant", content: [{ type: "toolCall", id: "call", name: "code_problem", arguments: snapshot.input }] },
  { id: "ack", role: "toolResult", toolCallId: "call", toolName: "code_problem", content: [], isError: false, details: { pluginProblem: snapshot } }] as unknown as LhMessage[];

test("problem renderer registration is owner-scoped, receiver-bound and removed with activation", async () => {
  const info = (id: string): PluginInfo => ({ id, origin: "community", enabled: true, status: "active", revision: "1", manifest: { apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "index.js" } });
  const contexts: PluginFrontendContext[] = [];
  const manager = new PluginFrontendManager({ fetch: async () => Response.json({}), pathname: () => "/", navigate() {}, async importModule() { return { activate(context) {
    contexts.push(context);
    context.registerProblemRenderer({ id: "code", supportedContractVersions: [1], mountSubmissionEditor() { assert.equal(this.id, "code"); return { update() {}, focus() {}, dispose() {} }; } });
  } }; } });
  try {
    manager.reconcile([info("one"), info("two")]); await new Promise<void>(resolve => setImmediate(resolve));
    const registrations = manager.getSnapshot().problemRenderers!;
    assert.deepEqual(registrations.map(entry => entry.pluginId), ["one", "two"]);
    registrations[0]!.renderer.mountSubmissionEditor({} as HTMLElement, {} as PluginProblemEditorProps);
    assert.throws(() => contexts[0]!.registerProblemRenderer({ ...registrations[0]!.renderer, supportedContractVersions: [] }), /contract versions/);
    manager.reconcile([info("two")]); assert.deepEqual(manager.getSnapshot().problemRenderers!.map(entry => entry.pluginId), ["two"]);
  } finally { manager.dispose(); }
});

test("server-read availability gates practice sends, and active draft identity survives canonical adoption", async () => {
  let available = false; let posts = 0;
  const model = new SessionModel({ chatId: "chat", initialMessages: messages, fetch: async (url, init) => {
    if (init?.method === "POST") { posts++; return new Response("Busy", { status: 409 }); }
    assert.equal(String(url), "/api/chats/chat");
    return Response.json({ messages, pluginProblemAvailability: { problemId: "p", status: available ? "available" : "unavailable" } });
  } });
  const draft = model.pluginProblemDraft(snapshot); draft.submission = { status: "ready", value: "draft code" }; draft.thinking = "trace";
  const input = { type: "plugin-problem-submission" as const, problemId: "p", occurrence, submission: "draft code" };
  assert.equal(await model.send(input), false); assert.equal(posts, 0);
  await model.reconcile(); assert.equal(model.getState().pluginProblemAvailability?.status, "unavailable");
  assert.equal(await model.send(input), false); assert.equal(posts, 0);
  available = true; await model.reconcile(); assert.equal(model.pluginProblemDraft(snapshot), draft);
  assert.equal(model.getState().pluginProblemAvailability?.status, "available");
  assert.equal(await model.send({ ...input, occurrence: { ...occurrence, messageId: "stale" } }), false); assert.equal(posts, 0);
  assert.equal(await model.send(input), false); assert.equal(posts, 1); assert.equal(model.pluginProblemDraft(snapshot), draft);
  assert.equal(draft.thinking, "trace"); assert.deepEqual(draft.submission, { status: "ready", value: "draft code" });
});

test("workspacePosture registration validates values, preserves dynamic getters, and refreshRenderers publishes without replacing registration identity", async () => {
  const info = (id: string): PluginInfo => ({ id, origin: "community", enabled: true, status: "active", revision: "1", manifest: { apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "index.js" } });
  let dynamicPosture: "workbench" | "compact" = "workbench";
  let capturedCtx!: PluginFrontendContext;
  const manager = new PluginFrontendManager({ fetch: async () => Response.json({}), pathname: () => "/", navigate() {}, async importModule() { return { activate(context) {
    capturedCtx = context;
    context.registerProblemRenderer({
      id: "code",
      supportedContractVersions: [1],
      workspacePosture() { return dynamicPosture; },
      mountSubmissionEditor() { return { update() {}, focus() {}, dispose() {} }; },
    });
    context.registerQuestionRenderer({
      id: "quiz",
      supportedContractVersions: [1],
      workspacePosture: "compact-only",
      mountAnswerEditor() { return { update() {}, focus() {}, dispose() {} }; },
    });
  } }; } });
  try {
    manager.reconcile([info("posture-plugin")]); await new Promise<void>(resolve => setImmediate(resolve));
    const snap1 = manager.getSnapshot();
    const probReg1 = snap1.problemRenderers![0]!;
    const questReg1 = snap1.questionRenderers![0]!;
    assert.equal(typeof probReg1.renderer.workspacePosture, "function");
    assert.equal((probReg1.renderer.workspacePosture as () => string)(), "workbench");
    assert.equal(questReg1.renderer.workspacePosture, "compact-only");

    assert.throws(() => capturedCtx.registerProblemRenderer({
      id: "bad",
      supportedContractVersions: [1],
      workspacePosture: "invalid" as never,
      mountSubmissionEditor() { return { update() {}, focus() {}, dispose() {} }; },
    }), /workspacePosture/);
    assert.throws(() => capturedCtx.registerQuestionRenderer({
      id: "bad-q",
      supportedContractVersions: [1],
      workspacePosture: "invalid" as never,
      mountAnswerEditor() { return { update() {}, focus() {}, dispose() {} }; },
    }), /workspacePosture/);

    let notifications = 0;
    const unsub = manager.subscribe(() => { notifications++; });
    try {
      dynamicPosture = "compact";
      capturedCtx.refreshRenderers();
      assert.equal(notifications, 1, "refreshRenderers publishes a new snapshot");
      const snap2 = manager.getSnapshot();
      assert.notEqual(snap2, snap1);
      assert.equal(snap2.problemRenderers![0], probReg1, "registration identity stays stable so live editors never remount");
      assert.equal((snap2.problemRenderers![0]!.renderer.workspacePosture as () => string)(), "compact");
    } finally {
      unsub();
    }
  } finally { manager.dispose(); }
});

test("SessionModel starts unseeded active plugin problems in syncing and accepts SSR-seeded availability on frame 0", () => {
  const unseeded = new SessionModel({ chatId: "chat", initialMessages: messages });
  assert.equal(unseeded.getState().reconciliation, "syncing");
  assert.equal(unseeded.readyRef, false);

  const seeded = new SessionModel({
    chatId: "chat",
    initialMessages: messages,
    initialPluginProblemAvailability: { problemId: "p", status: "available" },
  });
  assert.equal(seeded.getState().reconciliation, "ready");
  assert.equal(seeded.readyRef, true);
  assert.deepEqual(seeded.getState().pluginProblemAvailability, { problemId: "p", status: "available" });
});
