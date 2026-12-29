/**
 * Layer 4 Owner Blind Spot-Check Packet generator (`packet.md` + sealed `key.json` with
 * `packetSha256`) and `--unseal <dir> --picks <csv>` tamper-evident veto decoder
 * (`scripts/eval/blind-packet.ts`, `IMP-0` / `P-WS6a` / `V2-W3`).
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { LOCKED_BEDROCK_PAIRS, assertMatchedProvenance } from "./cli.ts";
import { sanitizeTranscriptPair } from "./blind-sanitize.ts";
import { PAIRWISE_PAIR_SPECS } from "./pairwise-judge.ts";
import type {
	BlindPacketKey,
	BlindPacketPairEntry,
	EvalPairId,
	SanitizedTranscriptBundle,
	UnsealPickResult,
	UnsealVerdictReport,
} from "./types.ts";

function sha256Hex(content: string): string {
	return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export interface GenerateBlindPacketOptions {
	readonly outDir: string;
	readonly baselineBundle: SanitizedTranscriptBundle;
	readonly candidateBundle: SanitizedTranscriptBundle;
	readonly baselineLabel?: string;
	readonly candidateLabel?: string;
	readonly allowMismatchedProvenance?: boolean;
	/** Optional deterministic coin-flip seam for offline unit tests (0 => X=old, 1 => X=new). */
	readonly coinFlip?: () => 0 | 1;
}

/**
 * Emit Layer 4 blind review artifacts strictly under `outDir`:
 *  - `packet.md`: 15-minute blind review packet (`Tutor X` vs. `Tutor Y`, zero metadata/judge/provenance leakage)
 *  - `key.json`: sealed mapping + `packetSha256` integrity hash + provenance
 */
export function generateBlindReviewPacket(opts: GenerateBlindPacketOptions): {
	readonly packetPath: string;
	readonly keyPath: string;
	readonly key: BlindPacketKey;
} {
	const provCheck = assertMatchedProvenance(
		opts.baselineBundle,
		opts.candidateBundle,
		opts.allowMismatchedProvenance,
	);
	const resolvedDir = path.resolve(opts.outDir);
	fs.mkdirSync(resolvedDir, { recursive: true });

	const flip = opts.coinFlip ?? (() => crypto.randomInt(2) as 0 | 1);
	const pairs: BlindPacketPairEntry[] = [];
	const sectionBlocks: string[] = [];

	let pairNum = 0;
	for (const spec of PAIRWISE_PAIR_SPECS) {
		const oldRaw = opts.baselineBundle.transcripts[spec.pairId];
		const newRaw = opts.candidateBundle.transcripts[spec.pairId];
		if (!oldRaw || !newRaw) continue;

		pairNum++;
		const { oldTranscript, newTranscript } = sanitizeTranscriptPair(oldRaw, newRaw);
		const xIsNew = flip() === 1;
		const tutorX: "old" | "new" = xIsNew ? "new" : "old";
		const tutorY: "old" | "new" = xIsNew ? "old" : "new";
		const xMd = xIsNew ? newTranscript.markdown : oldTranscript.markdown;
		const yMd = xIsNew ? oldTranscript.markdown : newTranscript.markdown;

		pairs.push({
			pairNumber: pairNum,
			pairId: spec.pairId,
			title: spec.title,
			room: spec.room,
			tutorX,
			tutorY,
		});

		sectionBlocks.push(
			[
				`## Pair ${pairNum} — ${spec.room}: ${spec.title}`,
				"",
				`**Scenario:** ${oldTranscript.scenarioSummary}`,
				"",
				"### Tutor X",
				"",
				xMd,
				"",
				"### Tutor Y",
				"",
				yMd,
				"",
				"---",
			].join("\n"),
		);
	}

	const tallyRows = pairs
		.map((p) => `| ${p.pairNumber} | ${p.room} — ${p.title} | [ ] X  [ ] Y  [ ] Tie | |`)
		.join("\n");
	const samplePicks = pairs.map(() => "X").join(",");

	const packetMd = [
		"# Chalk & Sky — Blind Tutor Spot-Check Packet (Layer 4 Owner Veto Gate)",
		"",
		"Read each pair completely blind (`Tutor X` vs `Tutor Y`) and pick the tutor you genuinely want across the desk for multi-hour daily study. Do NOT open `key.json` until you have recorded every pick.",
		"",
		"## Quick Blind Tally",
		"",
		"| Pair | Room & Scenario | Pick (X / Y / Tie) | 1-Line Note |",
		"|---:|---|---|---|",
		tallyRows,
		"",
		"When finished, unseal your picks:",
		"```bash",
		`npm run eval:live -- --unseal ${opts.outDir} --picks ${samplePicks}`,
		"```",
		"",
		"---",
		"",
		...sectionBlocks,
		"",
	].join("\n");

	const packetPath = path.join(resolvedDir, "packet.md");
	const keyPath = path.join(resolvedDir, "key.json");
	fs.writeFileSync(packetPath, packetMd, "utf8");

	const hasProv = Boolean(opts.baselineBundle.provenance || opts.candidateBundle.provenance);
	const key: BlindPacketKey = {
		version: 1,
		createdAt: new Date().toISOString(),
		packetSha256: sha256Hex(packetMd),
		baselineLabel: opts.baselineLabel ?? opts.baselineBundle.label,
		candidateLabel: opts.candidateLabel ?? opts.candidateBundle.label,
		...(hasProv
			? {
					provenance: {
						...(opts.baselineBundle.provenance ? { baseline: opts.baselineBundle.provenance } : {}),
						...(opts.candidateBundle.provenance ? { candidate: opts.candidateBundle.provenance } : {}),
					},
				}
			: {}),
		...(provCheck.warning ? { provenanceMismatchWarning: provCheck.warning } : {}),
		pairs,
	};
	fs.writeFileSync(keyPath, `${JSON.stringify(key, null, "\t")}\n`, "utf8");

	return { packetPath, keyPath, key };
}

