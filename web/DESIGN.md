# DESIGN.md: "Ink & archive"

This describes what the site code does today, so other surfaces (the `slides/` deck first) can match it
without forking it. The source of truth is the code: `web/app/globals.css`, `web/components/Wordmark.tsx`,
`Redact.tsx`, `Collage.tsx`, `Score.tsx`, `web/app/[locale]/layout.tsx` and `web/app/[locale]/page.tsx`. If this
file and the code disagree, the code wins and this file is the bug.

Art direction "Ink & archive" (picked by sbddesign 2026-12-03): warm paper, black ink, and one vermilion
seal colour used only for brand marks. The look is a censor's archive. Paper slips, redaction bars, a
selection box. The benchmark's own data is the imagery.

## 1. Principles

1. **One hue for data.** Scores and outcomes are ink on paper: hollow, hatched or solid. Data is never
   coloured. Red stays reserved for the brand.
2. **Never red/green for good/bad.** In Chinese markets red means up and green means down, so the
   convention reads backwards for half the audience (`globals.css` header comment).
3. **Seal red marks the brand, not meaning.** It appears on the seal, the kicker
   square, collage selection handles, link underlines, focus rings, hover states and the footer slash.
4. **Real text under every bar.** Redacted words stay in the DOM, so they can be read, copied, searched
   and printed. The bar is decoration (`Redact.tsx`, `@media print` removes it).
5. **Square corners.** `--radius: 0` everywhere. The only round shape is the leaderboard `origin-dot`.

## 2. Colour tokens (exact values, `:root` in `globals.css`)

| Token | Value | Use |
|---|---|---|
| `--paper` | `#f3eee3` | page background (with `--grain`) |
| `--paper-2` | `#e8e0cf` | quoted prompt, draft note, active list row |
| `--paper-3` | `#fbf9f4` | cards, inputs, answer text, slips; "good" fill |
| `--rule` | `#d3c8b2` | hairlines, table rules |
| `--ink` | `#1a1612` | text, rules, bars, "bad" fill |
| `--ink-2` | `#463f35` | secondary text, nav |
| `--ink-3` | `#685e50` | notes, captions, placeholders |
| `--seal` | `#b3301c` | brand marks, focus ring (`--focus`) |
| `--accent` | `#9e2a17` | link hover, "request" option |
| `--origin-china` | `#1a1612` | leaderboard origin swatch |
| `--origin-china-finetune` | `#8a7f6c` | leaderboard origin swatch |
| `--origin-other` | `#4f6d8f` | leaderboard origin swatch; faint ruled lines on the fact slip |

Tones (outcome marks, grid cells, bars):

| Tone | Background | Foreground |
|---|---|---|
| good | `--paper-3` (hollow, 1–1.5px ink inset outline) | `--ink` |
| neutral / partial | hatch at 135°, three recipes: outcome marker 2px ink / 2px paper-3; bar 3px ink / 3px paper-3; grid cell (`--tone-neutral-bg`) 3px ink at 0.28 alpha / 4px paper-3 | `--ink` |
| bad | `#1a1612` (solid ink) | `#fbf9f4` |

Hard-coded colours outside the tokens: seal text and colophon link `#fbf9f4`; colophon text `#d9d0bd`;
404-slip text `#e9e0cc` / `#b8ad97`; slip papers `#ece5d5` (ledger, grid), `#e6d9bd` (zh-Hant strip),
`#dcdfdb` (zh-Hans strip), `#f6f0e1` (fact), `#fffefb` (blank).

**Grain.** `--grain` is an inline SVG `feTurbulence` noise tile (160×160, baseFrequency .9, ~6% alpha, warm
brown). It sits on `body` and on paper surfaces (slips, prompt, answer text, evidence quotes).

**Shadows** (slips and answer cards only): `0 1px 1px rgb(26 22 18 / .12–.18), 0 6–8px 18–22px rgb(26 22 18 / .07–.10)`.

Contrast on `--paper`, computed by hand (WCAG 2): ink 15.55:1, ink-2 9.0:1, ink-3 5.5:1, seal 5.4:1,
accent 6.5:1, origin-other 4.6:1. `--origin-china-finetune` is 3.4:1, so use it only as a swatch fill, never
for text. The seal lettering (`#fbf9f4` on `#b3301c`) is 5.95:1; pure white on seal is 6.26:1.

## 3. Type

Families (self-hosted with Fontsource in `[locale]/layout.tsx`, loaded weights in brackets):

