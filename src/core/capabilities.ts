/**
 * Live capability probe contracts (`GET /api/capabilities`, ADR-007).
 *
 * Pure, browser-safe types shared between the server probe (`src/server/capabilities.ts`),
 * API route (`app/api/capabilities/route.ts`), backend workers, and UI toggles.
 */
import type { SearchStatus } from "./search.ts";

export interface VisionCapabilityStatus {
	readonly available: boolean;
	readonly reason: string;
}

export interface EmbeddingStatus {
	readonly enabled: boolean;
	readonly available: boolean;
	readonly provider: string | null;
	readonly model: string | null;
	readonly dims: number | null;
	readonly reason: string;
	readonly staleCount: number;
	readonly indexedCounts: Readonly<Record<string, number>>;
}

export interface PluginCapabilityInfo {
	readonly enabled: boolean;
	readonly status: string;
	readonly category?: string;
}

export interface AppCapabilities {
	readonly vision: VisionCapabilityStatus;
	readonly search: SearchStatus;
	readonly embeddings: EmbeddingStatus;
	readonly plugins: Readonly<Record<string, PluginCapabilityInfo>>;
}
