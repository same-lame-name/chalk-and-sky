import { tagHighlighter, tags as t } from "@lezer/highlight";

/**
 * Single shared syntax highlighter consumed by BOTH live CodeMirror 6 editors
 * (`syntaxHighlighting(codeHighlighter)`) and settled static Lezer HTML cards
 * (`highlightTree(tree, codeHighlighter, ...)`).
 *
 * All token classes bind directly to `--cq-tok-*` CSS custom properties in
 * `styles.css`, overridden automatically under `html.light` for 0 ms Chalk <->
 * Paper re-theming with zero MutationObservers.
 */
export const codeHighlighter = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "cq-tok-comment" },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.modifier,
      t.self,
    ],
    class: "cq-tok-keyword",
  },
  { tag: [t.string, t.special(t.string), t.character, t.regexp], class: "cq-tok-string" },
  {
    tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.constant(t.variableName)],
    class: "cq-tok-number",
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.standard(t.variableName),
      t.labelName,
    ],
    class: "cq-tok-function",
  },
  {
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.tagName,
      t.macroName,
      t.attributeName,
      t.special(t.variableName),
    ],
    class: "cq-tok-type",
  },
  {
    tag: [
      t.operator,
      t.punctuation,
      t.separator,
      t.bracket,
      t.angleBracket,
      t.squareBracket,
      t.paren,
      t.brace,
      t.derefOperator,
    ],
    class: "cq-tok-operator",
  },
  { tag: t.invalid, class: "cq-tok-invalid" },
]);