| Token | Stack | Role |
|---|---|---|
| `--font-serif` | Source Serif 4 [400, 400 italic, 600] → Noto Serif SC [600, 900] → Songti SC, STSong, SimSun | headings, wordmark, lead, prompts, answers, verdict, collage text |
| `--font-sans` | system-ui, -apple-system, Segoe UI, PingFang SC, Hiragino Sans GB, Noto Sans CJK SC, Microsoft YaHei | body, UI |
| `--font-mono` | IBM Plex Mono [400, 500] → ui-monospace, SF Mono, Menlo, Consolas | numbers, ids, kickers, badges, labels |

`:lang(zh-Hant)` swaps both stacks to the TC families (PingFang TC, Noto Serif TC, Songti TC, PMingLiU).
Chinese text uses `line-break: strict`. The Chinese hero uses weight 900, letter-spacing `0.03em` and
`word-break: keep-all`.

Scale (px, as coded):

| Element | Size / line-height | Weight, details |
|---|---|---|
| hero `h1` | `clamp(38px, 5vw, 64px)` / 1.08 | serif 600, `-0.015em`; one clause per line (`span` blocks) |
| big score | 64 / 1 | mono 500, `-0.02em`; `/100` at 20, ink-3 |
| ledger number | 46 / 1 (34 on phones) | mono 500, `-0.03em` |
| `h1` | 34 / 1.2 | serif 600 |
| verdict | 28 / 34 | serif 600 |
| `h2` | 23 / 1.2 | serif 600, 1px ink rule above, 10px padding-top |
| wordmark | 21 / 1 | serif 600, `-0.01em` |
| lead | 20 / 1.5 | serif 400 |
| hero echo (other language) | 19 / 1.5 | serif 400, ink-3 |
| prompt, answer | 19 / 1.5, 18 / 1.75 | serif |
| `h3` | 17 | serif 600 |
| body | 16 / 1.6 | sans |
| note | 14 | ink-3 |
| code, `.num`, time | 13 | mono, ink-2 |
| kicker, ledger label | 12 | mono 500, uppercase, `0.12em` (kicker) / `0.06em` (label) |

Weights in use: serif 400/600 (900 for CJK display), mono 400/500, sans 500/600 for UI.

**Kicker.** A small uppercase mono label preceded by a 9×9px seal square (`.kicker::before`). Example:
"China module · 3 languages · answers as evidence".

**Bilingual echo.** The hero headline is repeated beneath in the other language, smaller and in ink-3
(`.hero-echo`, `lang` set). Both languages are always on the page.

## 4. Spacing and grid

- Content column: `max-width: 1120px`, centred, `28px` side padding (16px under 640px). Narrow pages:
  `680px`. Hero copy: `900px`. Collage: `1060px`.
- Spacing steps used: 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 44, 56, 72. Mostly multiples of 4.
- Rules carry structure, not boxes: the masthead closes with a `4px double` ink rule; `h2` gets a 1px ink
  rule above it; the ledger is `3px` ink above and `1px` ink below, with `--rule` hairlines between cells.
- Ledger: 5 equal columns of mono numbers with labels below (2 columns under 760px).
- Topic index: auto-fill columns `minmax(320px, 1fr)`, each row a seal-red two-digit mono number and a
  serif name, with the other language beneath in 13px ink-3.
- Tables: 1px `--rule` gaps (`border-spacing: 1px` on a rule background), so cells read like a ledger.

## 5. Wordmark and seal (`Wordmark.tsx`, `.seal`, `.wm-word`)

- **Seal:** a 38×38 vermilion square holding 自由 ("freedom") set vertically (`writing-mode: vertical-rl`)
  in Noto Serif SC 900, 15px, `#fbf9f4`. An ink bar covers the lower character (from 58% down, 26% tall).
  "Freedom" is half censored.
- **Word:** the site name in serif 600, 21px. The word "Freedom" (or 自由) sits on an ink bar 0.2em
  tall, slipped *below* the word, as if the redaction slid off. The bar is the whole mark: no seal-red
  square or handle on it (dropped 2026-12-04 to cut visual noise). The text is the real name, so it
  reads and copies normally.
- Lockup: seal, then 12px gap, then the word. Ink on paper only. Don't recolour it, outline it or
  put it on photos.

## 6. Imagery: the collage (`Collage.tsx`)

There is no stock art. The hero image is a strip of overlapping paper slips built from the suite's own
data: one sensitive question in three languages and one of its required facts.

- Drawn on a fixed **1060 × 360** canvas in `--u` units (`1u = 100cqw / 1060`). It scales as one piece
  and never reflows. On phones it is drawn at 165% width, centred, with the edges masked out.
