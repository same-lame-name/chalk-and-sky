import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Type } from "typebox";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute, type ImageFileResult } from "../tool-execute.ts";
import { resolveSourcePath } from "./fs-shared.ts";
import { detectSupportedImageMimeTypeFromFile, processImage } from "../image-processing/index.ts";

const PDF_MAGIC = Buffer.from("%PDF-", "ascii");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const BINARY_PROBE_BYTES = 8192;

function binaryDocumentRejection(absolutePath: string, buffer: Buffer): string | null {
	const ext = path.extname(absolutePath).toLowerCase();
	const startsWithPdf = buffer.length >= PDF_MAGIC.length && buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);
	if (startsWithPdf || ext === ".pdf") {
		return "Cannot read binary PDF with `read`. Use the `pdf` tool to inspect local PDF files, or `read_material` for attached curriculum materials.";
	}
	const startsWithZip = buffer.length >= ZIP_MAGIC.length && buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC);
	if (startsWithZip || ext === ".docx" || ext === ".epub") {
		const label = ext === ".docx" ? "DOCX" : ext === ".epub" ? "EPUB" : "compressed archive";
		return `Cannot read binary ${label} file with \`read\`. Use \`read_material\` to read extracted text from attached curriculum materials.`;
	}
	const probe = buffer.subarray(0, Math.min(buffer.length, BINARY_PROBE_BYTES));
	if (probe.includes(0)) {
		return "Cannot read binary file with `read` (supports UTF-8 text files and PNG/JPEG/GIF/WebP/BMP images).";
	}
	return null;
}

/**
 * The read tool — sources v0 (2026-09): a Node port of pi's read semantics
 * for the learner's local files. The flow is learner-owned: he pastes file
 * paths into the chat, the agent reads on its own terms (nothing is
 * auto-injected). Broad local reads remain the scope, except the shared
 * sensitive-location/credential denials and optional folder boundary in fs-shared.ts; this is not a sandbox.
 *
 * Ported behaviors (mirroring pi's dist/core/tools/read.js):
 * - text files: utf-8, offset (1-indexed) / limit slicing, and the
 *   2000-line / 50KB truncation ceiling with actionable "use offset=N"
 *   continuation notices — a huge file never silently floods the context.
 * - image files (jpg/png/gif/webp/bmp): returned as native image content
 *   parts so the vision-capable model actually SEES them (teacher's
 *   glm-5.3-flash accepts image input per pi's zai catalog; tool-execute's
 *   toToolResult maps ImageFileResult to pi's ImageContent).
 * - unreadable/missing files throw — pi turns that into an error tool
 *   result the model sees and recovers from.
 *
 * Usage guidance ships in the description (the self-contained-tools
 * principle, user-decided 2026-09: system prompts reference only
 * always-on tools — read IS always-on, but its doctrine still lives here).
 */

const MAX_LINES = 2000;
const MAX_BYTES = 50 * 1024;

const readInput = Type.Object({
	path: Type.String({ minLength: 1, description: "File path (relative to home or absolute)." }),
	offset: Type.Optional(Type.Integer({ minimum: 1, description: "1-indexed start line." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, description: "Max lines to read." })),
});

