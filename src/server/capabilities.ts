/**
 * Dual-use live capability probe (`GET /api/capabilities`, ADR-007).
 *
 * Computes fresh, non-cached truth for Vision, Web Search, Semantic Embeddings,
 * and Plugins in parallel so UI toggles never point at silently unconfigured
 * capabilities and backend workers degrade honestly when keys are removed.
 */
import type {
	AppCapabilities,
	EmbeddingStatus,
	PluginCapabilityInfo,
	VisionCapabilityStatus,
} from "../core/capabilities.ts";
import { modelCatalog, catalogSlots } from "./model-catalog.ts";
import { getPluginHost } from "./plugins.ts";
import { searchStatus } from "./search.ts";

export type EmbeddingsCapabilityProbe = () => EmbeddingStatus | Promise<EmbeddingStatus>;

const DEFAULT_EMBEDDINGS_STATUS: EmbeddingStatus = Object.freeze({
	enabled: false,
	available: false,
	provider: null,
	model: null,
	dims: null,
	reason: "Semantic search embeddings are disabled (Porter FTS5 active).",
	staleCount: 0,
	indexedCounts: Object.freeze({}),
});

const PROBE_SYM = Symbol.for("lh.capabilities.embeddingsProbe");
type ProbeHolder = { [PROBE_SYM]?: EmbeddingsCapabilityProbe };

function getRegisteredEmbeddingsProbe(): EmbeddingsCapabilityProbe {
	const holder = globalThis as unknown as ProbeHolder;
	return holder[PROBE_SYM] ?? (() => DEFAULT_EMBEDDINGS_STATUS);
}

/** Register the live embeddings capability probe (anchored on globalThis across Next route chunks). */
export function registerEmbeddingsCapabilityProbe(probe: EmbeddingsCapabilityProbe): void {
	(globalThis as unknown as ProbeHolder)[PROBE_SYM] = probe;
}

export function probeVisionCapability(): VisionCapabilityStatus {
	try {
		const slots = catalogSlots();
		const catalog = modelCatalog();
		const activePins = [slots.vision, slots.strong, slots.cheap].filter(
			(p): p is NonNullable<typeof p> => Boolean(p?.model),
		);
		if (activePins.length === 0) {
			return { available: false, reason: "No model slot is configured." };
		}
		for (const pin of activePins) {
			const providerEntry = catalog.providers.find((p) => p.id === pin.model.provider);
			if (!providerEntry?.keyPresent) continue;
			const modelEntry = catalog.models.find((m) => m.provider === pin.model.provider && m.id === pin.model.id);
			if (modelEntry?.input?.includes("image")) {
				return {
					available: true,
					reason: `${pin.model.provider}:${pin.model.id} supports image input.`,
				};
			}
		}
		return {
			available: false,
			reason: "Configured model slots do not advertise image input.",
		};
	} catch {
		return { available: false, reason: "Could not inspect model vision capabilities." };
	}
}

async function probePluginsCapability(): Promise<Record<string, PluginCapabilityInfo>> {
	const out: Record<string, PluginCapabilityInfo> = {};
	try {
		const host = await getPluginHost();
		for (const plugin of host.list()) {
			const category = plugin.manifest?.category;
			out[plugin.id] = {
				enabled: plugin.enabled,
				status: plugin.status,
				...(category ? { category } : {}),
			};
		}
	} catch {
		// Plugin host unavailable — return empty map honestly rather than crashing probe.
	}
	return out;
}

export async function probeAppCapabilities(): Promise<AppCapabilities> {
	const [vision, search, embeddings, plugins] = await Promise.all([
		Promise.resolve(probeVisionCapability()),
		Promise.resolve(searchStatus()),
		Promise.resolve().then(() => getRegisteredEmbeddingsProbe()()),
		probePluginsCapability(),
	]);
	return { vision, search, embeddings, plugins };
}
