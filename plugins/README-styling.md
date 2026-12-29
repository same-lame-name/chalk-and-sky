# Styling a plugin for the classroom

Plugins render into the host document (no iframe, no shadow root), and their stylesheet (`manifest.styles`) is linked into the page by `components/plugin-manager.ts`. So every host CSS variable below is available to plugin CSS, and it follows the learner's light (Chalk / Paper), ink, and 6-voice typography automatically. See `REVAMP-SPEC.md` §3 and `text-behaviour.md` for what each role means and how the board is laid out.

## Use these color roles

| Variable | Use it for |
|---|---|
| `--board` | the surface the plugin sits on |
| `--board-raised` | a patch or card on the board (one level only, never nested) |
| `--board-deep` | inputs, ledges, rails |
| `--chalk` | primary text (the teacher's voice) |
| `--chalk-soft` | secondary text |
| `--dust` | labels, asides, quiet text |
| `--dust-faint` | placeholders, key hints |
| `--line` / `--line-strong` | hairlines and borders / strong outlines, dashed paths |
| `--ink` / `--ink-wash` / `--on-ink` | **only** what the learner writes, chooses or marks, and their primary action / its 18% wash / text on an ink fill |
| `--tick` / `--miss` / `--caution` | the teacher's marks only: right / not yet / careful. Never decorative |

## Use these 6 typography voices & shaping tokens

| Variable | Compatibility Alias | Use it for |
|---|---|---|
| `--font-teacher` | `--font-prose` | Teacher board prose, prompts, options, explanations (Source Serif 4 by default) |
| `--font-title` | `--font-title` | Room/section titles and markdown headings |
| `--font-student` | — | Learner-authored text, answers, thinking traces (always paired with `--ink`) |
| `--font-aside` | — | Whispers, framing lines, quiet editorial notes (always italic `--dust`) |
| `--font-code` | `--font-mono` | Code editors, inline/fenced code, clocks, ratings, tabular numerals (JetBrains Mono by default) |
| `--font-ui` | `--font-sans` | Interface chrome, tabs, buttons, metadata (Source Sans 3 by default; fixed Operate scale) |

Shaping & scale tokens:
- `--lh-prose-size` (`12–24px`, default `18px`), `--lh-prose-leading`, `--lh-prose-tracking`
- `--lh-heading-weight` (default `600`), `--lh-bold-weight` (default `650`)
- `--lh-code-ligatures` (`normal` by default) + `--lh-code-features` (`"calt" 1, "liga" 1`) — opt code editors and `<pre>/<code>` into both so user ligature settings apply consistently.
- `--lh-prose-ligatures` (`normal` by default) + `--lh-prose-features`
- Always add `font-variant-numeric: tabular-nums` on clocks, ratings, deltas, and counters.

## The marks

Draw the teacher's marks as strokes, not icons or emoji. The path data is in `components/teacher-mark-paths.ts` (plain TS, safe to copy into a plugin; keep a comment naming the source). Strokes: `fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke`, coloured with `--tick` / `--miss` / `--caution` / `--ink`. Always pair a mark with a word (visible or screen-reader text).

## Old names (still work, don't use in new CSS)

| Old | Use instead |
|---|---|
| `--lh-accent`, `--primary` (as an accent) | `--ink` |
| `--card` | `--board-raised` |
| `--background` | `--board` |
| `--foreground` | `--chalk` |
| `--muted-foreground` | `--dust` |
| `--border` | `--line` |
| `--lh-success` / `--lh-error` / `--lh-warning` | `--tick` / `--miss` / `--caution` (marks only) |

These variables are formalized in Plugin API v1 (`src/core/plugin-ui.ts`: `PLUGIN_THEME_ROLE_TOKENS`, `PLUGIN_TYPOGRAPHY_TOKENS`, `PLUGIN_PLATE_TONES`). Exhibit plugins that support opposite-light plates can opt into `plateToggle: true` and style against `[data-plate-tone="paper"]` / `[data-plate-tone="chalk"]` alongside `--exhibit-canvas`, `--exhibit-paper-plate`, and `--exhibit-chalk-plate`.
