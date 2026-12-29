import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { IMPORT_EXTENSION_NAMES } from "../lib/notes-import-limits.ts";
import { SKY_IMPORT_EXTENSIONS } from "../src/core/attachments.ts";
import { chunkDocument, detectContentType, MIN_CHUNK_SIZE } from "../src/core/chunker.ts";
import { allocateContextBudget, estimateTokens, truncateToTokenBudget } from "../src/core/context-budget.ts";
import { normalizeCanonicalUrl, normalizedContentSha256 } from "../src/core/url-normalize.ts";
import {
	assertContainedPath,
	assertNoNulBytes,
	createDocumentIngestionService,
	createSafeAttachmentResponse,
	writeUniqueFileAtomic,
} from "../src/server/document-ingestion.ts";
import { parseNotesImportResults } from "../components/notes-import.tsx";

async function makeMinimalDocx(heading: string, paragraph: string): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file(
		"[Content_Types].xml",
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
	);
	zip.file(
		"_rels/.rels",
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
	);
	zip.file(
		"word/document.xml",
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${heading}</w:t></w:r></w:p>
    <w:p><w:r><w:t>${paragraph}</w:t></w:r></w:p>
  </w:body>
</w:document>`,
	);
	return zip.generateAsync({ type: "uint8array" });
}

async function makeMinimalEpub(): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
	zip.file(
		"META-INF/container.xml",
		`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
	);
	zip.file(
		"OEBPS/content.opf",
		`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
	);
	zip.file(
		"OEBPS/ch1.xhtml",
		`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Linear Independence</h1><p>Vectors are independent when only the trivial combination vanishes.</p></body></html>`,
	);
	zip.file(
		"OEBPS/ch2.xhtml",
		`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Spectral Theorem</h1><p>Every real symmetric matrix is orthogonally diagonalizable.</p></body></html>`,
	);
	return zip.generateAsync({ type: "uint8array" });
}

describe("WS-2.0 Extension sync & URL/Content normalization", () => {
	it("keeps SKY_IMPORT_EXTENSIONS and IMPORT_EXTENSION_NAMES strictly synchronized including HTML, DOCX, EPUB", () => {
		assert.deepEqual([...IMPORT_EXTENSION_NAMES], [...SKY_IMPORT_EXTENSIONS]);
		for (const ext of ["html", "htm", "docx", "epub", "pdf", "md"]) {
			assert.ok(SKY_IMPORT_EXTENSIONS.includes(ext as never), `expected ${ext} in SKY_IMPORT_EXTENSIONS`);
		}
	});

	it("normalizeCanonicalUrl canonicalizes RFC 3986 unreserved chars, drops utm_* and default ports, and fails open", () => {
		assert.equal(
			normalizeCanonicalUrl("HTTPS://Example.COM:443/docs/%7Euser/math%2F1?b=2&utm_source=x&a=1#sec2"),
			"https://example.com/docs/~user/math%2F1?a=1&b=2",
		);
		assert.equal(normalizeCanonicalUrl("not a url"), "not a url");

		const digest = normalizedContentSha256("  Hello   world \n\t math ");
		const expected = crypto.createHash("sha256").update("Hello world math").digest("hex");
		assert.equal(digest, expected);
	});
});

describe("WS-2.1 Unified Document Ingestion (DOCX, EPUB, HTML, ZIP-bomb, Security)", () => {
	it("converts DOCX via mammoth and EPUB via jszip spine into clean structured Markdown", async () => {
		const service = createDocumentIngestionService();

		const docxBytes = await makeMinimalDocx("Eigenvalues", "Symmetric matrices have real eigenvalues.");
		const docxRes = await service.ingestBytes({ name: "lecture.docx", bytes: docxBytes });
		assert.equal(docxRes.format, "docx");
		assert.match(docxRes.markdown, /Eigenvalues/);
		assert.match(docxRes.markdown, /Symmetric matrices have real eigenvalues/);
		assert.equal(docxRes.contentSha256.length, 64);

		const epubBytes = await makeMinimalEpub();
		const epubRes = await service.ingestBytes({ name: "textbook.epub", bytes: epubBytes });
		assert.equal(epubRes.format, "epub");
		assert.match(epubRes.markdown, /--- Chapter 1 ---/);
		assert.match(epubRes.markdown, /Linear Independence/);
		assert.match(epubRes.markdown, /--- Chapter 2 ---/);
		assert.match(epubRes.markdown, /Spectral Theorem/);
	});

	it("converts HTML via Readability + Turndown preserving headings and rejects ZIP bombs & path traversal", async () => {
		const service = createDocumentIngestionService();
		const html = `<!doctype html><html><head><title>Bayes Rule</title></head><body><article><h1>Bayes Rule</h1><p>Posterior is proportional to likelihood times prior across hypotheses.</p></article></body></html>`;
		const htmlRes = await service.ingestBytes({
			name: "notes.html",
			bytes: new TextEncoder().encode(html),
		});
		assert.equal(htmlRes.format, "html");
		assert.match(htmlRes.markdown, /# Bayes Rule/);
		assert.match(htmlRes.markdown, /Posterior is proportional/);

		// ZIP path-traversal attack
		const evilZip = new JSZip();
		evilZip.file("../escape.txt", "pwned");
		evilZip.file("word/document.xml", "<w:document/>");
		const evilBytes = await evilZip.generateAsync({ type: "uint8array" });
		await assert.rejects(
			() => service.ingestBytes({ name: "evil.docx", bytes: evilBytes }),
			/unsafe file path/i,
		);

		// ZIP compression-ratio bomb (>100:1)
		const bombZip = new JSZip();
		bombZip.file("word/document.xml", "A".repeat(2 * 1024 * 1024));
		const bombBytes = await bombZip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
		await assert.rejects(
			() => service.ingestBytes({ name: "bomb.docx", bytes: bombBytes }),
			/compression ratio|exceeds/i,
		);
	});

	it("enforces NUL guard, realpathSync containment, O_EXCL concurrent writes, safe download headers & duplicate result parsing", async () => {
		assert.throws(() => assertNoNulBytes({ nested: ["ok", "bad\0val"] }), /NUL byte/i);

		const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lh-ws2-"));
		const sibling = `${tmpRoot}_evil`;
		try {
			await fsp.mkdir(sibling, { recursive: true });
			const safeFile = path.join(tmpRoot, "inside.txt");
			const siblingFile = path.join(sibling, "secret.txt");
			await fsp.writeFile(safeFile, "ok");
			await fsp.writeFile(siblingFile, "secret");

			assert.equal(assertContainedPath(tmpRoot, safeFile), fs.realpathSync(safeFile));
			assert.throws(() => assertContainedPath(tmpRoot, siblingFile), /escapes allowed storage root/i);

			// Concurrent O_EXCL writes for identical filename never clobber
			const written = await Promise.all(
				Array.from({ length: 5 }, (_, i) =>
					writeUniqueFileAtomic(tmpRoot, "notes.md", new TextEncoder().encode(`doc-${i}`)),
				),
			);
			assert.equal(new Set(written).size, 5, "all 5 concurrent writes must land in distinct files");
			const contents = await Promise.all(written.map((p) => fsp.readFile(p, "utf8")));
			assert.deepEqual(contents.sort(), ["doc-0", "doc-1", "doc-2", "doc-3", "doc-4"]);
		} finally {
			await fsp.rm(tmpRoot, { recursive: true, force: true });
			await fsp.rm(sibling, { recursive: true, force: true });
		}

		const resp = createSafeAttachmentResponse(new TextEncoder().encode("<html>bad</html>"), 'evil"name\r\n.html');
		assert.equal(resp.headers.get("content-type"), "application/octet-stream");
		assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
		assert.match(resp.headers.get("content-disposition") ?? "", /^attachment; filename="[^"\r\n]+"$/);

		const fakeFile = new File(["hello"], "notes.md", { type: "text/markdown" });
		const parsed = parseNotesImportResults(
			{
				results: [
					{
						requestIndex: 0,
						filePath: "notes.md",
						ok: false,
						outcome: "duplicate",
						existingSourceId: "src_123",
						existingFilePath: "old/notes.md",
						error: 'Already imported as "old/notes.md".',
					},
				],
			},
			[fakeFile],
		);
		assert.equal(parsed[0]?.outcome, "duplicate");
		assert.equal(parsed[0]?.existingSourceId, "src_123");
	});
});

describe("WS-2.2 Two-Stage Content-Aware Chunker", () => {
	it("parses native --- Page N --- markers, tracks sectionPath, guards fences/$$, deducts header budget, and filters < MIN_CHUNK_SIZE", () => {
		const doc = [
			"--- Page 1 ---",
			"",
			"# Linear Algebra",
			"",
			"## Spectral Theory",
			"",
			"Symmetric matrices always admit an orthonormal basis of real eigenvectors.",
			"",
			"$$",
			"A = Q \\Lambda Q^T \\quad \\text{where } Q^T Q = I",
			"$$",
			"",
			"--- Page 2 ---",
			"",
			"### Proof Sketch",
			"",
			"```ts",
			"const check = '<div>not html</div>';",
			"export function norm(x: number[]) { return Math.hypot(...x); }",
			"```",
			"",
			"By induction on dimension, restricting to the orthogonal complement preserves symmetry and yields every eigenvalue.",
		].join("\n");

		assert.equal(detectContentType(doc, "notes.md"), "markdown");
		// JSX/HTML inside fenced code must NOT misclassify Markdown as HTML
		const jsxMd = "# React Tutorial\n\n```tsx\n<div><span><p>Hello</p></span></div>\n<div><article><section>More</section></article></div>\n```\n\n- Point one\n- Point two";
		assert.equal(detectContentType(jsxMd), "markdown");

		const chunks = chunkDocument(doc, {
			sourceTitle: "Linear Algebra Done Right — Very Long Textbook Title For Header Deduction",
			maxTokens: 90,
		});
		assert.ok(chunks.length >= 2);
		assert.equal(chunks[0]!.pageStart, 1);
		assert.deepEqual(chunks[0]!.sectionPath, ["Linear Algebra", "Spectral Theory"]);
		// Display math block stays intact inside one chunk (never split mid-$$)
		const mathChunk = chunks.find((c) => c.text.includes("\\Lambda"));
		assert.ok(mathChunk, "math block preserved");
		assert.equal((mathChunk.text.match(/\$\$/g) ?? []).length, 2, "display math delimiters stayed paired");
		// Code fence stays intact inside one chunk
		const codeChunk = chunks.find((c) => c.text.includes("export function norm"));
		assert.ok(codeChunk, "code block preserved");
		assert.equal((codeChunk.text.match(/```/g) ?? []).length, 2, "code fence delimiters stayed paired");
		assert.equal(codeChunk.pageStart, 2);
		assert.deepEqual(codeChunk.sectionPath, ["Linear Algebra", "Spectral Theory", "Proof Sketch"]);

		// Tiny doc guard: even < MIN_CHUNK_SIZE keeps the trimmed text instead of returning []
		const tiny = chunkDocument("Hi.", { minChunkTokens: MIN_CHUNK_SIZE });
		assert.equal(tiny.length, 1);
		assert.equal(tiny[0]!.text, "Hi.");
	});
});

describe("WS-2.3 Context Budget & Surrogate-Safe Truncation", () => {
	it("never throws on special tokens, never splits UTF-16 surrogate pairs, protects fences, and reclaims unused secondary budget", () => {
		assert.ok(estimateTokens("Token <|endoftext|> and ℝ ℕ 𝒜") > 0);

		const mathBody = `${"ℝ".repeat(60)} end of proof.\n\n$$\n\\sum_{i=1}^n x_i^2 \\ge 0\n$$\n\nMore prose follows here `.repeat(4);
		const res = truncateToTokenBudget(mathBody, 45, {
			header: "# Header\n\n",
			notice: "[Trimmed]",
		});
		assert.equal(res.status, "truncated");
		assert.ok(res.keptTokens <= 45, `expected keptTokens ${res.keptTokens} <= 45`);
		// Verify zero lone UTF-16 surrogates!
		for (let i = 0; i < res.text.length; i++) {
			const code = res.text.charCodeAt(i);
			if (code >= 0xd800 && code <= 0xdbff) {
				const next = res.text.charCodeAt(i + 1);
				assert.ok(next >= 0xdc00 && next <= 0xdfff, "found split high surrogate!");
				i++;
			}
		}
		// Never leaves unpaired $$ delimiters
		assert.equal((res.text.match(/\$\$/g) ?? []).length % 2, 0);

		// Budget too tight for header + notice -> omitted_budget
		const omitted = truncateToTokenBudget("Hello world", 4, {
			header: "# Very long header title\n",
			notice: "[Truncated notice]",
		});
		assert.equal(omitted.status, "omitted_budget");
		assert.equal(omitted.text, "");

		// Secondary budget reclaim: when secondary items are empty, primary receives 100% of totalTokens
		const alloc = allocateContextBudget("word ".repeat(300), [], 100, { secondaryRatio: 0.2 });
		assert.equal(alloc.secondaryTokens, 0);
		assert.ok(alloc.primary.keptTokens > 80 && alloc.primary.keptTokens <= 100);
	});
});
