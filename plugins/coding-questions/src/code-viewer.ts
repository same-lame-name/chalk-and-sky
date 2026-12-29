import { highlightTree } from "@lezer/highlight";
import type { Parser } from "@lezer/common";
import { normalizeLineEndings, type CodingPayload } from "./contract.ts";
import { createCopyButton } from "./copy-button.ts";
import { codeHighlighter } from "./highlight.ts";
import { findLanguage, getCachedParser, loadLanguageParser } from "./languages.ts";

/** Above 100 KB, render plain text immediately so huge pastes never block the main thread. */
export const MAX_HIGHLIGHT_CHARS = 100_000;

function hasActiveSelectionInside(doc: Document, element: HTMLElement): boolean {
  const selection = doc.defaultView?.getSelection?.();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  try {
    return selection.containsNode(element, true);
  } catch {
    return false;
  }
}

interface TokenSegment {
  readonly text: string;
  readonly className: string;
}

/**
 * Pure single-pass tokenizer splitting `code` into per-line token runs using
 * Lezer `highlightTree`. Never uses `innerHTML`; handles multi-line tokens cleanly.
 */
export function highlightLines(code: string, parser: Parser | null): TokenSegment[][] {
  if (!parser || code.length === 0 || code.length > MAX_HIGHLIGHT_CHARS) {
    return code.split("\n").map(line => (line ? [{ text: line, className: "" }] : []));
  }

  const lines: TokenSegment[][] = [[]];
  const pushSpan = (raw: string, className: string) => {
    if (!raw) return;
    const parts = raw.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      const segment = parts[i]!;
      if (segment) lines[lines.length - 1]!.push({ text: segment, className });
    }
  };

  let cursor = 0;
  const tree = parser.parse(code);
  highlightTree(tree, codeHighlighter, (from, to, classes) => {
    if (from > cursor) pushSpan(code.slice(cursor, from), "");
    if (to > from) pushSpan(code.slice(from, to), classes);
    cursor = Math.max(cursor, to);
  });
  if (cursor < code.length) pushSpan(code.slice(cursor), "");

  return lines;
}

function renderLinesInto(doc: Document, target: HTMLElement, lines: readonly (readonly TokenSegment[])[]): void {
  const fragment = doc.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const ln = doc.createElement("span");
    ln.className = "lh-coding-viewer__ln";
    ln.setAttribute("aria-hidden", "true");
    ln.setAttribute("data-session-find-exclude", "");
    ln.textContent = String(i + 1);

    const codeCell = doc.createElement("span");
    codeCell.className = "lh-coding-viewer__line";
    const segments = lines[i]!;
    for (const seg of segments) {
      if (seg.className) {
        const span = doc.createElement("span");
        span.className = seg.className;
        span.textContent = seg.text;
        codeCell.append(span);
      } else {
        codeCell.append(doc.createTextNode(seg.text));
      }
    }
    fragment.append(ln, codeCell);
  }
  target.replaceChildren(fragment);
}

/**
 * Pure static Lezer-highlighted HTML code viewer for settled/read-only cards.
 * Zero live CodeMirror EditorView instances in transcript history.
 */
export function mountCodeViewer(
  container: HTMLElement,
  props: {
    readonly input: { payload: Pick<CodingPayload, "language"> };
    readonly signal: AbortSignal;
    readonly answer: string;
  },
): () => void {
  if (props.signal.aborted) return () => {};
  const doc = container.ownerDocument;
  const normalized = normalizeLineEndings(props.answer);
  const language = props.input.payload.language;

  const frame = doc.createElement("div");
  frame.className = "lh-coding-viewer";
  frame.dataset.language = language;

  const header = doc.createElement("div");
  header.className = "lh-coding-viewer__header";
  header.setAttribute("data-session-find-exclude", "");

  const langLabel = doc.createElement("span");
  langLabel.className = "lh-coding-viewer__lang";
  langLabel.textContent = language;

  const copyButton = createCopyButton(doc, {
    className: "lh-coding-viewer__copy",
    ariaLabel: "Copy code",
    testId: "coding-copy-button",
    readText: () => normalized,
    signal: props.signal,
  });

  header.append(langLabel, copyButton.element);

  const pre = doc.createElement("pre");
  pre.className = "lh-coding-viewer__pre";
  pre.setAttribute("dir", "ltr");
  pre.setAttribute("tabindex", "0");
  pre.setAttribute("aria-label", "Submitted code");

  const codeEl = doc.createElement("code");
  codeEl.className = "lh-coding-viewer__code";

  pre.append(codeEl);
  frame.append(header, pre);
  container.append(frame);

  let disposed = false;

  // Frame-0 render: synchronous highlight when cached, else instant plain text (0 CLS).
  const cachedParser = normalized.length <= MAX_HIGHLIGHT_CHARS ? getCachedParser(language) : null;
  renderLinesInto(doc, codeEl, highlightLines(normalized, cachedParser));

  // Cold-load async upgrade: highlight in place only if still mounted and user isn't selecting text.
  if (!cachedParser && normalized.length <= MAX_HIGHLIGHT_CHARS && findLanguage(language)) {
    void loadLanguageParser(language).then(parser => {
      if (disposed || props.signal.aborted || !parser) return;
      if (hasActiveSelectionInside(doc, codeEl)) return;
      renderLinesInto(doc, codeEl, highlightLines(normalized, parser));
    });
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    props.signal.removeEventListener("abort", dispose);
    copyButton.dispose();
    frame.remove();
  };

  if (props.signal.aborted) dispose();
  else props.signal.addEventListener("abort", dispose, { once: true });

  return dispose;
}
