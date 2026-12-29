/**
 * Server barrel surface for content-addressed binary blobs (`data/blobs/`).
 */
import { PATHS } from "../../config.ts";
import { withDb } from "../store/sqlite/db.ts";
import { isValidBlobId, readBlob, type StoredBlob } from "../store/sqlite/blobs.ts";

export type { StoredBlob };

export function readStoredBlob(hash: string): StoredBlob | null {
	if (!isValidBlobId(hash)) return null;
	return withDb((db, dataDir) => readBlob(db, dataDir, hash), PATHS.data);
}