function formatSize(bytes: number): string {
	return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)}KB` : `${bytes}B`;
}

/** Truncate one line to at most `maxBytes` UTF-8 bytes without splitting code points. */
function truncateUtf8Bytes(text: string, maxBytes: number): string {
	if (Buffer.byteLength(text, "utf-8") <= maxBytes) return text;
	let lo = 0;
	let hi = Math.min(text.length, maxBytes);
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (Buffer.byteLength(text.slice(0, mid), "utf-8") <= maxBytes) lo = mid;
		else hi = mid - 1;
	}
	if (lo > 0) {
		const code = text.charCodeAt(lo - 1);
		if (code >= 0xd800 && code <= 0xdbff) lo--;
	}
	return text.slice(0, lo);
}

/** Slice + truncate the text body, pi's continuation-notice style. */
function readTextSlice(text: string, offset: number | undefined, limit: number | undefined): string {
	const allLines = text.split("\n");
	const totalLines = allLines.length;
	const startLine = offset ? Math.max(0, offset - 1) : 0;
	if (startLine >= totalLines) {
		throw new Error(`Offset ${offset} is beyond end of file (${totalLines} lines total)`);
	}
	// honor an explicit limit first (never beyond EOF)
	let selected = allLines.slice(startLine, limit !== undefined ? startLine + limit : totalLines);
	// then the 2000-line ceiling
	let truncatedBy: "lines" | "bytes" | null = null;
	if (selected.length > MAX_LINES) {
		selected = selected.slice(0, MAX_LINES);
		truncatedBy = "lines";
	}
	// then the 50KB ceiling
	if (Buffer.byteLength(selected.join("\n"), "utf-8") > MAX_BYTES) {
		while (selected.length > 0 && Buffer.byteLength(selected.join("\n"), "utf-8") > MAX_BYTES) {
			selected.pop();
		}
		if (selected.length === 0) {
			const head = truncateUtf8Bytes(allLines[startLine]!, MAX_BYTES);
			const nextOffset = startLine + 2;
			const continuation = nextOffset <= totalLines ? ` Use offset=${nextOffset} to continue.` : "";
			return `${head}\n\n[Showing line ${startLine + 1} of ${totalLines} (truncated at ${formatSize(MAX_BYTES)} limit; remainder of line omitted).${continuation}]`;
		}
		truncatedBy = "bytes";
	}
	if (truncatedBy === null) {
		const remaining = totalLines - (startLine + selected.length);
		if (remaining > 0) {
			return `${selected.join("\n")}\n\n[${remaining} more lines in file. Use offset=${startLine + selected.length + 1} to continue.]`;
		}
		return selected.join("\n");
	}
	const endLineDisplay = startLine + selected.length;
	const reason =
		truncatedBy === "lines" ? `${MAX_LINES} line limit` : `${formatSize(MAX_BYTES)} limit`;
	return `${selected.join("\n")}\n\n[Showing lines ${startLine + 1}-${endLineDisplay} of ${totalLines} (${reason}). Use offset=${endLineDisplay + 1} to continue.]`;
}

/**
 * The read tool, shared verbatim by the prober and the teacher. Sources v1
 * (2026-09-19): the description is pi-verbatim (user: copy tool usage
 * guidance exactly) — the teaching doctrine moved to the shared prompt
 * fragment (prompts/shared/). Relative paths resolve against the
 * learner's home (fs-shared.ts), the harness's anchor.
 */
export type ReadModel = Pick<Model<Api>, "input" | "inputLimits">;

/** One implementation for every learner-file reader. Bind the active model
 * per agent, rather than sharing mutable model state between conversations.
 * Home-relative paths, text slicing and the app's abort guard stay unchanged;
 * image detection/processing and its notes follow native Pi read behavior. */
export function createReadTool(model?: ReadModel): AgentTool<typeof readInput> {
	return {
		name: "read",
		label: "read",
		description: "Read a UTF-8 text file (truncated at 2000 lines / 50.0KB; paginate with offset/limit) or image (jpg/png/gif/webp/bmp, returned as attachment). File access settings apply; call ls without a path for allowed roots.",
		parameters: readInput,
		execute: serverExecute("read", readInput, async ({ path: rawPath, offset, limit }, { signal }): Promise<string | ImageFileResult> => {
			const absolute = resolveSourcePath(rawPath);
			const stat = await fs.stat(absolute);
			const MAX_READ_BYTES = 25 * 1024 * 1024;
			if (stat.size > MAX_READ_BYTES) {
				throw new Error(`File is too large to read directly (${Math.round(stat.size / (1024 * 1024))} MB; limit 25 MB).`);
			}
			const mime = await detectSupportedImageMimeTypeFromFile(absolute);
			const buffer = await fs.readFile(absolute, { signal });
			if (mime) {
				const processed = await processImage(buffer, mime, { resizeOptions: model?.inputLimits?.images?.resize });
				signal?.throwIfAborted();
				const note = processed.ok
					? [`Read image file [${processed.mimeType}]`, ...processed.hints]
					: [`Read image file [${mime}]`, processed.message];
				if (model && !model.input.includes("image")) {
					note.push("[Current model does not support images. The image will be omitted from this request.]");
				}
				return {
					text: note.join("\n"),
					...(processed.ok ? { images: [{ data: processed.data, mimeType: processed.mimeType }] } : {}),
				};
			}
			const binaryRejection = binaryDocumentRejection(absolute, buffer);
			if (binaryRejection) {
				throw new Error(binaryRejection);
			}
			return readTextSlice(buffer.toString("utf-8"), offset, limit);
		}),
	};
}

export const readTool = createReadTool();
