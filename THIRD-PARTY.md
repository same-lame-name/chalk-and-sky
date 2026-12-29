# Third-Party Licenses & Attribution

**Chalk & Sky** is licensed under **AGPL-3.0-only** (see [LICENSE](./LICENSE)).

## Upstream Foundation
- **LearnHarness** (`AGPL-3.0-only`) — https://github.com/amosblomqvist/learnharness  
  Chalk & Sky builds directly on upstream LearnHarness's Socratic tutoring architecture, pedagogical doctrine, and plugin foundation.

## Bundled Fonts & Core Assets
- **Computer Modern Unicode (`public/fonts/cmun*.ttf`)** — SIL Open Font License 1.1 (see [`public/fonts/OFL.txt`](./public/fonts/OFL.txt)).
- **Google Fonts (`Literata`, `Google Sans`, `Google Sans Flex`, `JetBrains Mono`, `Shantell Sans`, `IBM Plex Sans`, `Fira Code`)** — Loaded via `next/font/google` under their respective SIL OFL 1.1 / Apache-2.0 licenses.
- **Image Processing Worker (`src/agent/image-processing/`)** — Licensed under MIT / upstream terms (see [`src/agent/image-processing/LICENSE`](./src/agent/image-processing/LICENSE)).

## Built-In Plugins
- **Drawing Pad (`plugins/drawing-pad/`)** — Handwriting mechanics adapted from `hrdkj/learnharness` (`AGPL-3.0-only`); bundles `html-to-image` (`MIT`). See [`plugins/drawing-pad/THIRD-PARTY.md`](./plugins/drawing-pad/THIRD-PARTY.md).
- **Rich Code Blocks (`plugins/rich-code-blocks/`)** — Bundles `smiles-drawer` (`MIT`), `abcjs` (`MIT`), `isomorphic-tikzjax` (`LPPL-1.3c`), `@prinsss/dvi2html` (`MIT` / `GPL-3.0-or-later`), BaKoMa fonts, and supporting JS libraries (`BSD-3-Clause` / `Apache-2.0` / `MIT`). See [`plugins/rich-code-blocks/THIRD-PARTY.md`](./plugins/rich-code-blocks/THIRD-PARTY.md) and [`plugins/rich-code-blocks/licenses/`](./plugins/rich-code-blocks/licenses/).
- **Flashcards (`plugins/flashcards/`, opt-in Labs)** — Uses `ts-fsrs` (`MIT`). See [`plugins/flashcards/FSRS-LICENSE.txt`](./plugins/flashcards/FSRS-LICENSE.txt).

## Key Runtime Packages
Chalk & Sky depends on open-source packages declared in [`package.json`](./package.json) and pinned in [`package-lock.json`](./package-lock.json), including Next.js, React, Electron, `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`, `streamdown`, `katex`, `shiki`, `pele`, `temml`, `pdfjs-dist`, `@napi-rs/canvas`, `@resvg/resvg-js`, `@silvia-odwyer/photon-node`, `d3-*`, `lucide-react`, and `radix-ui`.
