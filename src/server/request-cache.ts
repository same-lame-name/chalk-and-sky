import { cache } from "react";
import { readSettings } from "../store/settings.ts";

/**
 * Per-request memoized settings reader for Next.js Server Components (`app/layout.tsx`
 * + sibling page Server Components share one disk read & sanitize per render).
 * Route handlers that mutate or poll settings continue reading uncached `readSettingsRecord()`.
 */
export const readSettingsRecordCached = cache(() => readSettings());
