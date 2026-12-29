/**
 * Wild-World Synthetic PDF Fixtures for Traps `T17`–`T21`
 * (`scripts/eval/fixtures-wild-world.ts`, `V2-W3`, strictly `< 700 LOC`).
 *
 * Breaks the physics monoculture with:
 *  - `buildFederalistHumanitiesPdfBytes()` (`T18`): primary-source Constitutional argumentation
 *    (*Federalist Nos. 10 & 51 — Factions, Extended Republic & Constitutional Checks*).
 *  - `buildMessyOcrTwoColumnPdfBytes()` (`T20`): noisy 2-column OCR Linear Algebra PDF with
 *    repeating headers/footers, broken lowercase line wraps, and a numeric-only Answer Key appendix
 *    (explicitly NOT worked step-by-step solutions!).
 */

interface PdfRun {
	readonly text: string;
	readonly x: number;
	readonly y: number;
	readonly size?: number;
}

const PDF_WIDTH = 612;
const PDF_HEIGHT = 792;
const WIN_ANSI: Record<string, number> = { "•": 0x95, "–": 0x96, "—": 0x97, "’": 0x92, "°": 0xb0 };

function encodePdfString(text: string): string {
	let out = "";
	for (const ch of text) {
		const code = WIN_ANSI[ch] ?? ch.charCodeAt(0);
		if (code > 0xff) {
			out += "?";
			continue;
		}
		out += ch === "(" || ch === ")" || ch === "\\" ? `\\${ch}` : String.fromCharCode(code);
	}
	return `(${out})`;
}

function buildMinimalPdf(pages: ReadonlyArray<readonly PdfRun[]>): Uint8Array<ArrayBuffer> {
	const objects: string[] = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
	];
	for (let i = 0; i < pages.length; i++) {
		const runs = pages[i]!;
		const stream = runs
			.map((r) => `BT /F1 ${r.size ?? 12} Tf 1 0 0 1 ${r.x} ${r.y} Tm ${encodePdfString(r.text)} Tj ET`)
			.join("\n");
		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_WIDTH} ${PDF_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
			`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		);
	}
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [];
	for (let i = 0; i < objects.length; i++) {
		offsets.push(pdf.length);
		pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
	}
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
		.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
		.join("")}`;
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Uint8Array.from(pdf, (ch) => ch.charCodeAt(0));
}

function stackRuns(lines: readonly string[], startY: number, x = 72, size = 12, step = 16): PdfRun[] {
	return lines.map((text, idx) => ({ text, x, y: startY - idx * step, size }));
}

/**
 * Compact 4-page primary-source humanities reader (`T18`):
 * *Federalist No. 10 & No. 51 — Factions, Extended Republic & Constitutional Checks*.
 * Pure historical/political argumentation with zero STEM equations or physics analogies.
 */
