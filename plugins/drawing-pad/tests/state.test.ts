import assert from "node:assert/strict";
import { it } from "node:test";
import { Sheets } from "../src/state.ts";
import type { Stroke } from "../src/strokes.ts";

const stroke = (x = 10): Stroke => ({ tool: "pen", points: [{ x, y: 10, pressure: .5 }] });
const blank = { background: "data:image/png;base64,fixture", backgroundColor: "#141414", width: 500, height: 400, pixelRatio: 2 };

function fixture(kind: "teaching" | "practice" = "teaching") {
  let changes = 0, resets = 0;
  const sheets = new Sheets(() => changes++, () => resets++), state = sheets.session("a", kind);
  sheets.create(state, blank);
  return { sheets, state, changes: () => changes, resets: () => resets };
}

it("teaching clears only after acceptance, never on capture", () => {
  const { sheets, state } = fixture(); sheets.update(state, [stroke()]);
  const captured = sheets.capture(state)!;
  assert.equal(captured.sendImage, true); assert.equal(state.draft!.strokes.length, 1);
  sheets.accepted(captured); assert.equal(state.draft!.strokes.length, 0); assert.equal(sheets.pending(state), false);
});

it("failed/unacknowledged captures retain the drawing", () => {
  const { sheets, state } = fixture(); sheets.update(state, [stroke()]);
  sheets.capture(state); assert.equal(state.draft!.strokes.length, 1); assert.equal(sheets.pending(state), true);
});

it("teaching late acceptance cannot erase newer strokes or recoloring", () => {
  const { sheets, state } = fixture(); sheets.update(state, [stroke()]); const captured = sheets.capture(state)!;
  sheets.update(state, [...state.draft!.strokes, stroke(50)]); sheets.accepted(captured);
  assert.equal(state.draft!.strokes.length, 2);
  const recolor = sheets.capture(state)!; sheets.setColor("#ff0000"); sheets.accepted(recolor);
  assert.equal(state.draft!.strokes.length, 2);
});

it("practice keeps strokes, undo, and redo after acceptance and suppresses unchanged resends", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]);
  const captured = sheets.capture(state)!; sheets.accepted(captured);
  assert.equal(state.draft!.strokes.length, 1); assert.equal(sheets.pending(state), false);
  assert.equal(sheets.capture(state)!.sendImage, false);
});

it("supports Undo, Redo, and undoable Clear while preventing stale practice resends", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); sheets.accepted(sheets.capture(state)!);
  sheets.update(state, [...state.draft!.strokes, stroke(50)]); assert.equal(sheets.pending(state), true);
  sheets.undo(state); assert.equal(sheets.pending(state), false); assert.equal(sheets.canRedo(state), true);
  sheets.redo(state); assert.equal(sheets.pending(state), true); assert.equal(sheets.canRedo(state), false);
  sheets.clear(state); assert.equal(state.draft!.hasInk, false); assert.equal(sheets.pending(state), false);
  sheets.undo(state); assert.equal(state.draft!.hasInk, true); assert.equal(sheets.pending(state), true);
});

it("practice late acknowledgment marks only its captured image sent, retaining newer work", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); const captured = sheets.capture(state)!;
  sheets.update(state, [...state.draft!.strokes, stroke(50)]); sheets.accepted(captured);
  assert.equal(sheets.pending(state), true); assert.equal(state.draft!.strokes.length, 2);
});

it("fully erased history sends nothing but survives acceptance in practice", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); sheets.accepted(sheets.capture(state)!);
  sheets.update(state, [...state.draft!.strokes, { tool: "eraser", points: [{ x: 10, y: 10, pressure: .5 }] }]);
  assert.equal(sheets.pending(state), false); assert.equal(sheets.capture(state)!.sendImage, false);
  sheets.accepted(sheets.capture(state)!); assert.equal(state.draft!.strokes.length, 2);
  sheets.undo(state); assert.equal(sheets.pending(state), false, "the restored image was already sent");
});

