import { execFile } from "node:child_process";
import * as dns from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import * as path from "node:path";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import { PATHS } from "../../../config.ts";
import { externalCliEnv } from "../../core/auth-env.ts";

/**
 * Fetch for model-chosen URLs (research web_fetch / web_fetch_pdf): only
 * public internet addresses. A fetched page can steer the researcher, so
 * without this it could read loopback services, the LAN, or cloud metadata
 * (169.254.169.254) and hand the response back to the model.
 *
 * The check runs on the address each connection actually reaches, after DNS
 * and before any request bytes are sent, so redirects, IP-literal URLs and
 * DNS rebinding all go through it.
 */

const NON_PUBLIC = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8], // "this network"
	["10.0.0.0", 8], // private
	["100.64.0.0", 10], // carrier-grade NAT
	["127.0.0.0", 8], // loopback
	["169.254.0.0", 16], // link-local, cloud metadata
	["172.16.0.0", 12], // private
	["192.0.0.0", 24], // IETF protocol assignments
	["192.0.2.0", 24], // documentation
	["192.88.99.0", 24], // 6to4 relay anycast
	["192.168.0.0", 16], // private
	["198.18.0.0", 15], // benchmarking
	["198.51.100.0", 24], // documentation
	["203.0.113.0", 24], // documentation
	["224.0.0.0", 4], // multicast
	["240.0.0.0", 4], // reserved, broadcast
] as const) NON_PUBLIC.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
	["::", 128], // unspecified
	["::1", 128], // loopback
	["::", 96], // deprecated IPv4-compatible IPv6 (e.g. ::127.0.0.1, ::a9fe:a9fe)
	["::ffff:0:0:0", 96], // RFC 2765 IPv4-translated (e.g. ::ffff:0:a9fe:a9fe)
	["64:ff9b::", 96], // NAT64
	["64:ff9b:1::", 48], // local-use NAT64
	["100::", 64], // discard-only
	["2001::", 32], // Teredo tunneling
	["2001:db8::", 32], // documentation
	["2002::", 16], // 6to4
	["fc00::", 7], // unique local (includes AWS IMDSv6 fd00:ec2::254)
	["fe80::", 10], // link-local
	["fec0::", 10], // deprecated site-local
	["ff00::", 8], // multicast
] as const) NON_PUBLIC.addSubnet(network, prefix, "ipv6");

const HEX_IPV4_MAPPED_RE = /^(?:0{0,4}:){0,5}:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;
const DOTTED_IPV4_MAPPED_RE = /^(?:0{0,4}:){0,5}:ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** Strip brackets and IPv6 `%zone` interface suffixes before IP validation. */
export function normalizeIpLiteral(address: string): string {
	const unbracketed = address.trim().replace(/^\[|\]$/g, "");
	const zoneIdx = unbracketed.indexOf("%");
	return zoneIdx >= 0 ? unbracketed.slice(0, zoneIdx) : unbracketed;
}

/** Extract an embedded IPv4 address from dotted or hex IPv4-mapped IPv6 (`::ffff:...`). */
export function extractMappedIpv4(normalizedIp: string): string | null {
	const dotted = DOTTED_IPV4_MAPPED_RE.exec(normalizedIp)?.[1];
	if (dotted && isIP(dotted) === 4) return dotted;
	const hex = HEX_IPV4_MAPPED_RE.exec(normalizedIp);
	if (hex) {
		const hi = parseInt(hex[1]!, 16);
		const lo = parseInt(hex[2]!, 16);
		return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
	}
	return null;
}

/** True when an IP address is on the public internet. IPv4-mapped IPv6
 *  (dotted `::ffff:a.b.c.d` and hex `::ffff:xxxx:xxxx`) is judged as IPv4. */
export function isPublicAddress(address: string): boolean {
	const clean = normalizeIpLiteral(address);
	const mapped = extractMappedIpv4(clean);
	const ip = mapped ?? clean;
	const family = isIP(ip);
	if (family === 4) return !NON_PUBLIC.check(ip, "ipv4");
	if (family === 6) return !NON_PUBLIC.check(ip, "ipv6");
	return false;
}

export class BlockedAddressError extends Error {}

export class ResponseBodyTooLargeError extends Error {
	constructor(maxBytes: number) {
		super(`Response exceeded maximum size of ${maxBytes} bytes`);
		this.name = "ResponseBodyTooLargeError";
	}
}

/** Read a Fetch Response body as UTF-8 text while strictly bounding streamed bytes
 *  (defends against missing or spoofed Content-Length / chunked-transfer OOMs). */
