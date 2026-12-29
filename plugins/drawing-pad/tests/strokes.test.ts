import assert from "node:assert/strict";
import { it } from "node:test";
import { inkSignature, segmentTouchesStroke, shouldAppendPoint, strokeBounds, strokeWidth, visibleStrokes, type Point, type Stroke } from "../src/strokes.ts";

const point = (x: number, y = 0, pressure = .5): Point => ({ x, y, pressure });
const pen = (points: Point[], extra: Partial<Stroke> = {}): Stroke => ({ tool: "pen", points, ...extra });
const erase = (points: Point[]): Stroke => ({ tool: "eraser", points });
const clear = (): Stroke => ({ tool: "clear", points: [] });

it("uses reference pressure widths and purposeful fine/highlighter sizes", () => {
  assert.equal(strokeWidth(point(0, 0, 0), point(0, 0, 0)), 1.5);
  assert.equal(strokeWidth(point(0), point(1)), 3);
  assert.equal(strokeWidth(point(0, 0, 1), point(0, 0, 1)), 4.5);
  assert.ok(strokeWidth(point(0), point(1), "fine") < strokeWidth(point(0), point(1), "medium"));
  assert.equal(strokeWidth(point(0), point(1), "highlighter"), 14);
});

it("erases a whole crossing stroke, not only its touched segment", () => {
  const a = pen([point(0), point(100)]), b = pen([point(0, 60), point(100, 60)]);
  assert.deepEqual(visibleStrokes([a, b, erase([point(50, -30), point(50, 30)])]), [b]);
});

it("handles dot strokes and single-contact erasers", () => {
  const dot = pen([point(10, 10)]);
  assert.deepEqual(visibleStrokes([dot, erase([point(10, 10)])]), []);
});

it("includes the reference eraser contact radius and ink edge", () => {
  const a = pen([point(0), point(100)]);
  assert.deepEqual(visibleStrokes([a, erase([point(50, 13)])]), []);
  assert.deepEqual(visibleStrokes([a, erase([point(50, 14)])]), [a]);
});

it("undoing an eraser or clear marker restores exact complete strokes", () => {
  const a = pen([point(0), point(100)]), b = pen([point(10, 50), point(80, 50)]);
  const erased = [a, erase([point(50)])];
  assert.equal(visibleStrokes(erased).length, 0);
  assert.deepEqual(visibleStrokes(erased.slice(0, -1)), [a]);

  const cleared = [a, b, clear()];
  assert.equal(visibleStrokes(cleared).length, 0);
  assert.deepEqual(visibleStrokes(cleared.slice(0, -1)), [a, b]);
});

it("a pen stroke drawn after erasing is not retroactively erased", () => {
  const first = pen([point(0)]), next = pen([point(0)]);
  assert.deepEqual(visibleStrokes([first, erase([point(0)]), next]), [next]);
});

it("empty histories, empty pen records and fully erased/cleared histories have no signature", () => {
  assert.equal(inkSignature([], "#facc15"), "");
  assert.equal(inkSignature([pen([])], "#facc15"), "");
  assert.equal(inkSignature([pen([point(0)]), erase([point(0)])], "#facc15"), "");
  assert.equal(inkSignature([pen([point(0)]), clear()], "#facc15"), "");
});

it("signatures describe visible content, tone, size, and pasted images rather than no-op eraser history", () => {
  const a = pen([point(0), point(100)]);
  const b = pen([point(0), point(100)], { tone: "cobalt" });
  const c = pen([point(0), point(100)], { size: "highlighter" });
  const palette = { ink: "#111111", cobalt: "#5b6cf0", plum: "#7c5ce6", ochre: "#c27d2e", teal: "#2d8a8a", chalk: "#eeeeee" };
  assert.equal(inkSignature([a], "#facc15"), inkSignature([a, erase([point(0, 100)])], "#facc15"));
  assert.notEqual(inkSignature([a], "#facc15"), inkSignature([a], "#ffffff"));
  assert.notEqual(inkSignature([a], palette), inkSignature([b], palette));
  assert.notEqual(inkSignature([a], "#facc15"), inkSignature([c], "#facc15"));
  assert.ok(inkSignature([], "#facc15", { dataUrl: "data:image/png;base64,AA==", width: 100, height: 80, x: 10, y: 10 }).length > 0);
});

it("decimates micro-jitter points while keeping deliberate movement and pressure shifts", () => {
  assert.equal(shouldAppendPoint(point(10, 10, 0.5), point(10.3, 10.3, 0.5), 1), false);
  assert.equal(shouldAppendPoint(point(10, 10, 0.5), point(12, 10, 0.5), 1), true);
  assert.equal(shouldAppendPoint(point(10, 10, 0.5), point(10.1, 10.1, 0.7), 1), true);
});

it("does not mutate stroke arrays while resolving erasers", () => {
  const a = pen([point(0), point(100)]), history = [a, erase([point(50)])];
  const before = JSON.stringify(history);
  visibleStrokes(history);
  assert.equal(JSON.stringify(history), before);
});

it("segmentTouchesStroke detects exact hits, contact boundaries, and distant misses", () => {
  const line = pen([point(0, 0), point(100, 0)]);
  assert.equal(segmentTouchesStroke(line, point(200, 200), point(250, 250)), false);
  assert.equal(segmentTouchesStroke(line, point(50, -20), point(50, 20)), true);
  assert.equal(segmentTouchesStroke(line, point(50, 13), point(50, 13)), true);
  assert.equal(segmentTouchesStroke(line, point(50, 14), point(50, 14)), false);
  assert.equal(segmentTouchesStroke(pen([point(10, 10)]), point(10, 10), point(10, 10)), true);
});

it("strokeBounds refreshes cached AABB when a mutating stroke grows", () => {
  const growing = pen([point(10, 10)]);
  const initial = strokeBounds(growing);
  assert.ok(initial.maxX < 20);
  growing.points.push(point(250, 180));
  const expanded = strokeBounds(growing);
  assert.ok(expanded.maxX >= 250);
  assert.ok(expanded.maxY >= 180);
});
