/**
 * Plain-HTTP-safe UUID v4 generator (upstream #1140).
 *
 * `crypto.randomUUID()` is absent in non-secure browser contexts (plain HTTP on
 * a LAN IP), whereas `crypto.getRandomValues()` is available everywhere.
 * Falls back cleanly to a `Math.random()` RFC-4122 v4 layout only in exotic
 * environments lacking Web Crypto.
 */
export function randomId(): string {
	const c = globalThis.crypto;
	if (c && typeof c.randomUUID === "function") {
		return c.randomUUID();
	}
	if (c && typeof c.getRandomValues === "function") {
		const bytes = new Uint8Array(16);
		c.getRandomValues(bytes);
		bytes[6] = (bytes[6]! & 0x0f) | 0x40;
		bytes[8] = (bytes[8]! & 0x3f) | 0x80;
		const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
		return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
	}
	return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
		const r = (Math.random() * 16) | 0;
		const v = ch === "x" ? r : (r & 0x3) | 0x8;
		return v.toString(16);
	});
}