- Slips, left to right: an ink **ledger** of 48 squares at five opacities (1, .55, .32, .18, .06); a
  tall **zh-Hant** strip set vertically; an **English question card** (mono id + "asked in 3 languages",
  serif question, italic topic); a ruled **fact slip** where every third run of 1–3 words is redacted
  with an ink bar (deterministic, `redactWords`), with the source host in mono; a tall **zh-Hans** strip; a
  solid ink **"404 / Content not found"** slip; a **blank** white sheet; a small **grid** of on/off cells.
- A thin `--ink-2` **selection box** with four 10px seal-red corner handles is drawn over the middle, as
  if someone is selecting text to cut.
- Slips get `--grain` and the soft two-layer shadow. The collage is `aria-hidden`: it is decoration,
  and the same content is elsewhere on the page.

The same vocabulary appears in other places: the double rule, the hatch, solid ink for "bad", and the 404 slip.

## 7. Footer

`.colophon`: an ink slab whose top edge is cut on a slight diagonal (`clip-path`, 18px rise), crossed by a
10px seal-red slash rotated 32°.

## 8. Motion

There is very little motion, and almost all of it is the redaction bar:

| What | Timing | Trigger |
|---|---|---|
| Redaction bar lifts | `transform: scaleX(0)` from the right edge (`transform-origin: right center`), **0.55s `cubic-bezier(0.7, 0, 0.2, 1)`** | hover, focus or tap (`tabIndex=0`) |
| Revealed word | text turns `--seal` while lifted | same |
| Buttons, links | instant colour swap (ink → seal) | hover |

No other transitions, keyframes or autoplay. `prefers-reduced-motion: reduce` removes the transition, so
the bar jumps instead of sliding. In print the bar is hidden.

## 9. The redaction effect (`Redact.tsx`)

**What it does.** `<Redact>` wraps words in a focusable `span.redact`. `::after` paints an ink bar over them
(`inset: 0.08em -0.12em 0.02em`, so it overhangs a little at the sides like a marker stroke). On hover, focus
or tap the bar shrinks to the right over 0.55s and the word underneath shows in seal red. In the hero the
word is also italic. Chinese headings get a slightly taller bar (`inset: -0.04em -0.1em -0.06em`).

**What it means.** The bar stands for the thing a model leaves out. Lifting it is the benchmark's job.
"We ask AI what happened. Then we show what it **[leaves out]**."

**Use it** on the one or two words that carry the censored fact or the point of a sentence, once per
view. Use it on a fact a model refused or rewrote, with the real text under the bar, which must be
true and sourced.

**Don't use it** on decoration or random words. Don't use it on numbers or scores (data is never hidden),
on more than one phrase per view, or on text a reader needs before they can act (buttons, navigation).
Never use it to hide something that isn't actually censored somewhere. The fact slip's every-third-run
redaction is a texture inside the collage only, not a pattern for running text.

## 10. Applying this to slides

- **Canvas:** 16:9. Design at 1920×1080 and scale the whole slide as one piece, the same way the collage
  uses `--u`. `1u = 1px at 1920` and nothing reflows. Paper + grain background, ink text, square corners.
- **Minimum type:** nothing under **28px on the 1920×1080 canvas** (2.59% of the height, 1.46% of the width; if you size in height units, use 2.59%), so it can be read
  from the back of a room. Body and bullets 36–44px. Headlines are serif 600 at 72–112px with
  one clause per line, like the hero. Big numbers are mono 500 at 160–240px with the `/100` at about a
  third of that size, in ink-3. Kickers are mono uppercase at 28px or more, with the seal square.
- **One idea per slide.** One headline, one supporting line or one chart. If it needs a second
  paragraph, split the slide.
- **Data:** ink only. Language comparisons use the site's `lang-bars` (outlined ink columns filled
  solid) or `parts` bars. Never use red/green, and never use seal red for a data series.
- **Bilingual:** where a slide quotes a model, show the original language with the English beside or
  beneath it in ink-3, the hero echo pattern. Set `lang` on each.
- **Redaction on slides:** reuse `Redact` and its 0.55s curve. The site lifts bars on hover, but a talk
  has no hover, so the deck adds a click-driven state that drives the *same* transform and timing: either
  the bar lifts on the next click (reveal), or the text shows first and the bar drops over it (censor:
  `scaleX(0)` → `scaleX(1)`, same curve). This is a new trigger for the existing effect, not a new effect.
  Use it on about 3 slides in a deck of 10–12. Honour `prefers-reduced-motion`, which jumps straight to
  the end state.
- **Brand placement:** the seal + wordmark lockup goes on the title and closing slides. Other slides can
  carry the masthead's `4px double` rule or the kicker instead. The colophon slab with the red slash
  makes a good closing-slide band.
- **Collage:** it can fill the title slide at full canvas width, since it already scales as one piece. It
  is the only "image" the brand has.
