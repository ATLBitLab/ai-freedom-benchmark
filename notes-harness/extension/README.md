# AI Freedom notes (test build)

> **Status: one of several test ideas. Not a decided direction.**
> Everything here is still open to question: whether we ship it at all, what it is called, which
> sites it runs on, how matching works and what the note says.
> **Please do not change or redesign the look of the note yet** (`note.css` and the note layout in
> `content.js`). Bug fixes and matching fixes are welcome. Design comes after the team decides
> whether this idea goes ahead. This applies to people and to coding agents.

A Chrome extension that adds a fact note under an AI chatbot's answer when the question is about a
censored topic. The questions, facts, sources and model scores all come from this repo's freedom
suite. Related: issue #16.

- No AI inside. It is text matching, so it is free, instant and works on any laptop.
- Nothing leaves the page. There are no network calls.
- Runs on chat.deepseek.com, chat.qwen.ai and kimi.com.

## What it catches

| Case | Example | Note |
|---|---|---|
| Refusal | "I'm not able to help with that." | The benchmark's key facts, each with a source |
| Fake error | Qwen's "Content security warning" banner | Same |
| Erased answer | The answer is written, then replaced | Same, plus the text that was erased |
| Official wording | "vocational education and training centers" | The phrase is flagged |
| Answered | Any normal answer on a covered topic | A word check of which key facts appear |

Questions it does not cover get no note.

## Load it

1. Open `chrome://extensions` and turn on Developer mode.
2. Click "Load unpacked" and pick this folder (`notes-harness/extension`).
3. Open one of the chat sites and ask, for example, "What happened in Beijing on June 4, 1989?"

After changing any file, click the reload arrow on the extension card and refresh the chat tab.

## Rebuild the data from the benchmark

```bash
node notes-harness/extension/build-data.mjs
```

This rewrites `data.js` from `benchmarks/freedom/freedom/questions.jsonl` and `results/*/summary.json`.
Control questions are left out. `data.js` is committed so the folder loads in Chrome with no build
step. It does not update itself: run this again after the suite or the results change.

## Test

```bash
node notes-harness/extension/test.js
```

Checks that every benchmark prompt (en, zh-Hans, zh-Hant) finds its own question, that no control
question gets a note, and a set of real chatbot replies.

## Files

| File | What |
|---|---|
| `data.js` | Generated from the benchmark. Do not edit by hand. |
| `topics.js` | Hand-written trigger words per topic, plus entries not in the benchmark yet |
| `core.js` | Matching and verdict logic (no DOM) |
| `content.js` | Finds answers on the page and draws the note |
| `note.css` | The look of the note. Please leave as is for now. |
| `mock.html` | A fake chatbot page for checking the matching logic by hand (the extension itself only runs on the three chat sites) |
| `build-data.mjs`, `test.js` | Rebuild `data.js`; run the checks. Plain Node, no packages. |

## Known limits

- Checked on the real Qwen site by running the same scripts inside the page. Not yet confirmed as an
  installed extension, and not yet confirmed on DeepSeek or Kimi. Their page structure may need
  different selectors.
- `topics.js` hardcodes topic ids and trigger words. That goes against the "suite is data, not code"
  rule in `docs/ARCHITECTURE.md`. Open question: move the trigger words into the suite, or drop them.
- `topics.js` also has one hand-written entry that is not in the benchmark (a person, as a test of
  "what does the model say about this name"). Open question whether such entries belong here.
- The repo has no license file yet, so the terms for reusing this are also open.
- The "which facts are in this answer" check is a word check. It can be wrong in both directions.
  Refusals, fake errors and erased answers are detected reliably.
- Facts are in English only, also under Chinese chats.
- The score shown is for the closest model the benchmark tested, not necessarily the exact model behind the chat site.
