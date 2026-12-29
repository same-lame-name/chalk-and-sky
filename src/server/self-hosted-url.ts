/**
 * Self-hosted endpoint SSRF policy & DNS-pinned fetch for user-configured local
 * or LAN inference/embedding servers (Ollama, LM Studio, vLLM, Tailscale).
 *
 * Unlike `safeFetch` (model-chosen public internet URLs), this policy ALLOWS
 * localhost, RFC1918 LANs, and CGNAT/Tailscale (`100.64.0.0/10`), while
 * strictly BLOCKING cloud instance metadata and link-local ranges:
 *   - 169.254.0.0/16 (AWS/GCP/Azure IMDSv1/v2 & IPv4 link-local)
 *   - 0.0.0.0/8 ("this network")
 *   - fe80::/10 (IPv6 link-local, zone-stripped)
 *   - fd00:ec2::254/128 (AWS IMDSv6)
 *   - ::/128, ::/96, ::ffff:0:0/96 (unspecified / deprecated mapped forms)
 *   - Hex & dotted IPv4-mapped IPv6 forms of any blocked IPv4 range
 */
import { BlockList, isIP } from "node:net";
import { fetch as undiciFetch, type Agent, type buildConnector } from "undici";
import {
	BlockedAddressError,
	createAddressCheckedAgent,
	extractMappedIpv4,
	normalizeIpLiteral,
} from "../agent/tools/safe-fetch.ts";

const BLOCKED_SELF_HOSTED = new BlockList();
BLOCKED_SELF_HOSTED.addSubnet("0.0.0.0", 8, "ipv4");
BLOCKED_SELF_HOSTED.addSubnet("169.254.0.0", 16, "ipv4");
BLOCKED_SELF_HOSTED.addSubnet("224.0.0.0", 4, "ipv4");
BLOCKED_SELF_HOSTED.addSubnet("240.0.0.0", 4, "ipv4");

BLOCKED_SELF_HOSTED.addSubnet("::", 128, "ipv6");
BLOCKED_SELF_HOSTED.addSubnet("::", 96, "ipv6");
BLOCKED_SELF_HOSTED.addSubnet("::ffff:0:0:0", 96, "ipv6");
BLOCKED_SELF_HOSTED.addSubnet("fe80::", 10, "ipv6");
BLOCKED_SELF_HOSTED.addSubnet("fec0::", 10, "ipv6");
BLOCKED_SELF_HOSTED.addSubnet("ff00::", 8, "ipv6");
BLOCKED_SELF_HOSTED.addAddress("fd00:ec2::254", "ipv6");

export class BlockedSelfHostedUrlError extends BlockedAddressError {
	constructor(message: string) {
		super(message);
		this.name = "BlockedSelfHostedUrlError";
	}
}

/** True when an IP is safe for a user-configured local/LAN/public endpoint. */
export function isAllowedSelfHostedAddress(address: string): boolean {
	const clean = normalizeIpLiteral(address);
	const mapped = extractMappedIpv4(clean);
	const ip = mapped ?? clean;
	const family = isIP(ip);
	if (family === 4) return !BLOCKED_SELF_HOSTED.check(ip, "ipv4");
	if (family === 6) return !BLOCKED_SELF_HOSTED.check(ip, "ipv6");
	return false;
}

/** Validate a user-configured endpoint URL syntactically + against literal blocked IPs. */
export function validateSelfHostedEndpointUrl(rawUrl: string): URL {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		throw new BlockedSelfHostedUrlError("Endpoint URL must be a valid http(s) URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new BlockedSelfHostedUrlError("Endpoint URL must use http:// or https://");
	}
	if (parsed.username || parsed.password) {
		throw new BlockedSelfHostedUrlError("Endpoint URL must not embed credentials");
	}
	const host = normalizeIpLiteral(parsed.hostname);
	if (isIP(host) !== 0 && !isAllowedSelfHostedAddress(host)) {
		throw new BlockedSelfHostedUrlError(`Endpoint address is blocked by metadata/link-local guard (${parsed.hostname})`);
	}
	return parsed;
}

/** Undici Agent that resolves DNS once, vets the target IP, and preserves Host + TLS SNI. */
export function createSelfHostedCheckedAgent(
	connectorOptions: Parameters<typeof buildConnector>[0] = {},
): Agent {
	return createAddressCheckedAgent(isAllowedSelfHostedAddress, connectorOptions);
}

const sharedSelfHostedAgent = createSelfHostedCheckedAgent();

/** Fetch a user-configured self-hosted endpoint with DNS-pinned IMDS/link-local protection. */
export async function selfHostedFetch(
	url: string,
	init: RequestInit = {},
	dispatcher: Agent = sharedSelfHostedAgent,
): Promise<Response> {
	const parsed = validateSelfHostedEndpointUrl(url);
	return undiciFetch(parsed.toString(), {
		...(init as Parameters<typeof undiciFetch>[1]),
		dispatcher,
		redirect: "manual",
	}) as unknown as Promise<Response>;
}
