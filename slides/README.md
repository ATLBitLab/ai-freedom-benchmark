# slides

The talk deck for the AI Freedom Benchmark, as a static web app next to `web/`. Next.js with
`output: "export"`, no server.

```sh
cd web && npm ci && cd ../slides   # slides imports web/'s components, CSS and data loaders
npm ci
npm run dev        # http://localhost:3100
npm test           # deck parser (node --test)
npm run typecheck
npm run build      # static deck in slides/out/
```

## Presenting

Open the deck, press **F** for fullscreen. **→ / Space / PgDn / Enter** go forward (clickers send these),
**← / PgUp / Backspace** go back, **Home / End** jump. Click or tap the right of the slide to go forward,
the left fifth to go back; swipe on touch screens. The URL hash (`#/3`, `#/3.1` after a redaction step)
keeps your place on reload.

Press **S** (or the button bottom right) to open the presenter window: current slide, the next click,
speaker notes and a timer. The two windows stay in sync through `BroadcastChannel`, so either one can
drive.

## Writing slides

Everything is in `deck.md` (until it exists, the build uses the sample `example.md`); the engine doesn't change for new content. `lib/parse.ts` has the format at
the top. In short:

```md
---
layout: statement        # default | title | statement | bullets | chart | stat | section | closing
kicker: The problem
redact: censor           # lift (default when a slide has [[...]]) | censor | none
---
# Headline with [[redacted words]] and a live {{score:deepseek-v4.1-flash-1017:zh-Hans}}

A supporting line.

Notes:
Speaker notes.
```

- `[[text]]` uses the site's `Redact`. On a slide it becomes one extra click: `lift` removes the bar,
  `censor` drops it over the words. Same `.redact::after` transform and 0.55s curve as the site;
  `prefers-reduced-motion` jumps to the end state.
- `{{key}}` is a number or name read from `results/` at build time through `web/lib/data.ts`, so the
  deck follows new runs with no edits. An unknown key fails the build. `/facts/` lists every key with
  its value and source.
- ```` ```chart ```` with `models:` and `langs:` draws the site's ink-only `lang-bars`.
- `layout: stats`: bullets written `**53M** | label` become 3–4 big numbers; a paragraph starting
  `Source:` becomes the small source line under them.
- `layout: quote`: a `> quote`, a line starting `—` for the attribution, then body text.
- `image: file.jpg` (+ `credit:`, `alt:`) on any slide puts a picture from `slides/public/` beside the
  text; `class: full` makes it full-bleed (`class: full contain` shows the whole picture on ink instead of cropping). `layout: image` without `image:` shows a dashed placeholder
  with the `alt:` text. An image slide may have no body at all: then there is no text panel, only the picture and its credit. A missing file fails the build.
- Content that's too tall or wide for the 1920×1080 canvas is zoomed down to fit, never up.

## Shared, not forked

`tsconfig.json` maps `@/*` to `../web/*`, and `app/layout.tsx` imports `web/app/globals.css`. Tokens,
`Redact`, `Wordmark` and the data loaders come from the site; `app/slides.css` only adds the canvas
and slide-scale type (see `web/DESIGN.md` §10). `AFB_DECK=<file>` builds another deck file.
