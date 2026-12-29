const COPY_FEEDBACK_MS = 1_500;
const SVG_NS = "http://www.w3.org/2000/svg";

function createCopyIcon(doc: Document, copied: boolean): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (copied) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M20 6 9 17l-5-5");
    svg.append(path);
  } else {
    const rect = doc.createElementNS(SVG_NS, "rect");
    rect.setAttribute("width", "14");
    rect.setAttribute("height", "14");
    rect.setAttribute("x", "8");
    rect.setAttribute("y", "8");
    rect.setAttribute("rx", "2");
    rect.setAttribute("ry", "2");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2");
    svg.append(rect, path);
  }
  return svg;
}

export interface CopyButtonOptions {
  readonly className: string;
  readonly ariaLabel: string;
  readonly testId?: string;
  readonly readText: () => string;
  readonly signal: AbortSignal;
}

/**
 * Shared Lucide-matched clipboard copy icon button (Scope Rule: used by
 * `code-viewer.ts` and `result-view.ts`). Cleans up listeners and feedback
 * timers cleanly on dispose or signal abort.
 */
export function createCopyButton(
  doc: Document,
  options: CopyButtonOptions,
): { readonly element: HTMLButtonElement; dispose: () => void } {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = options.className;
  button.setAttribute("aria-label", options.ariaLabel);
  if (options.testId) button.setAttribute("data-testid", options.testId);
  button.setAttribute("data-session-find-exclude", "");
  button.append(createCopyIcon(doc, false));

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const setCopied = (copied: boolean) => {
    if (disposed) return;
    button.replaceChildren(createCopyIcon(doc, copied));
    button.setAttribute("aria-label", copied ? "Copied" : options.ariaLabel);
    button.dataset.copied = copied ? "true" : "false";
  };

  const onClick = () => {
    if (disposed || options.signal.aborted) return;
    const clipboard = doc.defaultView?.navigator?.clipboard;
    if (!clipboard?.writeText) return;
    void clipboard.writeText(options.readText()).then(() => {
      if (disposed) return;
      setCopied(true);
      clearTimeout(timer);
      timer = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    }).catch(() => {});
  };

  button.addEventListener("click", onClick);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    options.signal.removeEventListener("abort", dispose);
    button.removeEventListener("click", onClick);
  };

  if (options.signal.aborted) dispose();
  else options.signal.addEventListener("abort", dispose, { once: true });

  return { element: button, dispose };
}
