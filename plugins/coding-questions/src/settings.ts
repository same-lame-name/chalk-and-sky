export const MAX_EXTRA_PATH_LENGTH = 4096;

export const CODING_WORKSPACE_POSTURES = ["workbench", "compact"] as const;
export type CodingWorkspacePosture = (typeof CODING_WORKSPACE_POSTURES)[number];

export const CODING_LANGUAGE_MODES = ["ask", "auto"] as const;
export type CodingLanguageMode = (typeof CODING_LANGUAGE_MODES)[number];

export const CODING_KNOWN_LANGUAGES = [
  "cpp",
  "c",
  "python",
  "javascript",
  "typescript",
  "java",
  "rust",
  "go",
] as const;
export type CodingKnownLanguage = (typeof CODING_KNOWN_LANGUAGES)[number];

export type CodingLanguagePreference = CodingLanguageMode | CodingKnownLanguage;

const ALLOWED_PREFERRED_LANGUAGES = new Set<string>([
  ...CODING_LANGUAGE_MODES,
  ...CODING_KNOWN_LANGUAGES,
]);

const ALLOWED_SETTINGS_KEYS = new Set([
  "revision",
  "extraPath",
  "defaultWorkspace",
  "preferredLanguage",
]);

const LANGUAGE_LABELS: Readonly<Record<CodingKnownLanguage, string>> = Object.freeze({
  cpp: "C++",
  c: "C",
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  java: "Java",
  rust: "Rust",
  go: "Go",
});

const NODE_SEMVER_RE = /^v?(\d+)\.(\d+)/;

export interface DetectedRuntime {
  readonly id: string;
  readonly name: string;
  readonly program: string;
  readonly argsHint?: readonly string[];
  readonly version: string;
}

export interface RuntimeProbeReport {
  readonly platform: NodeJS.Platform;
  readonly probedAt: string;
  readonly runtimes: readonly DetectedRuntime[];
  readonly timedOutCount?: number;
}

export interface DetectedLanguageOption {
  readonly id: CodingKnownLanguage;
  readonly label: string;
  readonly runtimeInvocation: string;
}

export interface CodingSettings {
  readonly revision: number;
  readonly extraPath: string;
  readonly defaultWorkspace: CodingWorkspacePosture;
  readonly preferredLanguage: CodingLanguagePreference;
}

export const DEFAULT_SETTINGS: Readonly<CodingSettings> = Object.freeze({
  revision: 0,
  extraPath: "",
  defaultWorkspace: "workbench",
  preferredLanguage: "ask",
});

export function extraPathError(value: unknown): string | undefined {
  if (typeof value !== "string") return "Enter directory paths as text.";
  if (value.includes("\0")) return "Paths cannot contain null characters.";
  if (value.length > MAX_EXTRA_PATH_LENGTH) return `PATH list must be at most ${MAX_EXTRA_PATH_LENGTH} characters.`;
  return undefined;
}

export function parseExtraPath(value: unknown): string {
  const error = extraPathError(value);
  if (error) throw new Error(error);
  return (value as string).trim();
}

export function parseExtraPathChange(value: unknown): string {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !("extraPath" in value)
  ) {
    throw new Error("Expected an extraPath setting.");
  }
  return parseExtraPath((value as { extraPath: unknown }).extraPath);
}

export function parseDefaultWorkspace(value: unknown): CodingWorkspacePosture {
  if (value === "workbench" || value === "compact") return value;
  throw new Error("Default workspace must be 'workbench' or 'compact'.");
}

export function parseDefaultWorkspaceChange(value: unknown): CodingWorkspacePosture {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !("defaultWorkspace" in value)
  ) {
    throw new Error("Expected a defaultWorkspace setting.");
  }
  return parseDefaultWorkspace((value as { defaultWorkspace: unknown }).defaultWorkspace);
}

