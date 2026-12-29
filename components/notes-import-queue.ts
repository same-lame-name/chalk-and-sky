import { IMPORT_EXTENSIONS, MAX_IMPORT_BYTES, validNotesPath } from "@/lib/notes-import-limits";
import type { NotesImportResult } from "./notes-import";

export const notesPath = (file: File): string => file.webkitRelativePath || file.name;
/** Folder imports silently exclude dot-prefixed files and directories below
 * the chosen root. The root is segment 0 and stays importable even when hidden. */
const hiddenInFolder = (file: File): boolean => file.webkitRelativePath.split("/").slice(1).some((part) => part.startsWith("."));
/** From the last dot of the file name, lower-cased. A dot that starts the name (".DS_Store") or ends it ("notes.") is not an extension. */
const extensionLabel = (name: string): string => {
	const dot = name.lastIndexOf(".");
	return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : "no extension";
};
/** One line per reason for a whole pick, so a big folder cannot flood the error list. */
const unsupportedSummary = (extensions: readonly string[]): string =>
	`Skipped ${extensions.length} ${extensions.length === 1 ? "file that isn't" : "files that aren't"} text, Markdown, or PDF (${[...new Set(extensions)].join(", ")}).`;
const unsafeSummary = (count: number): string =>
	`Skipped ${count} ${count === 1 ? "file with a name" : "files with names"} the import can't use (e.g. a ':' in the name).`;
export interface AcceptedNotesFile {
	file: File;
	index: number;
	path: string;
}

export interface SkippedNotesFile {
	index: number;
	message: string;
}

/** Validate and partition a picker or drop selection without duplicating
 *  path/extension/size rules across the Sky Staging Sheet and queue. */
export function partitionNotesSelection(
	files: readonly File[],
	startIndex = 0,
): {
	accepted: AcceptedNotesFile[];
	skipped: SkippedNotesFile[];
	nextIndex: number;
} {
	const accepted: AcceptedNotesFile[] = [];
	const skipped: SkippedNotesFile[] = [];
	const unsafe: number[] = [];
	const unsupported: { index: number; extension: string }[] = [];
	let sequence = startIndex;
	for (const file of files) {
		const index = sequence++;
		const path = notesPath(file);
		if (file.webkitRelativePath && hiddenInFolder(file)) continue;
		if (!validNotesPath(path, file.name)) unsafe.push(index);
		else if (!IMPORT_EXTENSIONS.test(file.name)) unsupported.push({ index, extension: extensionLabel(file.name) });
		else if (file.size > MAX_IMPORT_BYTES) skipped.push({ index, message: `${path}: Too big. Max 25 MB.` });
		else accepted.push({ file, index, path });
	}
	if (unsafe.length > 0) skipped.push({ index: unsafe[0]!, message: unsafeSummary(unsafe.length) });
	if (unsupported.length > 0) {
		skipped.push({
			index: unsupported[0]!.index,
			message: unsupportedSummary(unsupported.map(({ extension }) => extension)),
		});
	}
	skipped.sort((a, b) => a.index - b.index);
	return { accepted, skipped, nextIndex: sequence };
}

export interface ImportQueueSnapshot {
	importing: boolean;
	errors: string[];
	notices: string[];
	completion: number;
}
export const EMPTY_IMPORT_QUEUE: ImportQueueSnapshot = { importing: false, errors: [], notices: [], completion: 0 };

/** PR198's refill-on-completion, one-request-per-file transport, extended to
 * accept later selections. One instance per page, NOT three workers per click.
 * Only pending/in-flight Files are retained; no retry or persisted upload queue. */
export function createNotesImportQueue(post: (files: readonly File[]) => Promise<NotesImportResult[]>) {
	const listeners = new Set<() => void>();
	const pending: { file: File; index: number }[] = [];
	const failures = new Map<number, string>();
	const notices = new Map<number, string>();
	let active = 0, sequence = 0;
	let snapshot = EMPTY_IMPORT_QUEUE;
	const ordered = (map: Map<number, string>) => [...map].sort(([a], [b]) => a - b).map(([, text]) => text);
	const publish = (completed = false) => {
		snapshot = { importing: active > 0 || pending.length > 0, errors: ordered(failures), notices: ordered(notices), completion: snapshot.completion + Number(completed) };
		for (const listener of [...listeners]) listener();
	};
	// Normalize a synchronously throwing transport to the same async settlement.
	const send = async (file: File) => post([file]);
	function pump(): void {
		while (active < 3 && pending.length > 0) {
			const { file, index } = pending.shift()!;
			active++;
			void (async () => {
				try {
					const [r] = await send(file);
					if (!r) throw new Error("Invalid import response. Check the graph before retrying.");
					if (!r.ok) {
						const details = [r.provider, r.missing?.join(", "), r.slots?.join(", ")].filter(Boolean);
						failures.set(index, `${r.filePath}: ${r.error}${r.code ? `\n${[r.code, ...details].join(" — ")}` : ""}`);
					} else if (r.notice) notices.set(index, `${r.filePath}: ${r.notice}`);
				} catch (error) {
					// Never retry an ambiguous response: the merge may have committed.
					failures.set(index, `${notesPath(file)}: ${error instanceof Error ? error.message : String(error)}`);
				} finally {
					active--;
					pump();
					publish(active === 0 && pending.length === 0);
				}
			})();
		}
	}
	return {
		getSnapshot: () => snapshot,
		subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
		append(files: readonly File[]) {
			if (files.length === 0) return;
			if (!snapshot.importing) { failures.clear(); notices.clear(); sequence = 0; }
			const { accepted, skipped, nextIndex } = partitionNotesSelection(files, sequence);
			sequence = nextIndex;
			for (const entry of accepted) pending.push({ file: entry.file, index: entry.index });
			for (const entry of skipped) failures.set(entry.index, entry.message);
			const hadWork = active > 0 || pending.length > 0;
			pump();
			publish(!hadWork);
		},
	};
}
