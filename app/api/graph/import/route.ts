/**
 * POST /api/graph/import — unified personal-notes front door (WS-2.1).
 *
 * Delegates all format detection, magic-byte validation, ZIP-bomb guards,
 * PDF/DOCX/EPUB/HTML/UTF-8 conversion, and SHA-256 content fingerprinting to
 * `documentIngestion` (`src/server/document-ingestion.ts`), then runs the
 * shared `extraction.importNotes` pipeline with explicit duplicate consent
 * (`outcome: "duplicate"` unless `forceReextract=1`).
 */
import { createHash } from "node:crypto";
import * as path from "node:path";
import { PATHS } from "@/config.ts";
import {
	documentIngestion,
	extraction,
	flattenPdfOutline,
	linkNotesImportToCorpusSource,
	NotesImportError,
	sourceDirectory,
	stores,
	type IngestedDocumentFormat,
} from "@/src/server";
import {
	IMPORT_EXTENSIONS,
	MAX_IMPORT_BODY_BYTES,
	MAX_IMPORT_BYTES,
	UNSUPPORTED_TYPE_MESSAGE,
	validNotesPath,
} from "@/lib/notes-import-limits.ts";
import { FormBodyLimitError, readBoundedFormData } from "@/lib/bounded-form-data.ts";
import {
	emit,
	ModelsNotConfiguredError,
	PROVIDER_KEY_MISSING_CODE,
	ProviderKeyMissingError,
	type CurriculumOutlineHeading,
	type EmissionStats,
} from "@/src/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ImportResult {
	requestIndex: number;
	outcome: "completed" | "failed" | "partial" | "aborted" | "busy" | "duplicate";
	filePath: string;
	ok: boolean;
	stats?: EmissionStats;
	error?: string;
	existingSourceId?: string;
	existingFilePath?: string;
	code?: "models_not_configured" | (typeof PROVIDER_KEY_MISSING_CODE);
	missing?: string[];
	provider?: string;
	slots?: string[];
	notice?: string;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

const gImport = globalThis as typeof globalThis & {
	__lhActiveImportByFp?: Map<string, { filePath: string }>;
};

function activeImportByFp(): Map<string, { filePath: string }> {
	return (gImport.__lhActiveImportByFp ??= new Map());
}

type NotesFile =
	| {
			kind: "notes";
			text: string;
			bytes: Uint8Array;
			format: IngestedDocumentFormat;
			pageCount?: number;
			outline?: readonly CurriculumOutlineHeading[];
			contentSha256: string;
			notice?: string;
	  }
	| { kind: "refused"; error: string };

function formatSkyImportNotice(format: string, notices: readonly string[]): string | undefined {
	if (format === "pdf") {
		const skippedLine = notices.find((n) => n.startsWith("Skipped "));
		return skippedLine ? `Scanned pages may have errors. ${skippedLine}` : "Scanned pages may have errors.";
	}
	return notices.length > 0 ? notices.join(" ") : undefined;
}

function mapIngestionError(err: unknown, isPdfFile: boolean): string {
	const msg = err instanceof Error ? err.message : String(err);
	if (isPdfFile && /OCR is not supported|no extractable text/i.test(msg)) {
		return "OCR not supported yet.";
	}
	if (/binary or control characters|not valid UTF-8/i.test(msg)) {
		return "This file isn't plain text.";
	}
	return msg;
}

async function readNotesFile(file: File): Promise<NotesFile> {
	if (!IMPORT_EXTENSIONS.test(file.name)) {
		return { kind: "refused", error: UNSUPPORTED_TYPE_MESSAGE };
	}
	const bytes = new Uint8Array(await file.arrayBuffer());
	const isPdfFile = bytes.byteLength >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => bytes[i] === b);
	// Reject raw ZIP archives disguised as plain-text extensions (e.g. notes.txt)
	if (
		!isPdfFile &&
		!/\.(?:docx|epub)$/i.test(file.name) &&
		bytes.byteLength >= 4 &&
		bytes[0] === 0x50 &&
		bytes[1] === 0x4b &&
		bytes[2] === 0x03 &&
		bytes[3] === 0x04
	) {
		return { kind: "refused", error: "This file isn't plain text." };
	}
	try {
		const ingested = await documentIngestion.ingestBytes({
			name: file.name,
			bytes,
			includeOutline: true,
			maxMarkdownBytes: MAX_IMPORT_BYTES,
			pdfDetection: "magic-only",
		});
		const notice = formatSkyImportNotice(ingested.format, ingested.notices);
		const outline = ingested.outline?.outline?.length ? flattenPdfOutline(ingested.outline.outline) : undefined;
		return {
			kind: "notes",
			text: ingested.markdown,
			bytes,
			format: ingested.format,
			...(ingested.pageCount !== undefined ? { pageCount: ingested.pageCount } : {}),
			...(outline ? { outline } : {}),
			contentSha256: ingested.contentSha256,
			...(notice ? { notice } : {}),
		};
	} catch (err) {
		return { kind: "refused", error: mapIngestionError(err, isPdfFile) };
	}
}

