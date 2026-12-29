import type { CurriculumObjective, ObjectiveStatus, UnitStatus } from "@/src/core";
import {
	CurriculumError,
	dismissCurriculumUnitRevisit,
	resetCurriculumUnitProgress,
	updateUnitManualProgress,
} from "@/src/server";

const VALID_UNIT_STATUSES = new Set<UnitStatus>([
	"not_started",
	"partial",
	"in_progress",
	"explored",
	"solid",
	"skipped_verified",
	"bypassed",
]);

const VALID_OBJ_STATUSES = new Set<ObjectiveStatus>(["unassessed", "demonstrated", "gap"]);

export async function PATCH(
	req: Request,
	ctx: { params: Promise<{ id: string; unitId: string }> },
): Promise<Response> {
	const { id, unitId } = await ctx.params;
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Malformed JSON body." }, { status: 400 });
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
	}
	const rec = body as Record<string, unknown>;
	try {
		if (rec.action === "reset") {
			const unit = resetCurriculumUnitProgress(id, unitId);
			return Response.json({ unit });
		}
		if (rec.action === "dismiss_revisit") {
			const unit = dismissCurriculumUnitRevisit(id, unitId);
			return Response.json({ unit });
		}
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
	const patch: { status?: UnitStatus; objectives?: CurriculumObjective[]; learnerNotes?: string } = {};

	if (rec.status !== undefined) {
		if (typeof rec.status !== "string" || !VALID_UNIT_STATUSES.has(rec.status as UnitStatus)) {
			return Response.json({ error: "Invalid unit status." }, { status: 400 });
		}
		patch.status = rec.status as UnitStatus;
	}
	if (rec.objectives !== undefined) {
		if (!Array.isArray(rec.objectives)) {
			return Response.json({ error: "objectives must be an array." }, { status: 400 });
		}
		const validated: CurriculumObjective[] = [];
		for (const item of rec.objectives) {
			if (!item || typeof item !== "object" || Array.isArray(item)) {
				return Response.json({ error: "Invalid objective entry." }, { status: 400 });
			}
			const o = item as Record<string, unknown>;
			if (
				typeof o.id !== "string" ||
				!o.id.trim() ||
				typeof o.text !== "string" ||
				!o.text.trim() ||
				typeof o.status !== "string" ||
				!VALID_OBJ_STATUSES.has(o.status as ObjectiveStatus)
			) {
				return Response.json({ error: "Invalid objective entry." }, { status: 400 });
			}
			validated.push({
				id: o.id,
				text: o.text,
				status: o.status as ObjectiveStatus,
				...(typeof o.evidence === "string" && o.evidence.trim() ? { evidence: o.evidence.trim() } : {}),
			});
		}
		patch.objectives = validated;
	}
	if (typeof rec.learnerNotes === "string") {
		patch.learnerNotes = rec.learnerNotes;
	}

	try {
		const unit = updateUnitManualProgress(id, unitId, patch);
		return Response.json({ unit });
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
