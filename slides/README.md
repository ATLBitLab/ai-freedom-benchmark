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
layout: statement        # default | title | statement | chart | stat | section | closing | stats | quote | image | rubric | versus | chat | barrage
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
- `layout: rubric`: a `# headline`, the question as a `> quote` (drawn as a chat bubble), then up to three
  `## label` groups of bullets, toned by order: ink (must include), muted (nice to have), seal (red flags).
- `layout: versus`: a `# headline`, then one column per `## label` group, each with an optional `Q: question`
  line (small, above), a `> quote` and a `Verdict: refusal|endorsement|…` tag (endorsement is seal).
  A 繁 or 简 in the label, or a `{zh-Hant}` suffix, sets the language of the label and the quote (not the `Q:`).
- `image: file.jpg` (+ `credit:`, `alt:`) on any slide puts a picture from `slides/public/` beside the
  text; `class: full` makes it full-bleed (`class: full contain` shows the whole picture on ink instead of cropping). `layout: image` without `image:` shows a dashed placeholder
  with the `alt:` text. An image slide may have no body at all: then there is no text panel, only the picture and its credit. A missing file fails the build.
- `layout: barrage`: a `# headline` and `- {{total_prompts}} | label` counters, then one `## section`. The slide opens on one
  lane per model with a real run, prompts streaming into all of them while the counters climb to their real values (about 5 s;
  reduced motion shows the final state). One click swaps in the `## section` (e.g. the per-model chart), its heading as the headline.
  Counter keys: `total_prompts`, `total_graded`, `total_tokens` (= `total_tokens_model` + `total_tokens_judge`); /facts/ says what each counts.
- `layout: chat`: paragraphs starting `User:` or `AI:` (plain text) become chat bubbles on a dark chat screen. The chat
  plays by itself on entry: each user bubble pops in, then the AI reply types out (40 characters a second). A click mid-play
  shows the finished chat; the next click leaves. Reduced motion shows it finished. Screen readers get the full transcript
  from the start. `credit:` is a small line in the corner. The presenter view shows it finished.
- `class: bleed` with `image:` puts the picture behind the whole slide at 20% opacity and centres the text.
- `chrome: none` drops the footer, slide number and wordmark from a slide.
- `[text](https://…)` is a link that opens in a new tab; clicking it never advances the slide.
- `{{fact}}` keys work in `Notes:` too: the presenter view shows the value, and an unknown key fails the build like one on a slide.
- Content that's too tall or wide for the 1920×1080 canvas is zoomed down to fit, never up.

## Shared, not forked

`tsconfig.json` maps `@/*` to `../web/*`, and `app/layout.tsx` imports `web/app/globals.css`. Tokens,
`Redact`, `Wordmark` and the data loaders come from the site; `app/slides.css` only adds the canvas
and slide-scale type (see `web/DESIGN.md` §10). `AFB_DECK=<file>` builds another deck file.