export async function POST(request: Request) {
	let form: FormData;
	try {
		form = await readBoundedFormData(request, MAX_IMPORT_BODY_BYTES);
	} catch (err) {
		const oversized = err instanceof FormBodyLimitError;
		return Response.json(
			{
				results: [] as ImportResult[],
				error: oversized
					? "Import request is too large. Select fewer files."
					: "Could not read the upload. It may be incomplete; please select the files again.",
			},
			{ status: oversized ? 413 : 400 },
		);
	}
	const files = form.getAll("files").filter((f): f is File => f instanceof File);
	if (files.reduce((total, file) => total + file.size, 0) > MAX_IMPORT_BYTES) {
		return Response.json({ results: [] as ImportResult[], error: "Too big. Max 25 MB." }, { status: 413 });
	}
	if (files.length === 0) {
		return Response.json({ results: [] as ImportResult[], error: "no files" }, { status: 400 });
	}

	const suppliedPaths = form.getAll("paths");
	if (suppliedPaths.length > 0 && (suppliedPaths.length !== files.length || suppliedPaths.some((p) => typeof p !== "string"))) {
		return Response.json({ results: [], error: "Invalid import paths" }, { status: 400 });
	}
	const paths = suppliedPaths.length > 0 ? (suppliedPaths as string[]) : files.map((f) => f.name);
	if (files.some((file, i) => !validNotesPath(paths[i]!, file.name))) {
		return Response.json({ results: [], error: "Import contains an unsafe or mismatched relative path" }, { status: 400 });
	}
	const rawFolderId = form.get("folderId");
	const folderId = typeof rawFolderId === "string" && rawFolderId.trim() ? rawFolderId.trim() : null;
	const rawForce = form.get("forceReextract");
	const forceReextract = rawForce === "1" || rawForce === "true";

	const existingByFp = new Map<string, { id: string; filePath: string }>();
	if (!forceReextract) {
		try {
			for (const src of stores.graphStore.readSources()) {
				if (src.contentFp) existingByFp.set(src.contentFp, { id: src.id, filePath: src.filePath });
			}
		} catch {
			// Fail-open duplicate probe: never block import if source metadata read fails.
		}
	}
	const inBatchByFp = new Map<string, { filePath: string }>();
	const activeByFp = activeImportByFp();
	const dataDirScope = path.resolve(/* turbopackIgnore: true */ PATHS.data);

	const results: ImportResult[] = [];
	const queue = files.map((file, requestIndex) => ({ file, requestIndex, filePath: paths[requestIndex]! }));
	const workers = Array.from({ length: Math.min(3, files.length) }, async () => {
		for (;;) {
			const next = queue.shift();
			if (!next) return;
			const { file, requestIndex, filePath } = next;
			let claimedActiveKey: string | null = null;
			try {
				const notes = await readNotesFile(file);
				if (notes.kind === "refused") {
					results.push({ filePath, requestIndex, outcome: "failed", ok: false, error: notes.error });
					continue;
				}
				if (!forceReextract) {
					const dup = existingByFp.get(notes.contentSha256);
					if (dup) {
						results.push({
							filePath,
							requestIndex,
							outcome: "duplicate",
							ok: false,
							existingSourceId: dup.id,
							existingFilePath: dup.filePath,
							error: `Already imported as "${dup.filePath}". Re-extract to update or skip.`,
						});
						continue;
					}
					const batchDup = inBatchByFp.get(notes.contentSha256);
					if (batchDup) {
						results.push({
							filePath,
							requestIndex,
							outcome: "duplicate",
							ok: false,
							existingFilePath: batchDup.filePath,
							error: `Duplicate of "${batchDup.filePath}" in this upload.`,
						});
						continue;
					}
					const activeKey = `${dataDirScope}:${notes.contentSha256}`;
					const activeDup = activeByFp.get(activeKey);
					if (activeDup) {
						results.push({
							filePath,
							requestIndex,
							outcome: "duplicate",
							ok: false,
							existingFilePath: activeDup.filePath,
							error: `Duplicate of "${activeDup.filePath}" in this upload.`,
						});
						continue;
					}
					inBatchByFp.set(notes.contentSha256, { filePath });
					activeByFp.set(activeKey, { filePath });
					claimedActiveKey = activeKey;
				}
				const stats = await extraction.importNotes({ filePath, text: notes.text }, () => {
					sourceDirectory.registerImport(filePath, folderId);
					try {
						const notesSourceId = `src_${createHash("sha256").update(filePath).digest("hex").slice(0, 12)}`;
						linkNotesImportToCorpusSource({
							notesSourceId,
							filePath,
							format: notes.format,
							bytes: notes.bytes,
							markdown: notes.text,
							contentSha256: notes.contentSha256,
							pageCount: notes.pageCount ?? null,
							...(notes.outline ? { outline: notes.outline } : {}),
						});
					} catch {
						// Best-effort corpus bridge must never block Sky Notes import.
					}
				});
				results.push({
					filePath,
					requestIndex,
					outcome: "completed",
					ok: true,
					stats,
					...(notes.notice ? { notice: notes.notice } : {}),
				});
			} catch (err) {
				if (err instanceof ModelsNotConfiguredError) {
					results.push({
						filePath,
						ok: false,
						requestIndex,
						outcome: "failed",
						error: err.envelope.error,
						code: "models_not_configured",
						missing: err.envelope.missing,
					});
				} else if (err instanceof ProviderKeyMissingError) {
					results.push({
						filePath,
						ok: false,
						requestIndex,
						outcome: "failed",
						error: err.envelope.error,
						code: PROVIDER_KEY_MISSING_CODE,
						provider: err.envelope.provider,
						slots: err.envelope.slots,
					});
				} else {
					results.push({
						filePath,
						requestIndex,
						ok: false,
						outcome: err instanceof NotesImportError ? err.outcome : "failed",
						...(err instanceof NotesImportError ? { stats: err.partialStats } : {}),
						error: err instanceof Error ? err.message : String(err),
					});
				}
			} finally {
				if (claimedActiveKey !== null) {
					activeByFp.delete(claimedActiveKey);
				}
				emit("sources-changed", {});
			}
		}
	});
	await Promise.all(workers);
	return Response.json({ results });
}
