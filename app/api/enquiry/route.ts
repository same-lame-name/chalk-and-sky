import { ENQUIRY_TARGETS, type EnquiryTarget } from "@/src/core";
import { enquiryService, EnquiryValidationError } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseListParam(raw: string | null): string[] | undefined {
	if (!raw) return undefined;
	const items = raw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	return items.length > 0 ? items : undefined;
}

/**
 * GET /api/enquiry — unified scoped cross-app search across Sky stars,
 * Lesson messages, and Side Notes.
 */
export async function GET(request: Request) {
	const url = new URL(request.url);
	const query = url.searchParams.get("q") ?? "";
	const rawTargets = parseListParam(url.searchParams.get("targets"));
	const targets: EnquiryTarget[] = rawTargets
		? rawTargets.filter((t): t is EnquiryTarget => (ENQUIRY_TARGETS as readonly string[]).includes(t))
		: [...ENQUIRY_TARGETS];

	if (rawTargets && targets.length !== rawTargets.length) {
		return Response.json(
			{ error: `Invalid target(s). Supported: ${ENQUIRY_TARGETS.join(", ")}`, code: "invalid_targets" },
			{ status: 400 },
		);
	}

	const rawLimit = url.searchParams.get("limit");
	const limit = rawLimit !== null ? Number(rawLimit) : undefined;
	if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) {
		return Response.json({ error: "limit must be a positive integer.", code: "invalid_limit" }, { status: 400 });
	}

	const rawOrigin = url.searchParams.get("origin");
	const origin = rawOrigin === "lesson" || rawOrigin === "notes" || rawOrigin === "all" ? rawOrigin : undefined;
	if (rawOrigin !== null && !origin) {
		return Response.json({ error: `Invalid origin "${rawOrigin}".`, code: "invalid_origin" }, { status: 400 });
	}

	const rawSemantic = url.searchParams.get("semantic");
	const useSemantic = rawSemantic === "0" || rawSemantic === "false" ? false : undefined;
	const rawRetrySemantic = url.searchParams.get("retrySemantic");
	const bypassSemanticCooldown = rawRetrySemantic === "1" || rawRetrySemantic === "true";

	const chatIds = parseListParam(url.searchParams.get("chatIds"));
	const folderIds = parseListParam(url.searchParams.get("folderIds"));
	const rawCurriculumId = url.searchParams.get("curriculumId")?.trim();
	const curriculumId = rawCurriculumId || undefined;

	try {
		const result = await enquiryService.enquire(
			{
				query,
				targets,
				scope: {
					...(chatIds ? { chatIds } : {}),
					...(folderIds ? { folderIds } : {}),
					...(curriculumId ? { curriculumId } : {}),
					...(origin ? { origin } : {}),
				},
				...(limit !== undefined ? { limit } : {}),
				...(useSemantic !== undefined ? { useSemantic } : {}),
				...(bypassSemanticCooldown ? { bypassSemanticCooldown: true } : {}),
			},
			{ signal: request.signal },
		);
		return Response.json(result);
	} catch (err) {
		if (err instanceof EnquiryValidationError) {
			return Response.json({ error: err.message, code: err.code }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : String(err);
		return Response.json({ error: message, code: "enquiry_failed" }, { status: 500 });
	}
}
