import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { standardKeymap, history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent, redo } from "@codemirror/commands";
import { bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import type {
  PluginQuestionAnswerState,
  PluginQuestionEditorHandle,
  PluginQuestionEditorProps,
  PluginProblemEditorHandle,
  PluginProblemEditorProps,
} from "learnharness-plugin-api";
import { isReady, normalizeLineEndings, type CodingPayload, type CodingQuestionPayload } from "./contract.ts";
import { supportsSyntaxDiagnostics, syntaxDiagnosticsExtension } from "./diagnostics.ts";
import { codeHighlighter } from "./highlight.ts";
import { findLanguage } from "./languages.ts";
import { mountCodeViewer } from "./code-viewer.ts";

export { findLanguage };

function codeFromAnswer(answer: PluginQuestionAnswerState): string {
  if (answer.status === "empty") return "";
  if (typeof answer.value !== "string") throw new Error("Coding answers must be strings.");
  return normalizeLineEndings(answer.value);
}

/** Return true when clipboard contains image data with no plain text so CM6 lets host drop/paste stage it. */
function isImageOnlyPaste(event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  if (data.getData("text/plain")) return false;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) return true;
  }
  return false;
}

const classroomEditorTheme = EditorView.theme({
  "&.cm-editor": {
    backgroundColor: "transparent",
    color: "inherit",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-content": {
    caretColor: "var(--ink, #5b6cf0)",
  },
  ".cm-content ::selection": {
    backgroundColor: "transparent",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--ink, #5b6cf0)",
  },
  ".cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--ink, #5b6cf0) 16%, transparent)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--ink, #5b6cf0) 28%, transparent)",
  },
});

/** Every editor is owned by one host mount; no global editor or plugin draft store. */
function createCodeView(container: HTMLElement, language: string, code: string, active: boolean, onChange?: (code: string) => void) {
  const doc = container.ownerDocument;
  const frame = doc.createElement("div");
  frame.className = "lh-coding-question";
  const header = doc.createElement("div");
  header.className = "lh-coding-question__header";
  const label = doc.createElement("span");
  label.textContent = language;
  const status = doc.createElement("span");
  status.setAttribute("role", "status");
  header.append(label, status);
  frame.append(header);
  container.append(frame);

  let disposed = false;
  let applyingControlledUpdate = false;
  const editable = new Compartment();
  const languageSupport = new Compartment();
  // Shift-Tab is handled directly inside CM6 (`indentLess`) so dedent works cleanly with zero SDK edits.
  const reservedKeys = new Set(["Tab", "Enter", "Shift-Enter", "Mod-Enter", "Escape"]);
  const view = new EditorView({
    parent: frame,
    state: EditorState.create({
      doc: normalizeLineEndings(code),
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        classroomEditorTheme,
        bracketMatching(),
        EditorState.tabSize.of(4),
        indentUnit.of("    "),
        syntaxHighlighting(codeHighlighter),
        EditorView.contentAttributes.of({ "aria-label": onChange ? "Code answer" : "Submitted code" }),
        editable.of([EditorState.readOnly.of(!active), EditorView.editable.of(active)]),
        languageSupport.of([]),
        keymap.of([
          { key: "Shift-Tab", run: indentLess },
          { key: "Mod-Shift-z", run: redo, preventDefault: true },
          ...standardKeymap.filter(binding => ![binding.key, binding.mac, binding.win, binding.linux].some(key => key !== undefined && reservedKeys.has(key))),
          ...historyKeymap.filter(binding => ![binding.key, binding.mac, binding.win, binding.linux].some(key => key !== undefined && reservedKeys.has(key))),
        ]),
        EditorView.domEventHandlers({
          paste(event) {
            // Let image-only clipboard pastes bubble untouched to the host AttachmentTray.
            return isImageOnlyPaste(event);
          },
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !disposed && !applyingControlledUpdate && onChange) onChange(update.state.doc.toString());
        }),
      ],
    }),
  });

  // Tuck/h-0 -> expand transitions from 0 width or 0 height to visible; re-measure gutters & viewport cleanly.
  const initialRect = frame.getBoundingClientRect();
  let lastWidth = initialRect.width;
  let lastHeight = initialRect.height;
  const resizeObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(entries => {
        if (disposed) return;
        const rect = entries[0]?.contentRect ?? frame.getBoundingClientRect();
        const width = rect.width;
        const height = rect.height;
        const wasHidden = lastWidth === 0 || lastHeight === 0;
        const isVisible = width > 0 && height > 0;
        if (wasHidden && isVisible) view.requestMeasure();
        lastWidth = width;
        lastHeight = height;
      })
    : null;
  resizeObserver?.observe(frame);

  const curated = findLanguage(language);
  if (!curated) status.textContent = "Plain text";
  else {
    // Silent syntax upgrade: crisp monospace paints immediately on frame 0 with zero header flicker.
    void curated.load().then(support => {
      if (disposed) return;
      // Install ONLY `support.language` (parser + highlighting), never tag-insertion or completion extras.
      view.dispatch({
        effects: languageSupport.reconfigure([
          support.language,
          ...(onChange && supportsSyntaxDiagnostics(curated.name) ? [syntaxDiagnosticsExtension()] : []),
        ]),
      });
    }).catch(() => {
      if (!disposed) status.textContent = "Plain text";
    });
  }

  return {
    view,
    update(nextRawCode: string, nextActive: boolean) {
      if (disposed) return;
      const nextCode = normalizeLineEndings(nextRawCode);
      const codeChanged = view.state.doc.toString() !== nextCode;
      const activeChanged = active !== nextActive;
      const becameActive = !active && nextActive;
      if (!codeChanged && !activeChanged) return;
      applyingControlledUpdate = true;
      try {
        view.dispatch({
          ...(codeChanged ? { changes: { from: 0, to: view.state.doc.length, insert: nextCode } } : {}),
          ...(activeChanged ? { effects: editable.reconfigure([EditorState.readOnly.of(!nextActive), EditorView.editable.of(nextActive)]) } : {}),
        });
        active = nextActive;
      } finally { applyingControlledUpdate = false; }
      if (becameActive) view.requestMeasure();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resizeObserver?.disconnect();
      view.destroy();
      frame.remove();
    },
  };
}

