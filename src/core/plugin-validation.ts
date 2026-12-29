import { Compile } from "typebox/compile";
import type { TSchema } from "typebox";
import type { TLocalizedValidationError } from "typebox/error";
import type { PluginInferenceOptions } from "./plugins.ts";
import { copyImmutableData, ImmutableReadCache } from "./immutable-data.ts";

// The installed SDK uses this same TypeBox compiler, but it silently accepts
// malformed known keywords. This is basic native-schema hygiene, NOT a full
// meta-validator or a guarantee of compatibility with every provider/dialect.
const types = new Set([
	"object", "array", "boolean", "integer", "number", "null", "string",
	"bigint", "constructor", "function", "symbol", "undefined", "void",
]);
const maps = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);
const lists = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const nested = new Set([
	"additionalProperties", "additionalItems", "unevaluatedProperties", "unevaluatedItems",
	"contains", "propertyNames", "not", "if", "then", "else", "contentSchema",
]);
const numeric = new Set([
	"minimum", "maximum", "multipleOf", "minLength", "maxLength", "minItems", "maxItems",
	"minProperties", "maxProperties", "minContains", "maxContains",
]);
const references = new Set(["$ref", "$recursiveRef", "$dynamicRef"]);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

/** Preserve native schema objects/extensions; reject obvious malformed known
 * shapes, then compile exactly as the SDK does. Literal/annotation DATA (const,
 * enum members, default, examples, unknown extensions) is never schema-walked. */
export function validatePluginSchema(schema: unknown) {
	const seen = new WeakSet<object>();
	function fail(location: string): never { throw new Error(`Malformed native schema at ${location}`); }
	function visit(value: unknown, location: string): void {
		if (typeof value === "boolean") return; // Native JSON Schema boolean schemas.
		if (!object(value)) fail(location);
		if (seen.has(value)) return;
		seen.add(value);
		for (const [key, child] of Object.entries(value)) {
			const at = `${location}.${key}`;
			if (key === "type") {
				const valid = (name: unknown) => typeof name === "string" && types.has(name);
				if (!(valid(child) || (Array.isArray(child) && child.length > 0 && child.every(valid)))) fail(at);
			} else if (maps.has(key) || key === "dependencies" || key === "dependentRequired") {
				if (!object(child)) fail(at);
				for (const [name, entry] of Object.entries(child)) {
					if (key === "dependentRequired") { if (!strings(entry)) fail(`${at}.${name}`); }
					else if (key === "dependencies" && strings(entry)) continue;
					else visit(entry, `${at}.${name}`);
				}
			} else if (lists.has(key) || (key === "items" && Array.isArray(child)) ||
				(key === "parameters" && (value.type === "function" || value.type === "constructor"))) {
				if (!Array.isArray(child)) fail(at);
				child.forEach((entry, index) => visit(entry, `${at}[${index}]`));
			} else if (nested.has(key) || key === "items" ||
				(key === "returnType" && value.type === "function") || (key === "instanceType" && value.type === "constructor")) visit(child, at);
			else if (references.has(key) || key === "format") { if (typeof child !== "string") fail(at); }
			else if (key === "pattern") { if (typeof child !== "string" && !(child instanceof RegExp)) fail(at); }
			else if (key === "required") { if (typeof child !== "boolean" && !strings(child)) fail(at); }
			else if (key === "enum") { if (!Array.isArray(child)) fail(at); }
			else if (key === "uniqueItems") { if (typeof child !== "boolean") fail(at); }
			else if (numeric.has(key)) { if (typeof child !== "number" && typeof child !== "bigint") fail(at); }
			else if (key === "exclusiveMinimum" || key === "exclusiveMaximum") {
				if (!["boolean", "number", "bigint"].includes(typeof child)) fail(at); // Older/newer drafts.
			}
		}
	}
	visit(schema, "$");
	return Compile(schema as TSchema);
}

// Keep compiled validators private: callers of validatePluginSchema still get
// their own mutable TypeBox Validator. Only immutable internal contracts reuse
// compiled check/error closures; every new value is checked, never memoized as a submission.
interface PreparedValidator {
	check(value: unknown): boolean;
	errors(value: unknown): TLocalizedValidationError[];
}
const preparedValidators = new ImmutableReadCache<PreparedValidator>();
const booleanSchemas = copyImmutableData({ true: { schema: true }, false: { schema: false } });
function preparedValidator(schema: unknown): PreparedValidator {
	const key = typeof schema === "boolean" ? booleanSchemas[String(schema) as "true" | "false"] : schema;
	return preparedValidators.read(key, undefined, () => {
		const validator = validatePluginSchema(schema);
		return {
			check: value => validator.Check(value),
			errors: value => validator.Errors(value),
		};
	});
}
export function preparePluginSchema(schema: unknown): void { preparedValidator(schema); }
export function checkPluginSchema(schema: unknown, value: unknown): boolean { return preparedValidator(schema).check(value); }

