/**
 * Automated Rules-of-Hooks AST Guardrail.
 *
 * Scans every `.ts` and `.tsx` source file under `app/`, `components/`, and
 * `plugins/` using the TypeScript compiler AST and fails if any React hook
 * (`use[A-Z0-9]*` or `React.use[A-Z0-9]*`) is called:
 *   1. Inside a conditional branch, loop, ternary, logical short-circuit RHS
 *      (`&&`, `||`, `??`), switch case, or catch clause; or
 *   2. After an early `return` statement (the exact bug class behind React
 *      minified error #310 "Rendered more hooks than during the previous render").
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const ROOT = path.resolve(process.cwd());
const SCAN_DIRS = ["app", "components", "plugins"] as const;
const HOOK_NAME_RE = /^use[A-Z0-9][A-Za-z0-9]*$/;

interface HookViolation {
	file: string;
	line: number;
	hook: string;
	reason: string;
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (
			entry.name === "node_modules" ||
			entry.name === "dist" ||
			entry.name === ".next" ||
			entry.name === "tests"
		) {
			continue;
		}
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkSourceFiles(full, out);
		} else if (
			(entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
			!entry.name.endsWith(".d.ts")
		) {
			out.push(full);
		}
	}
	return out;
}

function getHookCalleeName(node: ts.CallExpression): string | null {
	const expr = node.expression;
	if (ts.isIdentifier(expr) && HOOK_NAME_RE.test(expr.text)) {
		return expr.text;
	}
	if (
		ts.isPropertyAccessExpression(expr) &&
		ts.isIdentifier(expr.expression) &&
		expr.expression.text === "React" &&
		HOOK_NAME_RE.test(expr.name.text)
	) {
		return `React.${expr.name.text}`;
	}
	return null;
}

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
	return (
		ts.isFunctionDeclaration(node) ||
		ts.isFunctionExpression(node) ||
		ts.isArrowFunction(node) ||
		ts.isMethodDeclaration(node)
	);
}

/** True if this statement contains a `return` statement in the same function scope. */
function containsReturnInCurrentFn(node: ts.Node): boolean {
	if (isFunctionLike(node)) return false;
	let found = false;
	const visit = (cur: ts.Node) => {
		if (found) return;
		if (isFunctionLike(cur)) return;
		if (ts.isReturnStatement(cur)) {
			found = true;
			return;
		}
		ts.forEachChild(cur, visit);
	};
	visit(node);
	return found;
}

function auditFunctionBody(
	sf: ts.SourceFile,
	relPath: string,
	body: ts.ConciseBody,
	violations: HookViolation[],
): void {
	let sawEarlyReturnLine: number | null = null;

	const record = (call: ts.CallExpression, hook: string, reason: string) => {
		const { line } = sf.getLineAndCharacterOfPosition(call.getStart(sf));
		violations.push({
			file: relPath,
			line: line + 1,
			hook,
			reason,
		});
	};

	const scanExpr = (node: ts.Node, conditionalReason: string | null) => {
		if (isFunctionLike(node)) return;

		if (ts.isCallExpression(node)) {
			const hook = getHookCalleeName(node);
			if (hook) {
				if (conditionalReason) {
					record(node, hook, `called conditionally (${conditionalReason})`);
				} else if (sawEarlyReturnLine !== null) {
					record(node, hook, `called after early return on line ${sawEarlyReturnLine}`);
				}
			}
		}

		if (ts.isIfStatement(node)) {
			scanExpr(node.expression, conditionalReason);
			scanExpr(node.thenStatement, conditionalReason ?? "inside if branch");
			if (node.elseStatement) {
				scanExpr(node.elseStatement, conditionalReason ?? "inside else branch");
			}
			return;
		}

		if (ts.isConditionalExpression(node)) {
			scanExpr(node.condition, conditionalReason);
			scanExpr(node.whenTrue, conditionalReason ?? "inside ternary true branch");
			scanExpr(node.whenFalse, conditionalReason ?? "inside ternary false branch");
			return;
		}

		if (
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
				node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
		) {
			scanExpr(node.left, conditionalReason);
			scanExpr(node.right, conditionalReason ?? `right-hand side of ${node.operatorToken.getText(sf)}`);
			return;
		}

		if (
			ts.isForStatement(node) ||
			ts.isForInStatement(node) ||
			ts.isForOfStatement(node) ||
			ts.isWhileStatement(node) ||
			ts.isDoStatement(node)
		) {
			ts.forEachChild(node, (child) => scanExpr(child, conditionalReason ?? "inside loop"));
			return;
		}

		if (ts.isSwitchStatement(node)) {
			scanExpr(node.expression, conditionalReason);
			scanExpr(node.caseBlock, conditionalReason ?? "inside switch");
			return;
		}

		if (ts.isCatchClause(node)) {
			scanExpr(node.block, conditionalReason ?? "inside catch block");
			return;
		}

		ts.forEachChild(node, (child) => scanExpr(child, conditionalReason));
	};

	if (ts.isBlock(body)) {
		for (const stmt of body.statements) {
			scanExpr(stmt, null);
			if (sawEarlyReturnLine === null && containsReturnInCurrentFn(stmt)) {
				const { line } = sf.getLineAndCharacterOfPosition(stmt.getStart(sf));
				sawEarlyReturnLine = line + 1;
			}
		}
	} else {
		scanExpr(body, null);
	}
}

describe("React Rules of Hooks — AST Guardrail", () => {
	it("forbids conditional hooks and hooks after early returns across app/, components/, and plugins/", () => {
		const files = SCAN_DIRS.flatMap((dir) => walkSourceFiles(path.join(ROOT, dir)));
		assert.ok(files.length > 50, `Expected >50 source files to audit, found ${files.length}`);

		const violations: HookViolation[] = [];
		for (const file of files) {
			const src = fs.readFileSync(file, "utf8");
			const relPath = path.relative(ROOT, file).replace(/\\/g, "/");
			const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
			const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);

			const walk = (node: ts.Node) => {
				if (isFunctionLike(node) && node.body) {
					auditFunctionBody(sf, relPath, node.body, violations);
				}
				ts.forEachChild(node, walk);
			};
			walk(sf);
		}

		assert.deepEqual(
			violations,
			[],
			`Found React Rules-of-Hooks violation(s):\n${violations
				.map((v) => `  - ${v.file}:${v.line} — ${v.hook} ${v.reason}`)
				.join("\n")}`,
		);
	});
});
