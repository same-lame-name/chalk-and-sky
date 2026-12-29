/**
 * PUT /api/keys/:id — save one key; DELETE — remove it (auth-keys wave,
 * 2026-09-19). `id` is the env-var/file key name (OPENROUTER_API_KEY, …).
 *
 * PUT body {value}: shape-gated (owner decision — bad pastes are 400s
 * naming the expected format, never stored; validation is SHAPE-ONLY, no
 * live pings). Saves take effect immediately (file + env reflected; no
 * restart). A var owned by the REAL env is persisted for later but NOT
 * reflected — the response's status row carries shadowedByEnv so the page
 * can explain why the saved key is not the live one.
 *
 * DELETE: gone from the file always; the env copy goes only when it was
 * the store's own reflection (a real env var stays — env wins). Idempotent
 * (absent key = success). Writable ids are the CURATED CATALOG ∪ THE
 * MODEL-PROVIDER env vars (provider-keys interlude); anything else is 404
 * — unknown file vars are preserved, not editable.
 */
import {
	AuthStorageError,
	deleteKey,
	isWritableAuthKey,
	saveKey,
	validateWritableKeyShape,
	verifyProviderApiKey,
	type KeyVerificationOutcome,
} from "@/src/server";

export const dynamic = "force-dynamic";

const STORAGE_ERROR = "Authorization storage is unavailable. No changes were saved.";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Params) {
	const { id } = await params;
	if (!isWritableAuthKey(id)) {
		return Response.json({ error: `unknown key "${id}"` }, { status: 404 });
	}
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "body must be JSON" }, { status: 400 });
	}
	if (!body || typeof body !== "object" || Array.isArray(body) || typeof (body as { value?: unknown }).value !== "string") {
		return Response.json({ error: "body must be {value: string}" }, { status: 400 });
	}
	const rawValue = (body as { value: string }).value;
	const shouldValidate = new URL(req.url).searchParams.get("validate") === "1" && process.env.NODE_ENV !== "test";
	let verification: KeyVerificationOutcome = "format-only";
	if (shouldValidate) {
		const shape = validateWritableKeyShape(id, rawValue);
		if (!shape.ok) return Response.json({ error: shape.error }, { status: 400 });
		const verified = await verifyProviderApiKey(id, rawValue);
		if (!verified.ok) return Response.json({ error: verified.error }, { status: 400 });
		verification = verified.verification;
	}
	try {
		const result = saveKey(id, rawValue);
		if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
		return Response.json({ status: result.status, verification });
	} catch (error) {
		if (!(error instanceof AuthStorageError)) throw error;
		return Response.json({ error: STORAGE_ERROR }, { status: 500 });
	}
}

export async function DELETE(_req: Request, { params }: Params) {
	const { id } = await params;
	if (!isWritableAuthKey(id)) {
		return Response.json({ error: `unknown key "${id}"` }, { status: 404 });
	}
	try {
		return Response.json({ status: deleteKey(id) });
	} catch (error) {
		if (!(error instanceof AuthStorageError)) throw error;
		return Response.json({ error: STORAGE_ERROR }, { status: 500 });
	}
}
