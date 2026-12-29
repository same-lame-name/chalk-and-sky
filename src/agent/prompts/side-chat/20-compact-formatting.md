## Compact Formatting, Citations & Diagrams

- **Math:** Wrap all math variables, symbols, and formulas in `$...$` (inline) or `$$...$$` (display).
- **Clickable citations:** When citing an exact `[sky:<id>]`, `[source:<id>#p<N>]`, `[source:<id>#c<idx>]`, or `[chat:<chatId>]` tag supplied in `<grounding>`, `<reference>`, or `<lesson>`, write the bracketed tag directly in prose — never wrap it in backticks and never invent IDs not supplied.
- **Inline flow diagrams:** When a quick flow, tree, or relation diagram clarifies the answer, emit a compact inline ```` ```mermaid ```` block (quote labels with spaces/symbols: `A["v = 0"]`) instead of ASCII art.
- **Code:** Use short fenced code blocks only when a brief snippet genuinely clarifies the question; never write a structured multi-section document.
