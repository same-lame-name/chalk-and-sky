/**
 * THE WEAK-MODEL ARGUMENT HEAL — the pure core (owner, 2026-10-09 —
 * generalize the 2026-10-04 practice heal; see agent/tools/heal.ts for
 * the registry-wide wiring story). Lives in core because BOTH seams need
 * it (the tool-parts law: display parses mirror boundary coercion or a
 * healed-at-boundary call whose record keeps the RAW arguments renders
 * as an invisible pending quiz):
 *
 *   - the agent boundary: pi's prepareArguments seam, BEFORE TypeBox
 *     validation (withArgumentHeal / healToolRecord);
 *   - the display parse: tool-parts' parseQuizInput, before
 *     boundaryParse — the persisted record keeps raw arguments, so the
 *     same wobble heals on read.
 *
 * Born of the GLM incident (owner, 2026-10-04): 19 consecutive rejected
 * `problem` calls, every one carrying `"mode": "\"recall\""` — a
 * JSON-string-encoded enum — while TypeBox's error text `must be equal
 * to constant` never named the expected values, so the model re-emitted
 * the identical payload each time; the 2026-10-09 whitehead session ran
 * the same loop on quiz `type` for ten turns. A STRING value where the
 * schema expects a literal union / boolean / null / number / array is
 * JSON.parse-d and kept when the parsed value satisfies the expectation.
 * Well-formed args pass through UNTOUCHED (same reference); unhealable
 * values stay for validation to reject honestly.
 */

import { stripModelValueDebris } from "./value-debris.ts";

/** One property schema of a TypeBox object (the shapes this fork emits:
 * literal unions carry anyOf[{const}], scalars carry type, arrays carry items). */
export type PropSchema = {
	type?: string;
	const?: unknown;
	enum?: unknown[];
	anyOf?: PropSchema[];
	oneOf?: PropSchema[];
	allOf?: PropSchema[];
	items?: PropSchema;
	properties?: Record<string, PropSchema>;
	required?: readonly string[];
};

/** The literal values a property accepts ([] when it is not a literal
 *  union / enum / bare literal). */
function literalsOf(prop: PropSchema): unknown[] {
	if (prop.anyOf) return prop.anyOf.flatMap((m) => literalsOf(m));
	if (prop.oneOf) return prop.oneOf.flatMap((m) => literalsOf(m));
	if (Array.isArray(prop.enum)) return prop.enum;
	return "const" in prop ? [prop.const] : [];
}

/** Does the property accept null (Type.Null standalone or as a union
 *  member)? */
export function schemaAcceptsNull(prop: PropSchema): boolean {
	if (prop.type === "null") return true;
	return [...(prop.anyOf ?? []), ...(prop.oneOf ?? [])].some((m) => schemaAcceptsNull(m));
}

function acceptsType(prop: PropSchema, target: string): boolean {
	if (prop.type === target) return true;
	return [...(prop.anyOf ?? []), ...(prop.oneOf ?? [])].some((m) => acceptsType(m, target));
}

function arrayItemSchema(prop: PropSchema): PropSchema | undefined {
	if (prop.items) return prop.items;
	for (const member of [...(prop.anyOf ?? []), ...(prop.oneOf ?? [])]) {
		if (member.items) return member.items;
	}
	return undefined;
}

/** JSON.parse that never throws (undefined for malformed input). */
function tryParse(raw: string): unknown {
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return undefined;
	}
}

/** Unwrap up to 2 layers of JSON-string-encoding for doubly-escaped literals. */
function tryParseUnwrap(raw: string): unknown {
	const first = tryParse(raw);
	if (typeof first === "string" && first !== raw) {
		const second = tryParse(first);
		if (second !== undefined) return second;
	}
	return first;
}

/** Pick the best matching object branch in a discriminated union (e.g. `patchOpSchema`). */
function matchUnionObjectBranch(rawObj: Record<string, unknown>, schema: PropSchema): PropSchema | null {
	const branches = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].filter((m) => Boolean(m.properties));
	if (branches.length === 0) return null;
	if (branches.length === 1) return branches[0]!;
	// Prefer a branch whose const discriminator property matches rawObj.
	for (const branch of branches) {
		let matchedConst = false;
		let conflict = false;
		for (const [k, p] of Object.entries(branch.properties!)) {
			if ("const" in p && k in rawObj) {
				const v = rawObj[k];
				const norm = typeof v === "string" ? stripModelValueDebris(v) : v;
				if (v === p.const || norm === p.const) matchedConst = true;
				else conflict = true;
			}
		}
		if (matchedConst && !conflict) return branch;
	}
	return null;
}

