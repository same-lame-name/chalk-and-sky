import type { PluginFrontendContext } from "learnharness-plugin-api";
import { FAMILIES, LANGUAGES, type Family } from "./contract.ts";
import { RenderService } from "./render.ts";

const FAMILY_SLOTS: Record<
  Family,
  {
    preset: "diagram" | "score";
    band: "compact" | "standard";
    sizing: "fixed-band" | "min-band";
    label: string;
    wrapperClassName: string;
    plateToggle?: boolean;
  }
> = {
  chemicalStructures: { preset: "diagram", band: "compact", sizing: "fixed-band", label: "Drawing molecule…", wrapperClassName: "rich-code-blocks rich-code-blocks--rendered", plateToggle: true },
  musicalNotation: { preset: "score", band: "compact", sizing: "min-band", label: "Notating score…", wrapperClassName: "rich-code-blocks rich-code-blocks--rendered", plateToggle: true },
  technicalDiagrams: { preset: "diagram", band: "standard", sizing: "fixed-band", label: "Sketching diagram…", wrapperClassName: "rich-code-blocks rich-code-blocks--rendered", plateToggle: true },
};

/**
 * Ruling O-1: Rich Code Blocks is ONE clean instrument toggle under Rooms & Extensions
 * (all 3 families — smiles, abc, tikz — register whenever the plugin is enabled, with no
 * redundant per-family sub-toggles in Settings).
 */
export async function activate(ctx: PluginFrontendContext): Promise<() => void> {
  const rendering = new RenderService();
  const renderers = new Map<Family, () => void>();
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    renderers.forEach(unregister => unregister());
    renderers.clear();
    rendering.dispose();
  };

  ctx.cleanup(dispose);

  if (!ctx.signal.aborted) {
    for (const family of FAMILIES) {
      renderers.set(
        family,
        ctx.registerCodeBlock({
          language: LANGUAGES[family],
          slot: FAMILY_SLOTS[family],
          mount: (container, block) => rendering.mount(container, block),
        }),
      );
    }
  }

  return dispose;
}
