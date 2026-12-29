import assert from "node:assert/strict";
import { it } from "node:test";
import { exportBounds, exportRaster, inkBounds, referenceBounds, screenToWorld, viewOrigin, worldToScreen, zoomCameraAround } from "../src/geometry.ts";
import type { Stroke } from "../src/strokes.ts";

const pen = (x: number, y: number, pressure = .5): Stroke => ({ tool: "pen", points: [{ x, y, pressure }] });

it("blank sheets center origin on resize without changing world scale", () => {
  assert.deepEqual(viewOrigin(800, 600, { x: 0, y: 0 }), { x: 400, y: 300 });
  assert.deepEqual(viewOrigin(1200, 600, { x: 0, y: 0 }), { x: 600, y: 300 });
  assert.deepEqual(viewOrigin(1200, 600, { x: -1200, y: 2000 }), { x: -600, y: 2300 });
  assert.deepEqual(referenceBounds(600, 200), { x: -300, y: -100, width: 600, height: 200 });
});

it("wide viewports anchor the question left to free ~65–70% workspace; narrow viewports anchor top-center", () => {
  // Desktop split (>= 760px)
  const desktopOrigin = viewOrigin(1280, 900, { x: 0, y: 0 }, 300, 420, 1);
  assert.equal(desktopOrigin.x, 24 + 210);
  assert.ok(desktopOrigin.x + 210 < 500, "right two-thirds stays unobstructed workspace");

  // Narrow viewport (< 760px)
  const narrowOrigin = viewOrigin(720, 900, { x: 0, y: 0 }, 300, 420, 1);
  assert.equal(narrowOrigin.x, 360);
  assert.equal(narrowOrigin.y, 24 + 150);

  // Panning shifts camera translation identically
  const panned = viewOrigin(1280, 900, { x: -100, y: 50 }, 300, 420, 1);
  assert.equal(panned.x, desktopOrigin.x - 100);
  assert.equal(panned.y, desktopOrigin.y + 50);
});

it("zoomCameraAround keeps the hovered world coordinate pinned beneath the cursor", () => {
  const focus = { x: 640, y: 420 };
  const initialOrigin = viewOrigin(1280, 900, { x: 40, y: -30 }, 300, 420, 1);
  const worldBefore = screenToWorld(focus.x, focus.y, initialOrigin, 1);
  const zoomed = zoomCameraAround({ x: 40, y: -30 }, 1, 1.8, focus, 1280, 900, 300, 420);
  const nextOrigin = viewOrigin(1280, 900, zoomed.pan, 300, 420, zoomed.zoom);
  const screenAfter = worldToScreen(worldBefore.x, worldBefore.y, nextOrigin, zoomed.zoom);
  assert.ok(Math.abs(screenAfter.x - focus.x) < 1e-6);
  assert.ok(Math.abs(screenAfter.y - focus.y) < 1e-6);
});

it("layout camera adjustments never affect reference/export world bounds", () => {
  const history = [pen(-100, 300)];
  const before = exportBounds(420, 250, history);
  assert.deepEqual(exportBounds(420, 250, history), before);
});

it("ink bounds include dot pressure, highlighter width, and negative/remote coordinates", () => {
  assert.deepEqual(inkBounds([pen(-2000, 3000, 1)]), { x: -2002.25, y: 2997.75, width: 4.5, height: 4.5 });
  assert.deepEqual(inkBounds([{ tool: "pen", size: "highlighter", points: [{ x: 0, y: 0, pressure: 0.5 }] }]),
    { x: -7, y: -7, width: 14, height: 14 });
});

it("bounds include both endpoints and full radius of each variable-pressure segment", () => {
  assert.deepEqual(inkBounds([{ tool: "pen", points: [{ x: -20, y: 10, pressure: 0 }, { x: 200, y: -100, pressure: 1 }] }]),
    { x: -21.5, y: -101.5, width: 223, height: 113 });
});

it("export is the union of complete reference and visible ink plus margin", () => {
  assert.deepEqual(exportBounds(600, 200, [pen(1000, -500)]), { x: -324, y: -526, width: 1350, height: 650 });
});

it("blank references export only the minimal ink or pasted-image region, not the origin or viewport", () => {
  assert.deepEqual(exportBounds(0, 0, [pen(-2000, 3000)]), { x: -2026, y: 2974, width: 52, height: 52 });
  assert.deepEqual(exportBounds(0, 0, [], 24, { x: 10, y: -20, width: 200, height: 100 }), { x: -14, y: -44, width: 248, height: 148 });
});

it("export raster preserves ordinary density and uniformly downsamples large crops", () => {
  assert.deepEqual(exportRaster({ x: -500, y: -100, width: 800, height: 500 }, 2, 100), { width: 1600, height: 1000 });
  assert.deepEqual(exportRaster({ x: -20000, y: 9000, width: 10000, height: 5000 }, 2, 100), { width: 2000, height: 1000 });
  assert.deepEqual(exportRaster({ x: 10, y: -50000, width: 2000, height: 10000 }, 1, 100), { width: 400, height: 2000 });
  assert.deepEqual(exportRaster({ x: 0, y: 0, width: 1, height: 1e8 }, 2, 100), { width: 1, height: 2000 });
});

it("image scale applies before the fixed cap rather than shrinking an already capped image", () => {
  assert.deepEqual(exportRaster({ x: 0, y: 0, width: 1000, height: 600 }, 1, 50), { width: 500, height: 300 });
  assert.deepEqual(exportRaster({ x: 0, y: 0, width: 6000, height: 4000 }, 1, 50), { width: 2000, height: 1333 });
  assert.deepEqual(exportRaster({ x: 0, y: 0, width: 6000, height: 4000 }, 1, 25), { width: 1500, height: 1000 });
  assert.deepEqual(exportRaster({ x: 0, y: 0, width: 1000, height: 600 }, 2, 50), { width: 1000, height: 600 });
  for (const scale of [0, -1, 101, Infinity, NaN]) assert.throws(() => exportRaster({ x: 0, y: 0, width: 100, height: 100 }, 1, scale), /kept/);
});

it("impossible export bounds fail closed before bitmap allocation", () => {
  for (const width of [0, -1, Infinity, NaN]) assert.throws(() => exportRaster({ x: 0, y: 0, width, height: 100 }, 1, 100), /kept/);
  assert.throws(() => exportRaster({ x: Infinity, y: 0, width: 100, height: 100 }, 1, 100), /kept/);
});

it("erased distant strokes do not expand the crop and Undo restores their bounds", () => {
  const far = pen(-100000, 4000), near = pen(0, 0), erase: Stroke = { tool: "eraser", points: far.points };
  assert.deepEqual(exportBounds(0, 0, [far, near, erase]), { x: -26, y: -26, width: 52, height: 52 });
  assert.ok(exportBounds(0, 0, [far, near])!.width > 100000);
  assert.equal(exportBounds(600, 200, [far, erase]), undefined);
  assert.equal(inkBounds([]), undefined);
});
