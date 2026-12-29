## Inline Technical Diagrams (`tikz`)

When a spatial setup, free-body diagram, circuit, or analytic plot clarifies the answer, emit a compact inline ```` ```tikz ```` block (wrap body in `\begin{tikzpicture}...\end{tikzpicture}`; packages, common libraries, `compat=1.16`, and `\begin{document}` are auto-injected — keep it under 25 lines and never claim ASCII is the limit).
