const SVG_NS = "http://www.w3.org/2000/svg";

let disclosureSeq = 0;
function nextDisclosureId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
  }
  return `${Date.now().toString(36)}-${(++disclosureSeq).toString(36)}`;
}

function createChevronIcon(doc: Document): SVGSVGElement {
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
  svg.classList.add("lh-coding-disclosure__chevron");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "m9 18 6-6-6-6");
  svg.append(path);
  return svg;
}

/** Calm hairline disclosure with a drawn Lucide-matched chevron and coarse touch-target parity. */
export function mountDisclosure(
  container: HTMLElement,
  kind: "test-output" | "model-solution",
  label: string,
  signal: AbortSignal,
  render: (body: HTMLElement) => void | (() => void),
  options?: { defaultOpen?: boolean },
): () => void {
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = `lh-coding-disclosure lh-coding-${kind}`;

  const button = doc.createElement("button");
  button.type = "button";
  button.className = "lh-coding-disclosure__toggle";
  button.setAttribute("aria-expanded", "false");

  const chevron = createChevronIcon(doc);
  const openLabel = `Hide ${label.toLowerCase()}`;
  const textSpan = doc.createElement("span");
  textSpan.className = "lh-coding-disclosure__label";
  textSpan.dataset.reserveLabel = openLabel;
  textSpan.textContent = label;
  button.append(chevron, textSpan);

  const body = doc.createElement("div");
  body.className = "lh-coding-disclosure__body";
  body.id = `lh-coding-${nextDisclosureId()}`;
  button.setAttribute("aria-controls", body.id);

  root.append(button);
  container.append(root);

  let open = false;
  let disposed = false;
  let contentCleanup: void | (() => void);

  const close = () => {
    open = false;
    root.dataset.open = "false";
    textSpan.textContent = label;
    button.setAttribute("aria-expanded", "false");
    const cleanup = contentCleanup;
    contentCleanup = undefined;
    try { cleanup?.(); }
    finally { body.replaceChildren(); body.remove(); }
  };

  const openNow = () => {
    if (disposed || signal.aborted || open) return;
    open = true;
    root.dataset.open = "true";
    textSpan.textContent = `Hide ${label.toLowerCase()}`;
    button.setAttribute("aria-expanded", "true");
    root.append(body);
    try {
      const cleanup = render(body);
      // A widget can synchronously abort its owning mount while rendering.
      if (disposed || !open) cleanup?.();
      else contentCleanup = cleanup;
    } catch (error) {
      close();
      throw error;
    }
  };

  const toggle = () => {
    if (disposed || signal.aborted) return;
    if (open) close();
    else openNow();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    button.removeEventListener("click", toggle);
    try { close(); }
    finally { root.remove(); }
  };

  button.addEventListener("click", toggle);
  if (signal.aborted) {
    dispose();
  } else {
    signal.addEventListener("abort", dispose, { once: true });
    if (options?.defaultOpen) openNow();
  }
  return dispose;
}
