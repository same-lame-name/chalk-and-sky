import { LanguageSupport, StreamLanguage } from "@codemirror/language";
import type { Parser } from "@lezer/common";

export interface CuratedLanguage {
  readonly name: string;
  readonly aliases: readonly string[];
  load(): Promise<LanguageSupport>;
}

interface LanguageSpec {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly loader: () => Promise<LanguageSupport>;
}

/**
 * Curated 20-language registry with explicit static `() => import(...)` loaders
 * (`bundle-analyzable-paths` compliant). Replaces the 124-file / 1.62 MB
 * `@codemirror/language-data` catalog while covering all core learning languages.
 */
const LANGUAGE_SPECS: readonly LanguageSpec[] = [
  {
    name: "Python",
    aliases: ["python", "py", "py3", "python3"],
    loader: async () => (await import("@codemirror/lang-python")).python(),
  },
  {
    name: "JavaScript",
    aliases: ["javascript", "js", "mjs", "cjs", "ecmascript", "node"],
    loader: async () => (await import("@codemirror/lang-javascript")).javascript(),
  },
  {
    name: "TypeScript",
    aliases: ["typescript", "ts", "mts", "cts"],
    loader: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  },
  {
    name: "JSX",
    aliases: ["jsx"],
    loader: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  },
  {
    name: "TSX",
    aliases: ["tsx"],
    loader: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true }),
  },
  {
    name: "C",
    aliases: ["c"],
    loader: async () => (await import("@codemirror/lang-cpp")).cpp(),
  },
  {
    name: "C++",
    aliases: ["c++", "cpp", "cc", "cxx", "hpp", "h++"],
    loader: async () => (await import("@codemirror/lang-cpp")).cpp(),
  },
  {
    name: "Java",
    aliases: ["java"],
    loader: async () => (await import("@codemirror/lang-java")).java(),
  },
  {
    name: "Rust",
    aliases: ["rust", "rs"],
    loader: async () => (await import("@codemirror/lang-rust")).rust(),
  },
  {
    name: "Go",
    aliases: ["go", "golang"],
    loader: async () => (await import("@codemirror/lang-go")).go(),
  },
  {
    name: "SQL",
    aliases: ["sql", "sqlite", "postgres", "postgresql", "psql", "mysql", "mariadb", "plsql"],
    loader: async () => (await import("@codemirror/lang-sql")).sql(),
  },
  {
    name: "HTML",
    aliases: ["html", "htm", "xhtml"],
    loader: async () => (await import("@codemirror/lang-html")).html(),
  },
  {
    name: "CSS",
    aliases: ["css"],
    loader: async () => (await import("@codemirror/lang-css")).css(),
  },
  {
    name: "JSON",
    aliases: ["json", "jsonc"],
    loader: async () => (await import("@codemirror/lang-json")).json(),
  },
  {
    name: "Markdown",
    aliases: ["markdown", "md"],
    loader: async () => (await import("@codemirror/lang-markdown")).markdown(),
  },
  {
    name: "YAML",
    aliases: ["yaml", "yml"],
    loader: async () => (await import("@codemirror/lang-yaml")).yaml(),
  },
  {
    name: "XML",
    aliases: ["xml", "svg"],
    loader: async () => (await import("@codemirror/lang-xml")).xml(),
  },
  {
    name: "PHP",
    aliases: ["php"],
    loader: async () => (await import("@codemirror/lang-php")).php(),
  },
  {
    name: "Shell",
    aliases: ["shell", "sh", "bash", "zsh", "ksh", "shellscript"],
    loader: async () => {
      const { shell } = await import("@codemirror/legacy-modes/mode/shell");
      return new LanguageSupport(StreamLanguage.define(shell));
    },
  },
  {
    name: "Ruby",
    aliases: ["ruby", "rb"],
    loader: async () => {
      const { ruby } = await import("@codemirror/legacy-modes/mode/ruby");
      return new LanguageSupport(StreamLanguage.define(ruby));
    },
  },
];

const supportCache = new Map<string, LanguageSupport>();
const parserCache = new Map<string, Parser>();
const inFlightLoads = new Map<string, Promise<LanguageSupport>>();

function buildEntry(spec: LanguageSpec): CuratedLanguage {
  return Object.freeze({
    name: spec.name,
    aliases: Object.freeze([...spec.aliases]),
    load(): Promise<LanguageSupport> {
      const cached = supportCache.get(spec.name);
      if (cached) return Promise.resolve(cached);
      const pending = inFlightLoads.get(spec.name);
      if (pending) return pending;
      const promise = spec.loader().then(support => {
        supportCache.set(spec.name, support);
        parserCache.set(spec.name, support.language.parser);
        return support;
      }).finally(() => {
        if (inFlightLoads.get(spec.name) === promise) inFlightLoads.delete(spec.name);
      });
      inFlightLoads.set(spec.name, promise);
      return promise;
    },
  });
}

export const CURATED_LANGUAGES: readonly CuratedLanguage[] = Object.freeze(LANGUAGE_SPECS.map(buildEntry));

/** O(1) case-insensitive alias lookup map (`name` and all declared aliases). */
const languageByAlias = new Map<string, CuratedLanguage>();
for (const entry of CURATED_LANGUAGES) {
  languageByAlias.set(entry.name.toLowerCase(), entry);
  for (const alias of entry.aliases) {
    languageByAlias.set(alias.toLowerCase(), entry);
  }
}

export function findLanguage(name: string): CuratedLanguage | null {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return null;
  return languageByAlias.get(normalized) ?? null;
}

/** Return an already-loaded Lezer parser synchronously (frame-0 zero-swap path). */
export function getCachedParser(name: string): Parser | null {
  const entry = findLanguage(name);
  return entry ? (parserCache.get(entry.name) ?? null) : null;
}

/** Lazily load and cache the Lezer parser for `name`, or resolve `null` for plain text / failure. */
export async function loadLanguageParser(name: string): Promise<Parser | null> {
  const entry = findLanguage(name);
  if (!entry) return null;
  const cached = parserCache.get(entry.name);
  if (cached) return cached;
  try {
    const support = await entry.load();
    return support.language.parser;
  } catch {
    return null;
  }
}
