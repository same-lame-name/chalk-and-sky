import { CORE_BUILTIN_ARTIFACT_TOOL_NAMES, CORE_RESERVED_TOOL_NAMES } from "@/src/core";

/** The Markdown dispatch uses this same exclusive built-in language. */
export const BUILTIN_MERMAID_LANGUAGE = "mermaid";

/** Built-in artifact tool names registered by `components/artifacts/index.ts`.
 *  Derived directly from `CORE_TOOL_REGISTRY` (`hasArtifactRenderer === true`). */
export const BUILTIN_ARTIFACT_TOOL_NAMES = CORE_BUILTIN_ARTIFACT_TOOL_NAMES;

/** Exclusive built-in tool names that plugins may never override.
 *  Derived directly from `CORE_TOOL_REGISTRY` + lookup aliases.
 *  Kept dependency-free so root layout providers never pull heavy Markdown/artifact bundles. */
export function reservedToolRendererNames(): string[] {
	return [...CORE_RESERVED_TOOL_NAMES];
}