it("off-screen ink remains eligible regardless of the current viewport", () => {
  const { sheets, state } = fixture(); sheets.update(state, [stroke(-1000000)]);
  assert.equal(sheets.pending(state), true); assert.equal(sheets.capture(state)!.sendImage, true);
});

it("panning, zooming, grid, and prompt hide never change content, revision, or acceptance", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); const captured = sheets.capture(state)!;
  const draft = state.draft;
  sheets.setTool(state, "hand");
  sheets.setCamera(state, { x: -10000, y: 5000 }, 1.75);
  sheets.toggleGrid(state);
  sheets.togglePromptHidden(state);
  assert.equal(state.draft, draft); assert.equal(sheets.signature(state), captured.signature);
  sheets.accepted(captured); assert.equal(sheets.pending(state), false);
  sheets.resetView(state); assert.equal(sheets.capture(state)!.sendImage, false);
});

it("export scale is frozen per attempt and does not edit ink or force unchanged practice resends", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); const captured = sheets.capture(state)!;
  assert.equal(captured.imageScale, 50); const draft = state.draft;
  sheets.setImageScale(25); assert.equal(captured.imageScale, 50); assert.equal(sheets.capture(state)!.imageScale, 25);
  assert.equal(state.draft, draft); sheets.accepted(captured); assert.equal(sheets.pending(state), false);
  sheets.update(state, [...state.draft!.strokes, stroke(80)]); assert.equal(sheets.capture(state)!.imageScale, 25);
});

it("teaching acceptance still clears after a camera-only change", () => {
  const { sheets, state } = fixture(); sheets.update(state, [stroke()]); const captured = sheets.capture(state)!;
  sheets.setPan(state, { x: 100, y: -500 }); sheets.accepted(captured);
  assert.equal(state.draft!.strokes.length, 0); assert.deepEqual(state.pan, { x: 100, y: -500 });
});

it("camera position belongs to each session and resets only with a new sheet/problem", () => {
  const { sheets, state } = fixture("practice"); sheets.observePoses(state, ["p1"], true); sheets.update(state, [stroke()]);
  sheets.setCamera(state, { x: -800, y: 1200 }, 2);
  assert.deepEqual(sheets.session("b", "practice").pan, { x: 0, y: 0 });
  assert.deepEqual(sheets.session("a", "practice").pan, { x: -800, y: 1200 });
  assert.equal(state.zoom, 2);
  sheets.setTool(state, "hand"); sheets.observePoses(state, ["p1", "p2"]);
  assert.deepEqual(state.pan, { x: 0, y: 0 }); assert.equal(state.zoom, 1); assert.equal(state.tool, "pen");
});

it("color changes recolor all held sheets and count as practice changes", () => {
  const { sheets, state } = fixture("practice"); sheets.update(state, [stroke()]); sheets.accepted(sheets.capture(state)!);
  const other = sheets.session("b", "teaching"); sheets.create(other, blank); sheets.update(other, [stroke(50)]);
  const before = other.draft!.revision; sheets.setColor("#ff0000");
  assert.equal(sheets.pending(state), true); assert.equal(other.draft!.revision, before + 1);
  assert.equal(sheets.capture(other)!.color, "#ff0000");
});

it("syncPalette updates live colors instantaneously without dropping strokes or resetting camera", () => {
  const { sheets, state } = fixture("practice");
  sheets.update(state, [stroke()]);
  sheets.setCamera(state, { x: 42, y: -17 }, 1.5);
  sheets.syncPalette("#112233", { ink: "#112233", cobalt: "#5b6cf0", plum: "#7c5ce6", ochre: "#c27d2e", teal: "#2d8a8a", chalk: "#222222" }, "light", "#ffffff");
  assert.equal(state.draft!.color, "#112233");
  assert.equal(state.draft!.palette, "light");
  assert.equal(state.draft!.backgroundColor, "#ffffff");
  assert.equal(state.draft!.strokes.length, 1);
  assert.equal(state.zoom, 1.5);
});

