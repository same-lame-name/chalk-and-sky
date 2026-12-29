import {
	createDocumentIngestionService,
	documentIngestion,
	MAX_DOCUMENT_BODY_BYTES,
	MAX_DOCUMENT_FILE_BYTES,
	MAX_DOCUMENT_MARKDOWN_BYTES,
	MAX_DOCUMENT_PDF_PAGES,
} from "./document-ingestion.ts";
import type { convertPdf } from "../agent/subagents/pdf-ops.ts";

export {
	MAX_DOCUMENT_BODY_BYTES,
	MAX_DOCUMENT_FILE_BYTES,
	MAX_DOCUMENT_MARKDOWN_BYTES,
	MAX_DOCUMENT_PDF_PAGES,
};

/**
 * Pure upload conversion wrapper delegating to unified `document-ingestion.ts`.
 * Uses the process-wide `documentIngestion` singleton (globalThis 3-slot semaphore)
 * by default so up to 3 concurrent files convert cleanly across all surfaces;
 * optional `convertPdf`/`maxConcurrency` overrides are kept for isolated unit tests.
 */
export function createPluginDocumentConverter(
	deps: { convertPdf?: typeof convertPdf; maxConcurrency?: number } = {},
) {
	const service =
		deps.convertPdf === undefined && deps.maxConcurrency === undefined
			? documentIngestion
			: createDocumentIngestionService({
					convertPdf: deps.convertPdf,
					maxConcurrency: deps.maxConcurrency,
				});
	return {
		async convert(
			request: Request,
			signal: AbortSignal,
		): Promise<{ name: string; markdown: string; notices: string[] }> {
			const result = await service.ingestRequest(request, signal);
			return {
				name: result.name,
				markdown: result.markdown,
				notices: result.notices,
			};
		},
	};
}
