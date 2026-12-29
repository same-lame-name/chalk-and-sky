import { modelCatalogHttp, refreshConnectionCatalog, refreshModelCatalog } from "@/src/server";
import type { ModelCatalogHttpRefreshResponse } from "@/src/core";

const headers = { "Cache-Control": "no-store" };

/**
 * The model picker's data (model-control wave): pi-ai's configured-provider
 * catalog as client-safe DTOs — id/name/cost/context/modality plus each
 * model's SUPPORTED thinking levels (per its thinkingLevelMap). Pass
 * `?refresh=1` to force-bypass the 60s connection catalog TTL.
 */
export async function GET(req?: Request) {
	const force = req ? new URL(req.url).searchParams.get("refresh") === "1" : false;
	await refreshConnectionCatalog(undefined, { force, notifyCatalogReaders: false });
	return Response.json(modelCatalogHttp(), { headers });
}

/** Explicit user-initiated catalog refresh: refreshes both the Zod-validated
 *  pi.dev remote shards (persisted to disk) and live provider/connection catalogs. */
export async function POST() {
	let remoteError: unknown = null;
	let connectionOk = true;
	const [remoteResult] = await Promise.all([
		refreshModelCatalog().catch((err: unknown) => {
			remoteError = err;
			return null;
		}),
		refreshConnectionCatalog(undefined, { force: true, notifyCatalogReaders: false }).catch((err: unknown) => {
			connectionOk = false;
			console.warn("[models] connection catalog refresh failed:", err instanceof Error ? err.message : String(err));
		}),
	]);
	const catalog = modelCatalogHttp();
	if (remoteResult === null) {
		console.warn("[models] remote pi.dev catalog refresh failed:", remoteError instanceof Error ? remoteError.message : String(remoteError));
		// If connected providers refreshed cleanly with live models, return the
		// updated catalog with a calm non-blocking notice instead of throwing it away behind a 502.
		const hasLiveErrors = Object.keys(catalog.liveErrors ?? {}).length > 0;
		if (connectionOk && catalog.models.length > 0 && !hasLiveErrors) {
			return Response.json(
				{
					outcome: "unchanged",
					catalog,
					remoteWarning: "Connected providers refreshed, though extra catalog updates from pi.dev couldn't be reached right now.",
				} satisfies ModelCatalogHttpRefreshResponse,
				{ headers },
			);
		}
		return Response.json(
			{ error: "Couldn't refresh the model catalog. Check your connection and try again." },
			{ status: 502, headers },
		);
	}
	return Response.json({ outcome: remoteResult, catalog } satisfies ModelCatalogHttpRefreshResponse, { headers });
}