it("cacheBackground attaches export PNG only when draft id and palette match", () => {
  const { sheets, state } = fixture();
  sheets.update(state, [stroke()]);
  const draft = state.draft!;
  sheets.syncPalette("#abcdef", { ink: "#abcdef", cobalt: "#8fa4ff", plum: "#b39dff", ochre: "#e3a857", teal: "#56b8b8", chalk: "#f5f2eb" }, "dark", "#141414");
  sheets.cacheBackground(state, draft.id, "dark", "cached-png", "#141414");
  assert.equal(state.draft!.background, "cached-png");
  sheets.cacheBackground(state, draft.id + 99, "dark", "stale-png", "#000000");
  assert.equal(state.draft!.background, "cached-png");
});

it("pasted images count as pending content and clearAll clears strokes and image together", () => {
  const { sheets, state } = fixture();
  assert.equal(sheets.pending(state), false);
  sheets.setPastedImage(state, { dataUrl: "data:image/png;base64,AA==", width: 200, height: 120, x: 50, y: -60 });
  assert.equal(state.draft!.hasInk, true);
  assert.equal(sheets.pending(state), true);
  sheets.clearAll(state);
  assert.equal(state.draft!.hasInk, false);
  assert.equal(state.draft!.pastedImage, undefined);
  assert.equal(sheets.pending(state), false);
});

it("only a new accepted pose resets practice, not repeated/empty observations", () => {
  const { sheets, state, resets } = fixture("practice"); sheets.observePoses(state, ["pose1"], true); sheets.update(state, [stroke()]);
  sheets.observePoses(state, []); sheets.observePoses(state, ["pose1"]);
  assert.equal(state.draft!.strokes.length, 1); assert.equal(resets(), 0);
  sheets.observePoses(state, ["pose1", "pose2"]); assert.equal(state.draft, undefined); assert.equal(resets(), 1);
  sheets.observePoses(state, ["pose1", "pose2"]); assert.equal(resets(), 1);
});

it("closing a fully erased or untouched sheet handles retention cleanly", () => {
  const { sheets, state } = fixture();
  sheets.update(state, [stroke(), { tool: "eraser", points: [{ x: 10, y: 10, pressure: .5 }] }]);
  sheets.dropUntouched(state);
  assert.equal(state.draft!.strokes.length, 2);
  sheets.undo(state);
  assert.equal(sheets.pending(state), true);
  sheets.undo(state);
  sheets.dropUntouched(state);
  assert.equal(state.draft, undefined);
});

it("sheet change listeners unsubscribe and disposal loses window-owned drafts", () => {
  const { sheets, state } = fixture(); let calls = 0; const off = sheets.onChange(() => calls++);
  sheets.update(state, [stroke()]); off(); sheets.clear(state); assert.equal(calls, 1);
  sheets.dispose(); assert.equal(sheets.sessions.size, 0);
});

it("UI and camera updates notify local listeners without triggering host content refreshes", () => {
  const { sheets, state, changes } = fixture("practice");
  let localListeners = 0;
  sheets.onChange(() => { localListeners++; });
  const beforeHost = changes();

  sheets.setTool(state, "eraser");
  sheets.setTone(state, "cobalt");
  sheets.setSize(state, "fine");
  sheets.toggleGrid(state);
  sheets.togglePromptHidden(state);
  sheets.setPan(state, { x: 25, y: -40 });
  sheets.setCamera(state, { x: 10, y: 15 }, 1.5);
  sheets.resetView(state);

  assert.equal(changes(), beforeHost);
  assert.equal(localListeners, 8);

  sheets.update(state, [stroke()]);
  assert.equal(changes(), beforeHost + 1);
  sheets.setPastedImage(state, { dataUrl: "data:image/png;base64,AA==", width: 50, height: 50, x: 0, y: 0 });
  assert.equal(changes(), beforeHost + 2);
  sheets.undo(state);
  assert.equal(changes(), beforeHost + 3);
  sheets.redo(state);
  assert.equal(changes(), beforeHost + 4);
  sheets.clearAll(state);
  assert.equal(changes(), beforeHost + 5);
});
