import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTestOutputDigest } from "../src/test-digest.ts";

test("parses structured case lines with expected/got and explicit summary tally", () => {
  const stdout = [
    "case 1: n=4 a=[1,2,1,4] expected 5 got 3",
    "case 2: expected 9 got 0",
    "Test #3 (nums=[2,7], target=9): expected [0, 1], got []",
    "61 of 61 cases failed",
  ].join("\n");

  const digest = parseTestOutputDigest(stdout, "");
  assert.equal(digest.hasStructuredCases, true);
  assert.equal(digest.summary, "61 of 61 cases failed");
  assert.equal(digest.cases.length, 3);
  assert.deepEqual(digest.cases[0], {
    label: "Case 1",
    status: "failed",
    input: "n=4 a=[1,2,1,4]",
    expected: "5",
    got: "3",
  });
  assert.deepEqual(digest.cases[1], {
    label: "Case 2",
    status: "failed",
    expected: "9",
    got: "0",
  });
  assert.deepEqual(digest.cases[2], {
    label: "Test 3",
    status: "failed",
    input: "nums=[2,7], target=9",
    expected: "[0, 1]",
    got: "[]",
  });
});

test("parses PASS/FAIL lines and AssertionError variants and synthesizes a tally when absent", () => {
  const stdout = [
    "PASS: case 1",
    "FAIL: two_sum([2,7], 9) expected [0, 1] got []",
    "AssertionError: f(3) returned 5, expected 6",
    "AssertionError: 42 != 99",
  ].join("\n");

  const digest = parseTestOutputDigest(stdout, "");
  assert.equal(digest.hasStructuredCases, true);
  assert.equal(digest.summary, "3 of 4 cases failed");
  assert.equal(digest.cases.length, 4);
  assert.equal(digest.cases[0]?.status, "passed");
  assert.equal(digest.cases[1]?.expected, "[0, 1]");
  assert.equal(digest.cases[1]?.got, "[]");
  assert.equal(digest.cases[2]?.input, "f(3)");
  assert.equal(digest.cases[2]?.expected, "6");
  assert.equal(digest.cases[2]?.got, "5");
  assert.equal(digest.cases[3]?.expected, "99");
  assert.equal(digest.cases[3]?.got, "42");
});

test("falls back cleanly to non-structured mode for free-form stdout while keeping summary if present", () => {
  const plain = parseTestOutputDigest("hello world\nanswer = 42\n", "");
  assert.equal(plain.hasStructuredCases, false);
  assert.deepEqual(plain.cases, []);
  assert.equal(plain.summary, null);

  const tallyOnly = parseTestOutputDigest("3/3 passed\n", "");
  assert.equal(tallyOnly.hasStructuredCases, false);
  assert.equal(tallyOnly.summary, "3 of 3 cases passed");
});

test("extracts primary compiler and Python traceback error lines from multiline stderr", () => {
  const pyStderr = [
    "Traceback (most recent call last):",
    '  File "solution.py", line 4, in solve',
    "    return a / 0",
    "ZeroDivisionError: division by zero",
  ].join("\n");
  assert.equal(
    parseTestOutputDigest("", pyStderr).primaryErrorLine,
    "ZeroDivisionError: division by zero",
  );

  const cppStderr = [
    "solution.cpp: In function 'int main()':",
    "solution.cpp:12:5: error: 'total' was not declared in this scope",
    "   12 |     total += x;",
  ].join("\n");
  assert.equal(
    parseTestOutputDigest("", cppStderr).primaryErrorLine,
    "solution.cpp:12:5: error: 'total' was not declared in this scope",
  );

  assert.equal(parseTestOutputDigest("", "single line error").primaryErrorLine, null);
});