export function parsePreferredLanguage(value: unknown): CodingLanguagePreference {
  if (typeof value === "string" && ALLOWED_PREFERRED_LANGUAGES.has(value)) {
    return value as CodingLanguagePreference;
  }
  throw new Error(
    `Preferred language must be one of: ${[...CODING_LANGUAGE_MODES, ...CODING_KNOWN_LANGUAGES].join(", ")}.`,
  );
}

export function parsePreferredLanguageChange(value: unknown): CodingLanguagePreference {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !("preferredLanguage" in value)
  ) {
    throw new Error("Expected a preferredLanguage setting.");
  }
  return parsePreferredLanguage((value as { preferredLanguage: unknown }).preferredLanguage);
}

export function parseSettings(value: unknown): CodingSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Coding questions settings.");
  }
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some(key => !ALLOWED_SETTINGS_KEYS.has(key)) ||
    typeof input.revision !== "number" ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0
  ) {
    throw new Error("Invalid Coding questions settings revision.");
  }
  return Object.freeze({
    revision: input.revision,
    extraPath: Object.hasOwn(input, "extraPath") ? parseExtraPath(input.extraPath) : "",
    defaultWorkspace: Object.hasOwn(input, "defaultWorkspace")
      ? parseDefaultWorkspace(input.defaultWorkspace)
      : DEFAULT_SETTINGS.defaultWorkspace,
    preferredLanguage: Object.hasOwn(input, "preferredLanguage")
      ? parsePreferredLanguage(input.preferredLanguage)
      : DEFAULT_SETTINGS.preferredLanguage,
  });
}

/** Human-readable display label for a coding language id. */
export function languageDisplayLabel(id: string): string {
  return Object.hasOwn(LANGUAGE_LABELS, id) ? LANGUAGE_LABELS[id as CodingKnownLanguage] : id;
}

/** True when Node.js supports built-in TypeScript type stripping (Node >= 22.6.0). */
export function supportsNodeTypeStripping(version: string): boolean {
  const match = NODE_SEMVER_RE.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 22 || (major === 22 && minor >= 6);
}

export function formatRuntimeInvocation(runtime: DetectedRuntime): string {
  return runtime.argsHint && runtime.argsHint.length > 0
    ? `${runtime.program} ${runtime.argsHint.join(" ")}`
    : runtime.program;
}

/** Single-pass derivation of verified runnable languages from a live PATH probe report. */
export function availableLanguagesFromReport(report: RuntimeProbeReport): readonly DetectedLanguageOption[] {
  const seen = new Set<CodingKnownLanguage>();
  const options: DetectedLanguageOption[] = [];
  const add = (id: CodingKnownLanguage, runtimeInvocation: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    options.push(Object.freeze({ id, label: LANGUAGE_LABELS[id], runtimeInvocation }));
  };

  for (const runtime of report.runtimes) {
    const invocation = formatRuntimeInvocation(runtime);
    switch (runtime.id) {
      case "g++":
      case "clang++":
        add("cpp", invocation);
        break;
      case "gcc":
      case "clang":
        add("c", invocation);
        break;
      case "python":
        add("python", invocation);
        break;
      case "node":
        add("javascript", invocation);
        if (supportsNodeTypeStripping(runtime.version)) {
          add("typescript", invocation);
        }
        break;
      case "javac":
        add("java", invocation);
        break;
      case "rustc":
        add("rust", invocation);
        break;
      case "go":
        add("go", invocation);
        break;
    }
  }
  return Object.freeze(options);
}

/** Split user-configured extra PATH directories using the platform delimiter and line breaks. */
export function splitExtraPathEntries(extraPath: string, delimiter: ";" | ":"): string[] {
  const entries: string[] = [];
  for (const line of extraPath.split(/[\r\n]+/)) {
    for (const segment of line.split(delimiter)) {
      const trimmed = segment.trim();
      if (trimmed) entries.push(trimmed);
    }
  }
  return entries;
}