export async function readBoundedText(
	resp: Response,
	maxBytes: number,
	signal?: AbortSignal,
): Promise<string> {
	const contentLength = Number(resp.headers.get("content-length") ?? 0);
	if (Number.isFinite(contentLength) && contentLength > maxBytes) {
		await resp.body?.cancel().catch(() => {});
		throw new ResponseBodyTooLargeError(maxBytes);
	}
	if (!resp.body) {
		const text = await resp.text();
		if (Buffer.byteLength(text, "utf8") > maxBytes) {
			throw new ResponseBodyTooLargeError(maxBytes);
		}
		return text;
	}
	const reader = resp.body.getReader();
	const decoder = new TextDecoder("utf-8");
	let totalBytes = 0;
	let out = "";
	try {
		while (true) {
			signal?.throwIfAborted();
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => {});
				throw new ResponseBodyTooLargeError(maxBytes);
			}
			out += decoder.decode(value, { stream: true });
		}
		out += decoder.decode();
		return out;
	} finally {
		reader.releaseLock();
	}
}

/** An undici Agent whose connections may only reach addresses `allowed`
 *  accepts (exported with the check injectable, for tests). */
export function createAddressCheckedAgent(
	allowed: (address: string) => boolean = isPublicAddress,
	connectorOptions: Parameters<typeof buildConnector>[0] = {},
): Agent {
	const baseLookup: LookupFunction =
		"lookup" in connectorOptions && typeof connectorOptions.lookup === "function"
			? connectorOptions.lookup
			: dns.lookup;
	const checkedLookup: LookupFunction = (hostname, opts, cb) => {
		const blockError = () => new BlockedAddressError(`refusing to connect to a private or local address (${hostname})`);
		baseLookup(hostname, opts, ((err: NodeJS.ErrnoException | null, addressOrList: string | dns.LookupAddress[], family?: number) => {
			if (err) {
				(cb as (e: Error) => void)(err);
				return;
			}
			if (Array.isArray(addressOrList)) {
				const permitted = addressOrList.filter((entry) => entry?.address && allowed(entry.address));
				if (permitted.length === 0) {
					(cb as (e: Error) => void)(blockError());
					return;
				}
				(cb as (e: null, list: dns.LookupAddress[]) => void)(null, permitted);
				return;
			}
			if (!addressOrList || !allowed(addressOrList)) {
				(cb as (e: Error) => void)(blockError());
				return;
			}
			(cb as (e: null, addr: string, fam: number) => void)(null, addressOrList, family ?? (addressOrList.includes(":") ? 6 : 4));
		}) as Parameters<LookupFunction>[2]);
	};
	// Optional connector settings let offline tests supply deterministic DNS and
	// a synthetic TLS CA. Production uses the standard connector with checkedLookup.
	const connect = buildConnector({ ...connectorOptions, lookup: checkedLookup });
	return new Agent({
		connect: (options, callback) => {
			const unbracketed = normalizeIpLiteral(options.hostname);
			if (isIP(unbracketed) !== 0 && !allowed(unbracketed)) {
				callback(new BlockedAddressError(`refusing to connect to a private or local address (${options.hostname})`), null);
				return;
			}
			connect(options, (error, socket) => {
				if (error || !socket) {
					callback(error ?? new Error("connection failed"), null);
					return;
				}
				const peer = socket.remoteAddress ?? "";
				// Defense-in-depth post-connect check when libuv populates remoteAddress
				// (Windows Node 24 autoSelectFamily sockets can report "" even after
				// checkedLookup/IP-literal validation succeeded).
				if (peer && !allowed(peer)) {
					socket.destroy();
					callback(new BlockedAddressError(`refusing to connect to a private or local address (${options.hostname})`), null);
					return;
				}
				callback(null, socket);
			});
		},
	});
}

const publicOnly = createAddressCheckedAgent();

/** Test seam — undefined in production. Tests that drive the research tools
 *  offline set a canned responder here (stubbing globalThis.fetch no longer
 *  reaches these tools, which use undici's own fetch). */
export const safeFetchOverride: { current?: (url: string, init: RequestInit) => Promise<Response> } = {};

export type BrowserFetchFallback = (url: string, options: { signal?: AbortSignal; timeoutMs?: number }) => Promise<Response | null>;

/** Test seam for deterministic 403/429 TLS-impersonation fallback unit tests. */
export const browserFetchFallbackOverride: { current?: BrowserFetchFallback } = {};

type PythonCandidate = { bin: string; prefixArgs: readonly string[] };
const PYTHON_CANDIDATES: readonly PythonCandidate[] =
	process.platform === "win32"
		? [
				{ bin: "python", prefixArgs: [] },
				{ bin: "py", prefixArgs: ["-3"] },
				{ bin: "python3", prefixArgs: [] },
			]
		: [
				{ bin: "python3", prefixArgs: [] },
				{ bin: "python", prefixArgs: [] },
			];

let resolvedPythonCandidate: PythonCandidate | null = null;