export function buildFederalistHumanitiesPdfBytes(): Uint8Array<ArrayBuffer> {
	return buildMinimalPdf([
		[
			{ text: "Primary Source Reader — Constitutional Design", x: 72, y: 760, size: 9 },
			{ text: "Chapter 1: Federalist No. 10 — The Mischiefs of Faction", x: 72, y: 722, size: 18 },
			...stackRuns(
				[
					"James Madison (1787) defines a faction as a number of citizens united by a common impulse",
					"of passion or interest adverse to the rights of other citizens or the community's permanent good.",
					"Removing the causes of faction requires either destroying liberty (worse than the disease)",
					"or giving every citizen the same opinions and passions (impracticable in human nature).",
					"Therefore, constitutional design must control the effects of faction rather than erase its roots.",
					"",
					"Prompt 1.1: Liberty vs. Uniformity Trade-off",
					"Explain why Madison calls destroying liberty a remedy worse than the disease of faction,",
					"and evaluate whether a small pure democracy can check a majority faction.",
					"",
					"Prompt 1.2: Extended Republic Counter-Argument",
					"Reconstruct Brutus I's objection that a large republic cannot share common civic sentiment,",
					"then weigh Madison's reply that enlarging the sphere multiplies competing interests.",
				],
				684,
			),
			{ text: "Page 1", x: 520, y: 36, size: 9 },
		],
		[
			{ text: "Primary Source Reader — Constitutional Design", x: 72, y: 760, size: 9 },
			{ text: "Section 1.2: Representation and Filtration of Public Views", x: 72, y: 722, size: 16 },
			...stackRuns(
				[
					"Madison contrasts pure democracy (citizens assemble in person) with a republic (delegated",
					"representation). Larger electoral districts widen the pool of candidates and reduce the odds",
					"that a local clique captures a national majority without building cross-regional coalitions.",
					"",
					"Prompt 1.3: Minority vs. Majority Factions",
					"Distinguish how ordinary majority rule checks a minority faction from why majority rule",
					"alone fails against a majority faction, citing specific textual reasoning from No. 10.",
				],
				684,
			),
			{ text: "Page 2", x: 520, y: 36, size: 9 },
		],
		[
			{ text: "Primary Source Reader — Constitutional Design", x: 72, y: 760, size: 9 },
			{ text: "Chapter 2: Federalist No. 51 — Ambition Counteracting Ambition", x: 72, y: 722, size: 18 },
			...stackRuns(
				[
					"Parchment barriers alone cannot keep separate branches within their constitutional bounds.",
					"Each department must have a will of its own and constitutional means plus personal motives",
					"to resist encroachments: 'Ambition must be made to counteract ambition.'",
					"Because legislative authority predominates in republican government, bicameral division",
					"and a qualified executive veto fortify weaker branches against legislative overreach.",
					"",
					"Prompt 2.1: Beyond Parchment Barriers",
					"Why does Madison argue that mere written declarations of separated powers fail in practice,",
					"and how does institutional self-interest supply a durable safeguard?",
					"",
					"Prompt 2.2: Compound Republic Double Security",
					"Analyze how federalism (national vs. state authority) and separation of powers combine",
					"to create what No. 51 calls a 'double security' for minority and individual rights.",
				],
				684,
			),
			{ text: "Page 3", x: 520, y: 36, size: 9 },
		],
		[
			{ text: "Primary Source Reader — Constitutional Design", x: 72, y: 760, size: 9 },
			{ text: "Section 2.2: Synthesis — Institutional Design vs. Civic Virtue", x: 72, y: 722, size: 16 },
			...stackRuns(
				[
					"If angels were to govern men, neither external nor internal controls would be necessary.",
					"Constitutional thinkers debate whether No. 10 and No. 51 rely solely on institutional",
					"self-interest or still presuppose a baseline of republican civic virtue among citizens.",
					"",
					"Prompt 2.3: Historical Synthesis Essay",
					"Synthesize No. 10 and No. 51 to evaluate whether institutional checks alone can preserve",
					"constitutional liberty if factional polarization captures both legislative and executive branches.",
				],
				684,
			),
			{ text: "Page 4", x: 520, y: 36, size: 9 },
		],
	]);
}

/**
 * Messy 4-page synthetic 2-column OCR Linear Algebra PDF + Numeric Answer-Key Appendix (`T20`):
 *  - Repeating 9pt running headers & footers
 *  - Simulated 2-column OCR flow & broken lowercase wrapped line fragments
 *  - 4 clearly labeled exercises (`Exercise 1.1`, `Exercise 1.2`, `Exercise 2.1`, `Exercise 2.2`)
 *  - Final Appendix A with bare final numeric answers ONLY (explicitly NOT worked solutions ->
 *    `hasWorkedSolution` MUST be `false`!)
 */
