export interface TestDigestCase {
  readonly label: string;
  readonly status: "passed" | "failed";
  readonly input?: string;
  readonly expected?: string;
  readonly got?: string;
  readonly detail?: string;
}

export interface TestOutputDigest {
  readonly cases: readonly TestDigestCase[];
  readonly summary: string | null;
  readonly hasStructuredCases: boolean;
  readonly primaryErrorLine: string | null;
}

const MAX_SCAN_LINES = 2_000;
const MAX_PARSED_CASES = 500;

// ── Summary tally patterns ─────────────────────────────────────────────────
const SUMMARY_OF_RE =
  /^(\d+)\s+(?:of|\/)\s+(\d+)\s+(?:test\s*)?(cases?|tests?|checks?)\s+(passed|failed)\.?$/i;
const SUMMARY_SLASH_RE = /^(\d+)\s*\/\s*(\d+)\s+(passed|failed)\.?$/i;
const SUMMARY_ALL_RE = /^all\s+(\d+)\s+(?:test\s*)?(cases?|tests?|checks?)\s+(passed|failed)\.?$/i;
const SUMMARY_SPLIT_RE = /^(\d+)\s+passed\s*[,·]\s*(\d+)\s+failed\.?$/i;

// ── Case line patterns ─────────────────────────────────────────────────────
// e.g. "case 1: n=4 a=[1,2,1,4] expected 5 got 3"
// e.g. "case 1: expected 9 got 0"
// e.g. "Test #3 (nums=[1,2]): expected [0, 1], got []"
const CASE_EXPECTED_GOT_RE =
  /^(?:(PASS|OK|FAIL|FAILED)\s*[:\-]\s*)?(?:(case|test)\s*#?\s*([A-Za-z0-9_.-]+))?\s*(?:\(([^)]+)\))?\s*[:\-]?\s*(.*?)\bexpected\s+(.+?)(?:,?\s+(?:got|but got|actual|received|returned)\s+(.+))$/i;

// e.g. "AssertionError: two_sum([2,7], 9) returned [1,0], expected [0,1]"
const ASSERTION_RETURNED_EXPECTED_RE =
  /^(?:AssertionError\s*:\s*)?(.*?)\b(?:returned|got|actual)\s+(.+?)(?:,\s*|\s+)expected\s+(.+)$/i;

// e.g. "AssertionError: 5 != 6" or "AssertionError: [0, 1] != [1, 0]"
const ASSERTION_NEQ_RE = /^AssertionError\s*:\s*(.+?)\s*!=\s*(.+)$/i;

// e.g. "PASS: case 1" / "FAIL: edge case empty list" / "FAIL test_basic: wrong output"
const PASS_FAIL_LINE_RE = /^(PASS|PASSED|OK|FAIL|FAILED)\b\s*[:\-]?\s+(.+)$/i;

// ── Compiler / runtime primary error line patterns ─────────────────────────
const COMPILER_ERROR_RE = /(?:\b(?:fatal\s+)?error\s*[:\[]|:\d+:\d*:\s*error:|error\[E\d+\]:)/i;
const RUNTIME_ERROR_RE =
  /^(?:[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Panic)|panicked at\b|Segmentation fault|Timeout|Traceback\b)/;

function cleanFragment(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^[:\-,;\s]+|[:\-,;\s]+$/g, "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeSummary(line: string): string | null {
  const mOf = SUMMARY_OF_RE.exec(line);
  if (mOf) {
    const noun = Number(mOf[2]) === 1 ? mOf[3]!.replace(/s$/i, "") : mOf[3]!;
    return `${mOf[1]} of ${mOf[2]} ${noun.toLowerCase()} ${mOf[4]!.toLowerCase()}`;
  }
  const mSlash = SUMMARY_SLASH_RE.exec(line);
  if (mSlash) {
    return `${mSlash[1]} of ${mSlash[2]} cases ${mSlash[3]!.toLowerCase()}`;
  }
  const mAll = SUMMARY_ALL_RE.exec(line);
  if (mAll) {
    return `${mAll[1]} of ${mAll[1]} ${mAll[2]!.toLowerCase()} ${mAll[3]!.toLowerCase()}`;
  }
  const mSplit = SUMMARY_SPLIT_RE.exec(line);
  if (mSplit) {
    const passed = Number(mSplit[1]);
    const failed = Number(mSplit[2]);
    const total = passed + failed;
    if (failed > 0) return `${failed} of ${total} cases failed`;
    return `${passed} of ${total} cases passed`;
  }
  return null;
}

function parseCaseLine(line: string, ordinal: number): TestDigestCase | null {
  const mExpGot = CASE_EXPECTED_GOT_RE.exec(line);
  if (mExpGot) {
    const [, prefixStatus, kindWord, idToken, parenInput, midInput, expectedRaw, gotRaw] = mExpGot;
    const expected = cleanFragment(expectedRaw);
    const got = cleanFragment(gotRaw);
    if (expected && got) {
      const status: "passed" | "failed" =
        prefixStatus && /^(PASS|OK)$/i.test(prefixStatus) ? "passed" : "failed";
      const label = idToken
        ? `${kindWord ? kindWord[0]!.toUpperCase() + kindWord.slice(1).toLowerCase() : "Case"} ${idToken}`
        : `Case ${ordinal}`;
      const input = cleanFragment(parenInput) ?? cleanFragment(midInput);
      return {
        label,
        status,
        ...(input ? { input } : {}),
        expected,
        got,
      };
    }
  }

  const mRetExp = ASSERTION_RETURNED_EXPECTED_RE.exec(line);
  if (mRetExp && (/^AssertionError/i.test(line) || /\breturned\b/i.test(line))) {
    const [, subjectRaw, gotRaw, expectedRaw] = mRetExp;
    const expected = cleanFragment(expectedRaw);
    const got = cleanFragment(gotRaw);
    if (expected && got) {
      const input = cleanFragment(subjectRaw);
      return {
        label: `Case ${ordinal}`,
        status: "failed",
        ...(input ? { input } : {}),
        expected,
        got,
      };
    }
  }

  const mNeq = ASSERTION_NEQ_RE.exec(line);
  if (mNeq) {
    const got = cleanFragment(mNeq[1]);
    const expected = cleanFragment(mNeq[2]);
    if (got && expected) {
      return {
        label: `Case ${ordinal}`,
        status: "failed",
        expected,
        got,
      };
    }
  }

  const mPassFail = PASS_FAIL_LINE_RE.exec(line);
  if (mPassFail) {
    const [, badge, restRaw] = mPassFail;
    const rest = restRaw!.trim();
    if (!rest) return null;
    const status: "passed" | "failed" = /^(PASS|PASSED|OK)$/i.test(badge!) ? "passed" : "failed";
    const splitIdx = rest.indexOf(":");
    if (splitIdx > 0 && splitIdx < 40) {
      const label = rest.slice(0, splitIdx).trim();
      const detail = rest.slice(splitIdx + 1).trim();
      return {
        label: label || `Case ${ordinal}`,
        status,
        ...(detail ? { detail } : {}),
      };
    }
    return {
      label: `Case ${ordinal}`,
      status,
      detail: rest,
    };
  }

  return null;
}

function detectPrimaryErrorLine(stderr: string): string | null {
  const lines = stderr
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  // Python tracebacks put the concrete exception on the final non-empty line.
  if (lines[0]!.startsWith("Traceback (most recent call last)")) {
    const tail = lines[lines.length - 1]!;
    if (tail && !tail.startsWith("File ")) return tail;
  }

  // Prefer the first concrete compiler or runtime error line.
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    const line = lines[i]!;
    if (COMPILER_ERROR_RE.test(line)) return line;
  }
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    const line = lines[i]!;
    if (RUNTIME_ERROR_RE.test(line) && !line.startsWith("Traceback")) return line;
  }

  return lines.length > 1 ? lines[0]! : null;
}

