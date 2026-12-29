/**
 * SourceOrganizationStore — SQLite WAL adapter (`source_folders` + `source_placements`).
 */

import { emptySourceOrganization, parseSourceOrganization, type SourceOrganization } from "../core/source-organization.ts";
import type { SourceOrganizationStore } from "../core/ports.ts";
import { emit } from "../core/events.ts";
import { assertGraphFormat, ensureGraphFormat } from "./graph-format.ts";
import { bumpGraphRevision, withDb, withTransaction } from "./sqlite/db.ts";

export const sourceOrganizationStore: SourceOrganizationStore = {
	read(): SourceOrganization {
		assertGraphFormat();
		return withDb((db) => {
			const folderRows = db
				.prepare(`SELECT id, name, parent_id, created_at, import_path FROM source_folders ORDER BY seq ASC`)
				.all() as Array<{
				id: string;
				name: string;
				parent_id: string | null;
				created_at: string;
				import_path: string | null;
			}>;
			const placementRows = db
				.prepare(`SELECT source_id, folder_id, name FROM source_placements`)
				.all() as Array<{ source_id: string; folder_id: string | null; name: string | null }>;
			if (folderRows.length === 0 && placementRows.length === 0) return emptySourceOrganization();
			const folders = folderRows.map((f) => ({
				id: f.id,
				name: f.name,
				parentId: f.parent_id,
				createdAt: f.created_at,
				...(f.import_path !== null ? { importPath: f.import_path } : {}),
			}));
			const placements: SourceOrganization["placements"] = {};
			for (const p of placementRows) {
				placements[p.source_id] = {
					folderId: p.folder_id,
					...(p.name !== null ? { name: p.name } : {}),
				};
			}
			return parseSourceOrganization({ version: 1, folders, placements });
		});
	},

	write(state: SourceOrganization): void {
		assertGraphFormat();
		const valid = parseSourceOrganization(state);
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(`DELETE FROM source_folders`).run();
				db.prepare(`DELETE FROM source_placements`).run();
				const insFolder = db.prepare(
					`INSERT INTO source_folders (id, seq, name, parent_id, created_at, import_path)
					 VALUES (?, ?, ?, ?, ?, ?)`,
				);
				for (let i = 0; i < valid.folders.length; i++) {
					const f = valid.folders[i]!;
					insFolder.run(f.id, i, f.name, f.parentId ?? null, f.createdAt, f.importPath ?? null);
				}
				const insPlace = db.prepare(
					`INSERT INTO source_placements (source_id, folder_id, name) VALUES (?, ?, ?)`,
				);
				for (const [sourceId, p] of Object.entries(valid.placements)) {
					insPlace.run(sourceId, p.folderId ?? null, p.name ?? null);
				}
				bumpGraphRevision(db);
			});
		});
		emit("sources-changed", {});
	},
};