function execPythonOnce(
	candidate: PythonCandidate,
	script: string,
	args: string[],
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<{ code: number; stdout: string; stderr: string; notFound?: boolean }> {
	return new Promise((resolve) => {
		execFile(
			candidate.bin,
			[...candidate.prefixArgs, script, ...args],
			{ maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs, signal, encoding: "utf8", env: externalCliEnv(process.env), windowsHide: true },
			(error, stdout, stderr) => {
				if (!error) {
					resolve({ code: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
					return;
				}
				const err = error as NodeJS.ErrnoException & { status?: number };
				const notFound =
					err.code === "ENOENT" ||
					(process.platform === "win32" && /was not found; run without arguments to install from the Microsoft Store/i.test(String(stderr ?? "")));
				const code = typeof err.code === "number" ? err.code : typeof err.status === "number" ? err.status : 1;
				resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? error.message ?? ""), notFound });
			},
		);
	});
}

async function execBrowserFetch(
	script: string,
	args: string[],
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<{ code: number; stdout: string; stderr: string }> {
	const order = resolvedPythonCandidate
		? [resolvedPythonCandidate, ...PYTHON_CANDIDATES.filter((c) => c !== resolvedPythonCandidate)]
		: PYTHON_CANDIDATES;
	let last: { code: number; stdout: string; stderr: string } = { code: 1, stdout: "", stderr: "Python interpreter not found" };
	for (const candidate of order) {
		const res = await execPythonOnce(candidate, script, args, timeoutMs, signal);
		if (res.notFound) {
			if (resolvedPythonCandidate === candidate) resolvedPythonCandidate = null;
			last = res;
			continue;
		}
		resolvedPythonCandidate = candidate;
		return res;
	}
	return last;
}

/** Universal curl_cffi fallback invoked when a public GET returns HTTP 403 or 429. */
export async function runBrowserFetchFallback(
	url: string,
	options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Response | null> {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
	const timeoutMs = options.timeoutMs ?? 20_000;
	const script = path.join(PATHS.root, "scripts", "browser_fetch.py");
	const timeoutSecs = String(Math.max(1, Math.ceil(timeoutMs / 1000)));
	const { code, stdout, stderr } = await execBrowserFetch(
		script,
		[url, "--format", "html", "--max-chars", "0", "--json", "--timeout", timeoutSecs],
		timeoutMs,
		options.signal,
	);
	if (code === 2 || stderr.includes("refusing to connect to a private or local address")) {
		throw new BlockedAddressError(stderr.trim() || `refusing to connect to a private or local address (${parsed.hostname})`);
	}
	if (code !== 0 || !stdout.trim()) return null;
	try {
		const payload = JSON.parse(stdout) as { status?: unknown; url?: unknown; contentType?: unknown; body?: unknown };
		if (typeof payload.status !== "number" || payload.status < 200 || payload.status >= 300 || typeof payload.body !== "string") {
			return null;
		}
		const contentType = typeof payload.contentType === "string" && payload.contentType ? payload.contentType : "text/html; charset=utf-8";
		const res = new Response(payload.body, {
			status: payload.status,
			headers: { "content-type": contentType },
		});
		Object.defineProperty(res, "url", {
			value: typeof payload.url === "string" && payload.url ? payload.url : url,
			enumerable: true,
		});
		return res;
	} catch {
		return null;
	}
}

/** fetch() limited to public addresses. A refusal surfaces as its own
 *  message instead of undici's generic "fetch failed". */
export async function safeFetch(url: string, init: RequestInit = {}, dispatcher: Agent = publicOnly): Promise<Response> {
	if (safeFetchOverride.current) return safeFetchOverride.current(url, init);
	let resp: Response;
	try {
		resp = (await undiciFetch(url, { ...(init as object), dispatcher })) as unknown as Response;
	} catch (err) {
		const cause = (err as { cause?: unknown }).cause;
		if (cause instanceof BlockedAddressError) throw new Error(cause.message);
		throw err;
	}
	const method = (init.method ?? "GET").toUpperCase();
	const acceptHeader = new Headers(init.headers).get("accept") ?? "";
	const expectsBinary = /\bapplication\/(?:pdf|octet-stream)\b/i.test(acceptHeader);
	const canFallback =
		!expectsBinary &&
		(resp.status === 403 || resp.status === 429) &&
		method === "GET" &&
		(dispatcher === publicOnly || browserFetchFallbackOverride.current !== undefined) &&
		!init.signal?.aborted;
	if (!canFallback) return resp;

	try {
		const fallback = browserFetchFallbackOverride.current ?? runBrowserFetchFallback;
		const upgraded = await fallback(url, { signal: init.signal ?? undefined, timeoutMs: 20_000 });
		if (upgraded && upgraded.ok) {
			void resp.body?.cancel().catch(() => undefined);
			return upgraded;
		}
	} catch (err) {
		if (err instanceof BlockedAddressError) {
			void resp.body?.cancel().catch(() => undefined);
			throw new Error(err.message);
		}
	}
	return resp;
}
