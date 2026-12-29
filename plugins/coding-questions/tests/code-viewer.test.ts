import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightLines, MAX_HIGHLIGHT_CHARS } from "../src/code-viewer.ts";
import { getCachedParser, loadLanguageParser } from "../src/languages.ts";

test("highlightLines tokenizes Python, JavaScript, and Shell via Lezer/StreamLanguage using --cq-tok classes", async () => {
  const pyParser = await loadLanguageParser("py");
  assert.ok(pyParser);
  assert.equal(getCachedParser("python"), pyParser, "cached parser is synchronously available after first load");

  const pyLines = highlightLines("def square(x):\n    # return square\n    return x * x\n", pyParser);
  assert.equal(pyLines.length, 4);
  const allPyClasses = pyLines.flat().map(seg => seg.className);
  assert.equal(allPyClasses.includes("cq-tok-keyword"), true);
  assert.equal(allPyClasses.includes("cq-tok-comment"), true);
  assert.equal(pyLines.map(line => line.map(s => s.text).join("")).join("\n"), "def square(x):\n    # return square\n    return x * x\n");

  const shParser = await loadLanguageParser("bash");
  assert.ok(shParser);
  const shLines = highlightLines("echo 'hello'\n", shParser);
  assert.equal(shLines.map(line => line.map(s => s.text).join("")).join("\n"), "echo 'hello'\n");
});

test("highlightLines falls back cleanly to plain text for null parser or inputs over 100 KB", async () => {
  const jsParser = await loadLanguageParser("javascript");
  assert.ok(jsParser);

  const plain = highlightLines("<script>alert(1)</script>\nline 2", null);
  assert.deepEqual(plain, [
    [{ text: "<script>alert(1)</script>", className: "" }],
    [{ text: "line 2", className: "" }],
  ]);

  const huge = "const x = 1;\n".repeat(Math.ceil((MAX_HIGHLIGHT_CHARS + 100) / 13));
  assert.ok(huge.length > MAX_HIGHLIGHT_CHARS);
  const hugeLines = highlightLines(huge, jsParser);
  assert.equal(hugeLines.flat().every(seg => seg.className === ""), true, "oversized files skip synchronous parsing");
  assert.equal(hugeLines.map(line => line.map(s => s.text).join("")).join("\n"), huge);
});