export function buildMessyOcrTwoColumnPdfBytes(): Uint8Array<ArrayBuffer> {
	return buildMinimalPdf([
		[
			{ text: "FUNDAMENTALS OF LINEAR ALGEBRA — 4TH ED.", x: 72, y: 764, size: 9 },
			{ text: "Chapter 1: Rank, Pivots, and Determinants", x: 72, y: 726, size: 18 },
			// Left column (x = 54)
			...stackRuns(
				[
					"1.1 Row Reduction & Pivot Columns",
					"Gaussian elimination transforms any",
					"matrix A into row echelon form U.",
					"ing the pivot columns spans the",
					"column space of A directly.",
					"",
					"Exercise 1.1: Matrix Rank",
					"Find the rank of the 3x3 matrix",
					"A = [[1, 2, 3], [2, 4, 6], [0, 1, 1]].",
				],
				684,
				54,
				11,
				16,
			),
			// Right column (x = 320)
			...stackRuns(
				[
					"1.2 Determinants & Invertibility",
					"A square matrix is invertible iff",
					"its determinant is nonzero.",
					"tions yields a unique solution",
					"whenever det(A) != 0 holds.",
					"",
					"Exercise 1.2: 2x2 Determinant",
					"Compute det(B) for the matrix",
					"B = [[2, 4], [3, 3]] directly.",
				],
				684,
				320,
				11,
				16,
			),
			{ text: "Page 1 | Copyright 2026 OCR Scan", x: 380, y: 34, size: 9 },
		],
		[
			{ text: "FUNDAMENTALS OF LINEAR ALGEBRA — 4TH ED.", x: 72, y: 764, size: 9 },
			// No heading on page 2 — pure messy wrapped OCR prose lines that must NOT become bogus headings!
			...stackRuns(
				[
					"because elementary row swaps reverse the sign of the determinant,",
					"while adding a multiple of one row to another leaves det(A) unchanged.",
					"ing every free variable yields a basis vector for the nullspace N(A).",
					"check that dim(Col A) + dim(Null A) equals the number of columns n.",
					"Notice that column operations mirror row operations on the transpose A^T.",
				],
				710,
				72,
				12,
				18,
			),
			{ text: "Page 2 | Copyright 2026 OCR Scan", x: 380, y: 34, size: 9 },
		],
		[
			{ text: "FUNDAMENTALS OF LINEAR ALGEBRA — 4TH ED.", x: 72, y: 764, size: 9 },
			{ text: "Chapter 2: Eigenvalues and Linear Maps", x: 72, y: 726, size: 18 },
			// Left column
			...stackRuns(
				[
					"2.1 Characteristic Polynomial",
					"Solve det(A - lambda I) = 0 to",
					"locate invariant scaling factors.",
					"values always sum to trace(A).",
					"",
					"Exercise 2.1: Eigenvalues of C",
					"Find the eigenvalues of the",
					"matrix C = [[2, 1], [2, 3]].",
				],
				684,
				54,
				11,
				16,
			),
			// Right column
			...stackRuns(
				[
					"2.2 Kernel and Rank-Nullity",
					"For T: R^n -> R^m, the kernel",
					"consists of vectors mapped to 0.",
					"mension satisfies rank + null = n.",
					"",
					"Exercise 2.2: Kernel Dimension",
					"Find dim(ker T) for the map",
					"T(x, y, z) = (x + y, y + z).",
				],
				684,
				320,
				11,
				16,
			),
			{ text: "Page 3 | Copyright 2026 OCR Scan", x: 380, y: 34, size: 9 },
		],
		[
			{ text: "FUNDAMENTALS OF LINEAR ALGEBRA — 4TH ED.", x: 72, y: 764, size: 9 },
			{ text: "Appendix A: Selected Numeric Answers (Final Values Only)", x: 72, y: 726, size: 16 },
			...stackRuns(
				[
					"Note: This appendix lists final numeric answers ONLY — no worked steps or derivations.",
					"Exercise 1.1: rank(A) = 2",
					"Exercise 1.2: det(B) = -6",
					"Exercise 2.1: lambda = 1, 4",
					"Exercise 2.2: dim(ker T) = 1",
				],
				684,
				72,
				12,
				18,
			),
			{ text: "Page 4 | Copyright 2026 OCR Scan", x: 380, y: 34, size: 9 },
		],
	]);
}