function parsePickToken(raw: string, idx: number): "X" | "Y" | "Tie" {
	const clean = raw.trim().toLowerCase();
	if (clean === "x") return "X";
	if (clean === "y") return "Y";
	if (clean === "tie" || clean === "t") return "Tie";
	throw new Error(`Invalid pick #${idx + 1} "${raw}": expected X, Y, or Tie`);
}

/**
 * Unseal `key.json`, verify `packet.md` SHA-256 tamper-evidence, decode owner picks,
 * and return the Layer 4 Owner Blind Veto verdict.
 */
export function unsealBlindReviewPicks(dir: string, picksCsv: string): UnsealVerdictReport {
	const resolvedDir = path.resolve(dir);
	const packetPath = path.join(resolvedDir, "packet.md");
	const keyPath = path.join(resolvedDir, "key.json");
	if (!fs.existsSync(packetPath)) throw new Error(`Blind packet not found: ${packetPath}`);
	if (!fs.existsSync(keyPath)) throw new Error(`Sealed key not found: ${keyPath}`);

	const packetContent = fs.readFileSync(packetPath, "utf8");
	const key = JSON.parse(fs.readFileSync(keyPath, "utf8")) as BlindPacketKey;
	const actualSha = sha256Hex(packetContent);
	const packetSha256Valid = actualSha === key.packetSha256;
	if (!packetSha256Valid) {
		throw new Error(
			`Blind packet tamper detected: packet.md sha256 (${actualSha.slice(0, 12)}) does not match sealed key.json (${key.packetSha256.slice(0, 12)}).`,
		);
	}

	const rawTokens = picksCsv
		.split(",")
		.map((t) => t.trim())
		.filter((t) => t.length > 0);
	if (rawTokens.length !== key.pairs.length) {
		throw new Error(`Expected ${key.pairs.length} comma-separated picks, got ${rawTokens.length}`);
	}

	const results: UnsealPickResult[] = key.pairs.map((entry, idx) => {
		const rawPick = parsePickToken(rawTokens[idx]!, idx);
		const resolved: "new" | "old" | "tie" =
			rawPick === "Tie" ? "tie" : rawPick === "X" ? entry.tutorX : entry.tutorY;
		return {
			pairNumber: entry.pairNumber,
			pairId: entry.pairId,
			title: entry.title,
			rawPick,
			resolved,
		};
	});

	const newPicks = results.filter((r) => r.resolved === "new").length;
	const oldPicks = results.filter((r) => r.resolved === "old").length;
	const tiePicks = results.filter((r) => r.resolved === "tie").length;
	const lockedSet = new Set<EvalPairId>(LOCKED_BEDROCK_PAIRS);
	const lockedBedrockOldPicks = results
		.filter((r) => lockedSet.has(r.pairId) && r.resolved === "old")
		.map((r) => r.pairId);

	// Hard Veto Rule: New must decisively beat Old with 0 Old picks on locked LearnHarness bedrock rooms.
	const passed = newPicks > oldPicks && lockedBedrockOldPicks.length === 0;
	return {
		packetSha256Valid,
		newPicks,
		oldPicks,
		tiePicks,
		lockedBedrockOldPicks,
		passed,
		verdictLabel: passed ? "OWNER BLIND GATE: PASS" : "OWNER BLIND GATE: HARD VETO (DO NOT RELEASE)",
		results,
	};
}

export function formatUnsealVerdict(report: UnsealVerdictReport): string {
	const lines: string[] = [
		"======================================================================",
		` ${report.verdictLabel}`,
		"======================================================================",
		` New: ${report.newPicks}  |  Old: ${report.oldPicks}  |  Tie: ${report.tiePicks}  |  Packet SHA-256: ${report.packetSha256Valid ? "VERIFIED" : "INVALID"}`,
		...(report.lockedBedrockOldPicks.length > 0
			? [` [VETO] Owner preferred Old on locked bedrock pair(s): ${report.lockedBedrockOldPicks.join(", ")}`]
			: []),
		"----------------------------------------------------------------------",
	];
	for (const r of report.results) {
		const tag = r.resolved === "new" ? "[NEW]" : r.resolved === "old" ? "[OLD]" : "[TIE]";
		lines.push(` Pair ${r.pairNumber} (${r.pairId}) ${tag} pick=${r.rawPick} — ${r.title}`);
	}
	lines.push("======================================================================");
	return lines.join("\n");
}