function healValueForProp(raw: unknown, prop: PropSchema): unknown {
	if (Array.isArray(raw)) {
		const itemSchema = arrayItemSchema(prop);
		if (!itemSchema) return raw;
		let changed = false;
		const next = raw.map((el) => {
			const fixedEl = healValueForProp(el, itemSchema);
			if (fixedEl !== el) changed = true;
			return fixedEl;
		});
		return changed ? next : raw;
	}
	if (raw !== null && typeof raw === "object") {
		if (prop.properties) return healEncodedArguments(raw, prop);
		const branch = matchUnionObjectBranch(raw as Record<string, unknown>, prop);
		if (branch) return healEncodedArguments(raw, branch);
		return raw;
	}
	if (typeof raw !== "string") return raw;

	const parsed = tryParseUnwrap(raw);
	const literals = literalsOf(prop);
	if (literals.length > 0) {
		if (literals.includes(raw)) return raw;
		if (literals.includes(parsed)) return parsed;
		const cleaned = stripModelValueDebris(raw);
		if (cleaned !== raw && literals.includes(cleaned)) return cleaned;
		if (typeof parsed === "string") {
			const cleanedParsed = stripModelValueDebris(parsed);
			if (literals.includes(cleanedParsed)) return cleanedParsed;
		}
	}
	if (schemaAcceptsNull(prop) && parsed === null) return null;
	// Never coerce a string into boolean/number/array/object when the schema ALREADY accepts "string"
	// (e.g., quiz `correctAnswer: string | string[]` with an option literally titled `'["a", "b"]'`).
	if (acceptsType(prop, "string")) return raw;
	if (acceptsType(prop, "boolean") && typeof parsed === "boolean") return parsed;
	if ((acceptsType(prop, "number") || acceptsType(prop, "integer")) && typeof parsed === "number") {
		return parsed;
	}
	if (acceptsType(prop, "array")) {
		const itemSchema = arrayItemSchema(prop);
		if (Array.isArray(parsed)) {
			return itemSchema ? healValueForProp(parsed, prop) : parsed;
		}
		// Scalar-string -> singleton-array heal (C-8 strict empty-string guard):
		// heal `"obj_1"` -> `["obj_1"]` (and single citation wrappers like `"[sky:n_1]"`)
		// when schema expects string[] only, never coercing empty `""` to `[""]` or broken JSON.
		const trimmed = raw.trim();
		const isCitationWrapper = /^\[(?:sky|source|chat):[^\]]+\]$/i.test(trimmed);
		if (
			itemSchema?.type === "string" &&
			trimmed.length > 0 &&
			(isCitationWrapper || (!trimmed.startsWith("[") && !trimmed.startsWith("{")))
		) {
			return [raw];
		}
	}
	if (acceptsType(prop, "object") && parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
		return healValueForProp(parsed, prop);
	}
	return raw;
}

export function healEncodedArguments(
	args: unknown,
	schema: { properties?: Record<string, PropSchema>; anyOf?: PropSchema[]; oneOf?: PropSchema[] },
): unknown {
	if (typeof args !== "object" || args === null || Array.isArray(args)) return args;
	const properties =
		schema.properties ??
		matchUnionObjectBranch(args as Record<string, unknown>, schema)?.properties;
	if (!properties) return args;
	let healed: Record<string, unknown> | null = null;
	for (const [key, prop] of Object.entries(properties)) {
		if (!Object.prototype.hasOwnProperty.call(args, key)) continue;
		const raw = (args as Record<string, unknown>)[key];
		const fixed = healValueForProp(raw, prop);
		if (fixed !== raw) {
			healed ??= { ...(args as Record<string, unknown>) };
			healed[key] = fixed;
		}
	}
	return healed ?? args;
}

/**
 * Strip `null` on optional non-nullable object properties (mirroring
 * `@earendil-works/pi-schema`'s `{ coerce: true }` boundary behavior so display
 * parsers in `tool-parts.ts` never reject calls the agent boundary accepted).
 */
export function stripNullOptionalProperties(
	value: unknown,
	schema: PropSchema,
): void {
	if (typeof value !== "object" || value === null) return;
	if (Array.isArray(value)) {
		const itemSchema = arrayItemSchema(schema);
		if (itemSchema) {
			for (const el of value) stripNullOptionalProperties(el, itemSchema);
		}
		return;
	}
	const rec = value as Record<string, unknown>;
	const props = schema.properties ?? matchUnionObjectBranch(rec, schema)?.properties;
	if (!props) return;
	const required = new Set(schema.required ?? []);
	for (const [key, prop] of Object.entries(props)) {
		if (!Object.prototype.hasOwnProperty.call(rec, key)) continue;
		if (rec[key] === null && !required.has(key) && !schemaAcceptsNull(prop)) {
			delete rec[key];
			continue;
		}
		if (rec[key] !== null && typeof rec[key] === "object") {
			stripNullOptionalProperties(rec[key], prop);
		}
	}
}
