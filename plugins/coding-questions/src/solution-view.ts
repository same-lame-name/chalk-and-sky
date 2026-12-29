import type { PluginFrontendContext } from "learnharness-plugin-api";
import { mountDisclosure } from "./disclosure.ts";

/** Historical questions without a model solution are never backfilled. */
export function mountModelSolution(container: HTMLElement, ui: Pick<PluginFrontendContext["ui"], "mountMarkdown">, value: unknown, signal: AbortSignal): () => void {
  if (typeof value !== "string" || !/\S/.test(value)) return () => {};
  return mountDisclosure(container, "model-solution", "Model solution", signal, body => {
    const prose = body.ownerDocument.createElement("div");
    prose.className = "lh-drawer-prose lh-coding-solution__prose";
    body.append(prose);
    const markdown = ui.mountMarkdown(prose, { text: value }, { signal });
    return () => {
      try { markdown.dispose(); }
      finally { prose.remove(); }
    };
  });
}