type CodeEditorProps = Pick<PluginQuestionEditorProps, "answer" | "active" | "signal" | "onChange"> & {
  readonly input: { payload: Pick<CodingPayload, "language" | "starterCode"> };
};

function mountCodeEditor(
  container: HTMLElement,
  props: CodeEditorProps,
  options?: { requireEditFromStarter?: boolean },
): PluginQuestionEditorHandle {
  let disposed = false;
  let active = props.active;
  const normalizedStarter = normalizeLineEndings(props.input.payload.starterCode ?? "");
  const codeForState = (state: PluginQuestionAnswerState): string =>
    state.status === "empty" ? normalizedStarter : codeFromAnswer(state);
  const initialCode = codeForState(props.answer);
  const isUntouchedStarter = (code: string) =>
    Boolean(options?.requireEditFromStarter && normalizedStarter.length > 0 && code === normalizedStarter);
  const publish = (code: string) => {
    if (!disposed && !props.signal.aborted) {
      props.onChange({ status: isReady(code) && !isUntouchedStarter(code) ? "ready" : "unready", value: code });
    }
  };
  const editor = createCodeView(container, props.input.payload.language, initialCode, active, code => {
    if (active) publish(code);
  });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    props.signal.removeEventListener("abort", dispose);
    editor.dispose();
  };
  if (props.signal.aborted) dispose();
  else {
    props.signal.addEventListener("abort", dispose, { once: true });
    publish(initialCode);
  }
  return {
    update(next) {
      if (disposed) return;
      active = next.active;
      // Preserve starterCode when host state is still `"empty"`; explicit learner clears arrive as `"unready"` with `value: ""`.
      editor.update(codeForState(next.answer), active);
    },
    focus() { if (!disposed && active) editor.view.focus(); },
    handleKeyDown(key) {
      if (disposed || !active || props.signal.aborted) return "pass";
      if (key === "Tab") { indentMore(editor.view); return "handled"; }
      if (key === "Enter" || key === "Shift+Enter") { insertNewlineAndIndent(editor.view); return "handled"; }
      return "pass";
    },
    dispose,
  };
}

export function mountAnswerEditor(container: HTMLElement, props: PluginQuestionEditorProps<CodingQuestionPayload>): PluginQuestionEditorHandle {
  return mountCodeEditor(container, props);
}

/** Adapt only the public controlled-state vocabulary; no fabricated question identity. */
export function mountSubmissionEditor(container: HTMLElement, props: PluginProblemEditorProps<CodingPayload>): PluginProblemEditorHandle {
  const handle = mountCodeEditor(
    container,
    {
      input: props.input, signal: props.signal, active: props.active,
      answer: props.submission, onChange: props.onChange,
    },
    { requireEditFromStarter: true },
  );
  return {
    ...handle,
    update(next) { handle.update({ answer: next.submission, active: next.active }); },
  };
}

/** Settled/read-only code uses the pure static Lezer viewer (0 live CodeMirror instances in history). */
export const mountAnswered = mountCodeViewer;