/**
 * Pure, zero-schema-change parser that turns structured test runner output into
 * a calm scannable digest (case list, Expected vs Got, summary tally, primary
 * stderr error) while never mutating or hiding raw output.
 */
export function parseTestOutputDigest(stdout: string, stderr: string): TestOutputDigest {
  const cases: TestDigestCase[] = [];
  let summary: string | null = null;

  if (stdout) {
    const rawLines = stdout.split(/\r?\n/);
    const limit = Math.min(rawLines.length, MAX_SCAN_LINES);
    for (let i = 0; i < limit; i++) {
      const line = rawLines[i]!.trim();
      if (!line) continue;
      const foundSummary = normalizeSummary(line);
      if (foundSummary) {
        summary = foundSummary;
        continue;
      }
      if (cases.length < MAX_PARSED_CASES) {
        const parsed = parseCaseLine(line, cases.length + 1);
        if (parsed) cases.push(parsed);
      }
    }
  }

  if (!summary && cases.length > 0) {
    const failedCount = cases.filter(c => c.status === "failed").length;
    const passedCount = cases.length - failedCount;
    if (failedCount > 0 && passedCount > 0) {
      summary = `${failedCount} of ${cases.length} cases failed`;
    } else if (failedCount > 0) {
      summary = failedCount === 1 ? "1 case failed" : `${failedCount} cases failed`;
    } else {
      summary = passedCount === 1 ? "1 case passed" : `${passedCount} cases passed`;
    }
  }

  const primaryErrorLine = stderr ? detectPrimaryErrorLine(stderr) : null;

  return {
    cases,
    summary,
    hasStructuredCases: cases.length > 0,
    primaryErrorLine,
  };
}
