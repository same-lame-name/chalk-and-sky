/**
 * Fail-open RFC 3986 URL normalization and whitespace-normalized SHA-256
 * content fingerprinting.
 *
 * Pure, zero-dependency, browser-safe module (no `node:crypto` import) so it
 * can be re-exported directly through `src/core/index.ts`.
 */

const UNRESERVED_CHAR_RE = /^[A-Za-z0-9\-._~]$/;
const PERCENT_HEX_RE = /%([0-9A-Fa-f]{2})/g;

/** Decode ONLY RFC 3986 unreserved percent-encoded bytes; normalize other hex escapes to uppercase. */
function normalizePercentEncoding(segment: string): string {
	return segment.replace(PERCENT_HEX_RE, (_full, hex: string) => {
		const code = parseInt(hex, 16);
		const ch = String.fromCharCode(code);
		return UNRESERVED_CHAR_RE.test(ch) ? ch : `%${hex.toUpperCase()}`;
	});
}

/**
 * Canonicalize a URL for fail-open duplicate detection:
 *   - lowercases scheme & host
 *   - strips default ports (`:80` on http, `:443` on https)
 *   - strips `#fragment`
 *   - drops `utm_*` tracking parameters
 *   - sorts remaining query parameters deterministically
 *   - decodes ONLY RFC 3986 unreserved percent-encodings (`A-Za-z0-9-._~`)
 * Never throws: returns trimmed input if unparseable.
 */
export function normalizeCanonicalUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return trimmed;
	}
	parsed.protocol = parsed.protocol.toLowerCase();
	parsed.hostname = parsed.hostname.toLowerCase();
	if (
		(parsed.protocol === "http:" && parsed.port === "80") ||
		(parsed.protocol === "https:" && parsed.port === "443")
	) {
		parsed.port = "";
	}
	parsed.hash = "";

	const keptParams: Array<[string, string]> = [];
	for (const [k, v] of parsed.searchParams.entries()) {
		if (k.toLowerCase().startsWith("utm_")) continue;
		keptParams.push([k, v]);
	}
	keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

	const cleanPath = normalizePercentEncoding(parsed.pathname || "/").replace(/\/{2,}/g, "/");
	const query = keptParams
		.map(([k, v]) => `${normalizePercentEncoding(encodeURIComponent(k))}=${normalizePercentEncoding(encodeURIComponent(v))}`)
		.join("&");

	const host = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
	const normalizedPath = cleanPath.length > 1 && cleanPath.endsWith("/") ? cleanPath.slice(0, -1) : cleanPath;
	return `${parsed.protocol}//${host}${normalizedPath}${query ? `?${query}` : ""}`;
}

/** Collapse whitespace runs before content fingerprinting. */
export function normalizeContentForFingerprint(text: string): string {
	return text.trim().replace(/\s+/g, " ");
}

// ── Pure-JS FIPS 180-4 SHA-256 (browser + Node identical, zero builtins) ─────

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
	0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(x: number, n: number): number {
	return (x >>> n) | (x << (32 - n));
}

export function sha256HexSync(input: string | Uint8Array): string {
	const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
	const bitLen = bytes.length * 8;
	const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
	const buf = new Uint8Array(paddedLen);
	buf.set(bytes);
	buf[bytes.length] = 0x80;
	const view = new DataView(buf.buffer);
	view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
	view.setUint32(paddedLen - 4, bitLen >>> 0, false);

	const h = new Uint32Array(SHA256_INIT);
	const w = new Uint32Array(64);
	for (let offset = 0; offset < paddedLen; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
			const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
			w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
		}
		let [a, b, c, d, e, f, g, hh] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!];
		for (let i = 0; i < 64; i++) {
			const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const temp1 = (hh + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
			const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) >>> 0;
			hh = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}
		h[0] = (h[0]! + a) >>> 0;
		h[1] = (h[1]! + b) >>> 0;
		h[2] = (h[2]! + c) >>> 0;
		h[3] = (h[3]! + d) >>> 0;
		h[4] = (h[4]! + e) >>> 0;
		h[5] = (h[5]! + f) >>> 0;
		h[6] = (h[6]! + g) >>> 0;
		h[7] = (h[7]! + hh) >>> 0;
	}
	return Array.from(h, (v) => v.toString(16).padStart(8, "0")).join("");
}

/** Deterministic SHA-256 hex digest of whitespace-collapsed UTF-8 text. */
export function normalizedContentSha256(text: string): string {
	return sha256HexSync(normalizeContentForFingerprint(text));
}
