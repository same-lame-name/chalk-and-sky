/**
 * build-icons.mjs — generate Windows (.ico) and PNG app icons from app/icon.svg.
 *
 * Uses @resvg/resvg-js (already a runtime dependency) so icon generation
 * works deterministically with zero extra native tooling. Renders the exact
 * 3-node constellation mark from app/icon.svg on a rounded Chalk badge so it
 * stays legible across dark and light Windows taskbars, Start menus, and Alt+Tab.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Resvg } from "@resvg/resvg-js";

const ROOT = path.resolve(import.meta.dirname, "..");
const ICON_SVG_PATH = path.join(ROOT, "app", "icon.svg");
const BUILD_DIR = path.join(ROOT, "build");
const ICO_PATH = path.join(BUILD_DIR, "icon.ico");
const PNG_PATH = path.join(BUILD_DIR, "icon.png");

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_SIZE = 512;

if (!fs.existsSync(ICON_SVG_PATH)) {
	console.error(`[build-icons] Missing source icon: ${ICON_SVG_PATH}`);
	process.exit(1);
}

const sourceSvg = fs.readFileSync(ICON_SVG_PATH, "utf-8");
const innerMatch = /<g\b[^>]*>([\s\S]*?)<\/g>/i.exec(sourceSvg);
if (!innerMatch) {
	console.error(`[build-icons] Could not locate <g> constellation geometry in ${ICON_SVG_PATH}`);
	process.exit(1);
}
const constellationPrimitives = innerMatch[1].trim();

/** Build a self-contained square badge SVG framing app/icon.svg cleanly. */
function badgeSvg(size) {
	// For 16px/24px taskbar/titlebar clarity, boost relative stroke slightly.
	const strokeWidth = size <= 24 ? "1.9" : "1.4";
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#242a26"/>
      <stop offset="100%" stop-color="#181c1a"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="46%" r="54%">
      <stop offset="0%" stop-color="#969EFF" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#969EFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="54" fill="url(#bg)" stroke="#3b433e" stroke-width="4"/>
  <rect x="8" y="8" width="240" height="240" rx="54" fill="url(#glow)"/>
  <g transform="translate(32, 32) scale(8)" fill="none" stroke="#969EFF" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
    ${constellationPrimitives}
  </g>
</svg>`;
}

function renderPng(size) {
	const resvg = new Resvg(badgeSvg(size), {
		fitTo: { mode: "width", value: size },
	});
	return resvg.render().asPng();
}

/** Pack PNG frames into a standard multi-resolution Windows .ico file. */
function encodeIco(frames) {
	const count = frames.length;
	const headerSize = 6;
	const dirSize = count * 16;
	let offset = headerSize + dirSize;

	const header = Buffer.alloc(headerSize);
	header.writeUInt16LE(0, 0); // reserved
	header.writeUInt16LE(1, 2); // type: 1 = ICO
	header.writeUInt16LE(count, 4); // image count

	const entries = [];
	const payloads = [];
	for (const { size, png } of frames) {
		const entry = Buffer.alloc(16);
		entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 means 256)
		entry.writeUInt8(size >= 256 ? 0 : size, 1); // height (0 means 256)
		entry.writeUInt8(0, 2); // color palette
		entry.writeUInt8(0, 3); // reserved
		entry.writeUInt16LE(1, 4); // color planes
		entry.writeUInt16LE(32, 6); // bits per pixel
		entry.writeUInt32LE(png.length, 8); // size of image data
		entry.writeUInt32LE(offset, 12); // offset from start of file
		entries.push(entry);
		payloads.push(png);
		offset += png.length;
	}

	return Buffer.concat([header, ...entries, ...payloads]);
}

fs.mkdirSync(BUILD_DIR, { recursive: true });
const frames = ICO_SIZES.map((size) => ({ size, png: Buffer.from(renderPng(size)) }));
fs.writeFileSync(ICO_PATH, encodeIco(frames));
fs.writeFileSync(PNG_PATH, Buffer.from(renderPng(PNG_SIZE)));

console.log(`[build-icons] generated ${ICO_PATH} (${ICO_SIZES.join(",")} px) and ${PNG_PATH} (${PNG_SIZE} px)`);