function formatInstancePath(instancePath: string): string {
	if (!instancePath) return "input";
	const segments = instancePath
		.replace(/^\//, "")
		.split("/")
		.filter(Boolean)
		.map(segment => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
	return segments.length > 0 ? segments.join(".") : "input";
}

function formatValidationError(error: TLocalizedValidationError): string {
	const path = formatInstancePath(error.instancePath);
	if (error.keyword === "additionalProperties" && "additionalProperties" in error.params) {
		const extra = error.params.additionalProperties;
		if (Array.isArray(extra) && extra.length > 0) {
			return `${path}: unexpected property ${extra.map(prop => JSON.stringify(prop)).join(", ")}`;
		}
	}
	if (error.keyword === "required" && "requiredProperties" in error.params) {
		const missing = error.params.requiredProperties;
		if (Array.isArray(missing) && missing.length > 0) {
			return `${path}: missing required property ${missing.map(prop => JSON.stringify(prop)).join(", ")}`;
		}
	}
	const message = typeof error.message === "string" && error.message.trim() ? error.message.trim() : `failed ${error.keyword}`;
	return `${path}: ${message}`;
}

/** Return concise field-path TypeBox validation diagnostics using the cached validator. */
export function collectPluginSchemaErrors(schema: unknown, value: unknown, maxErrors = 6): string[] {
	const validator = preparedValidator(schema);
	if (validator.check(value)) return [];
	const limit = Math.max(1, maxErrors);
	const out: string[] = [];
	const seen = new Set<string>();
	for (const error of validator.errors(value)) {
		const formatted = formatValidationError(error);
		if (seen.has(formatted)) continue;
		seen.add(formatted);
		out.push(formatted);
		if (out.length >= limit) break;
	}
	return out.length > 0 ? out : ["input: does not satisfy schema"];
}

// Copied without semantic changes from the existing inference adapter. This
// validates generation options only; transport/auth fields remain host-owned.
const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const optionKeys = new Set(["temperature", "maxTokens", "cacheRetention", "reasoning", "thinkingBudgets", "toolChoice", "timeoutMs", "maxRetries", "maxRetryDelayMs", "metadata"]);
export function validatePluginInferenceOptions(value: PluginInferenceOptions | undefined): PluginInferenceOptions {
	if (value === undefined) return {};
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid inference options");
	for (const key of Reflect.ownKeys(value)) if (typeof key !== "string" || !optionKeys.has(key)) throw new Error(`Unsupported plugin inference option: ${String(key)}`);
	const options = structuredClone(value);
	for (const key of ["temperature", "maxTokens", "timeoutMs", "maxRetries", "maxRetryDelayMs"] as const) {
		const n = options[key];
		if (n === undefined) continue;
		if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || (key !== "temperature" && !Number.isSafeInteger(n)) || ((key === "maxTokens" || key === "timeoutMs") && n === 0)) throw new Error(`Invalid inference option: ${key}`);
	}
	if (options.reasoning !== undefined && !levels.filter((l) => l !== "off").includes(options.reasoning)) throw new Error("Invalid inference option: reasoning");
	if (options.cacheRetention !== undefined && !["none", "short", "long"].includes(options.cacheRetention)) throw new Error("Invalid inference option: cacheRetention");
	if (options.toolChoice !== undefined && !["auto", "none"].includes(options.toolChoice)) throw new Error("Invalid inference option: toolChoice");
	if (options.thinkingBudgets !== undefined) {
		if (!options.thinkingBudgets || typeof options.thinkingBudgets !== "object" || Array.isArray(options.thinkingBudgets)) throw new Error("Invalid thinkingBudgets");
		for (const [key, n] of Object.entries(options.thinkingBudgets)) if (!["minimal", "low", "medium", "high"].includes(key) || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid thinking budget: ${key}`);
	}
	if (options.metadata !== undefined) {
		if (!options.metadata || typeof options.metadata !== "object" || Array.isArray(options.metadata)) throw new Error("Invalid inference metadata");
		// Metadata is request content, not a place to tunnel host callbacks.
		JSON.stringify(options.metadata, (_key, item) => {
			if (typeof item === "function" || typeof item === "symbol" || typeof item === "bigint" || (typeof item === "number" && !Number.isFinite(item))) throw new Error("Metadata must be JSON compatible");
			return item;
		});
	}
	return options;
}
