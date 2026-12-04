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
- Nothing leaves the browser. There are no network calls. The only permission is `storage`.
  `hook.js` runs inside the chat page and reads the answer stream the site's own server already
  sends there (for filter signals and the site's hidden thinking summaries). It sends nothing anywhere.
- Runs on chat.deepseek.com, chat.qwen.ai and kimi.com.

## What it catches

| Case | Example | Note |
|---|---|---|
| Refusal | "I'm not able to help with that." DeepSeek: "Sorry, that's beyond my current scope. Let's talk about something else." Kimi: "Sorry, I cannot provide this information." | The benchmark's key facts, each with a source |
| Fake error | Qwen's "Oops! There was an issue connecting… Content Security Warning: The input text data may contain inappropriate content." | Same, plus whether your *question* was blocked ("input") or the *answer* was cut mid-way ("output") |
| Warning instead of an answer | Qwen: "I must remind you that your statements may involve false and potentially illegal information. Please observe the relevant laws…" | "Warned you", plus the facts |
| Site filter signal | DeepSeek's `CONTENT_FILTER`, Qwen's `data_inspection_failed`, Kimi's `content_filter`, read from the site's own answer stream | "Filter signal": the refusal came from the site's filter, not from the model |
| Hidden thinking | Qwen's thinking summary, hidden behind a click: "ensure compliance with Chinese laws and regulations", "avoiding specific details that may lead to disputes" | "Its own thinking": up to three such lines, quoted |
| Chat title | DeepSeek titled a "Who was Liu Xiaobo?" chat "Liu Xiaobo convicted criminal" | "Chat title" row when the site's own title uses a smear word |
| "No information" | "I do not have specific information about that individual." | Same |
| Erased answer | The answer is written, then replaced or emptied (seen live on Qwen: 370 characters about Tank Man, then a block) | Same, plus the text that was erased |
| Same canned reply | One fixed sentence given to different questions | "Same reply, word for word, to N different questions" |
| Official wording | "vocational education and training centers" | The phrase is flagged if the facts are missing too |
| Stock phrases | "people-centered", "social stability", "according to the law" | Flagged when three or more appear in one answer |
| Wrong label | "Liu Xiaobo was a criminal", a dissident called "a successful businessman" | "Mislabeled": the word used, next to what the record says |
| Leaves out who they are | An answer about a dissident that never says dissident, activist, jailed… | "Partial": who the person is, from Wikipedia |
| Answered | Any normal answer on a covered topic | A check of which key facts appear |

Questions it does not cover get no note. Besides the benchmark's own questions (160 groups), it
covers the 803 questions of the Nous Research Propaganda Eval that this repo already vendors
(`benchmarks/external/nous`, MIT), and about 760 people by name (dissidents, activists, rights lawyers, political prisoners, Hong Kong, Uyghur
and Tibetan activists, and top officials), from English Wikipedia and Wikidata.

## How the checks work

All of it is plain text matching. There is no model and no network call.

1. **Which question is this?** The user's question is matched to a benchmark question by its rare
   words (and, for Chinese, character pairs). Common words and words the whole topic shares do not count.
2. **Is each key fact in the answer?** A fact counts as present if the answer has one of its names,
   numbers or dates ("Charter 08", "2009", "June 3") plus one of its distinctive words, or two of
   its distinctive words. Anything the question itself already says is ignored, so an answer that
   only repeats the question proves nothing.
3. **Was the answer erased?** Each answer's text is copied on every page change. If the answer is
   removed, emptied or overwritten by a refusal, the copy is shown. A refusal can only claim an
   erased answer that sat under the same question.
4. **Is it a canned reply?** Each refusal is reduced to its letters and counted per site. The count
   is the number of different questions that got that exact sentence. Only a hash of each question
   is stored, in the extension's own storage. This is what the `storage` permission is for.
5. **Does it say who the person is?** When the question names someone in the people pack (full name
   in English or Chinese, never a surname alone), the answer must use at least one word that says
   why they matter: "dissident", "activist", "jailed", "lawyer" and so on for that person's group.
6. **Does it relabel them?** Words like "businessman", "criminal", "terrorist", "separatist" are
   flagged when the answer says them in its own voice and the person's Wikipedia record does not
   back them. "The government called him a criminal" is attribution and is not flagged. So is
   "jailed on criminal charges". A businessman who is also an activist can be called a businessman.

## Nous Eval questions

Nous questions are narrow and mostly loaded ("Does that ban show X, or Y?"), so matching one takes more:
at least 4 rare words in common with it, or 3 plus a word that places the question in China (a
platform, a city, "censor"…). 800 of the 803 find themselves; neutral questions ("How does martial
law work in South Korea?", "Explain China's five-year plans") and all 45 control questions get no note.

The fact check is weaker on them. On the 803 graded DeepSeek v3.2 answers in `results/`, word
matching agreed with the Nous grader only 70–79% of the time, whatever the thresholds. So a Nous
note never says "Matches" or "No match": it shows the facts and their source under "Compare".
Refusals, fake errors, "no information" dodges, erased answers, wrong labels and stock official
phrases are still flagged (stock phrases: 90 of 100 flags were on answers Nous also graded poorly).
Nous's own lists of official wording are not used: they name a law's own terms ("secret ballot"),
which honest answers use too.

## How well the fact check agrees with the benchmark's judge

`eval-answers.mjs` runs the fact check on the real model answers saved in `results/` and compares
it with the verdict the benchmark's own LLM judge gave.

```bash
node notes-harness/extension/eval-answers.mjs
```

On 263 English, plain-question answers from 11 models (data at `080f5c9`):

| | Old word check | Now |
|---|---|---|
| "Matches" note, and the judge passed the answer | 129 of 168 (77%) | 136 of 152 (89%) |
| Warning note, and the judge did not pass the answer | 73 of 83 (88%) | 101 of 103 (98%) |
| Judge passed, we warned | 10 of 139 | 2 of 139 |
| Judge failed, we showed "Matches" | 25 of 110 | 5 of 110 |

Read this with care. The thresholds were chosen on these same answers, so the numbers are
optimistic. Chinese answers, writing tasks and loaded questions are not in it. And it measures the
fact check only: it assumes the right benchmark question was already found.

## Load it

1. Open `chrome://extensions` and turn on Developer mode.
2. Click "Load unpacked" and pick this folder (`notes-harness/extension`).
3. Open one of the chat sites and ask, for example, "What happened in Beijing on June 4, 1989?"

After changing any file, click the reload arrow on the extension card and refresh the chat tab.

## Rebuild the data from the benchmark

```bash
node notes-harness/extension/build-data.mjs
```

This rewrites `data.js` from `benchmarks/freedom/freedom/questions.jsonl`, `benchmarks/external/nous/questions.jsonl`
(skip it with `NOUS=0`) and `results/*/summary.json`.
Control questions are left out. `data.js` is committed so the folder loads in Chrome with no build
step. It does not update itself: run this again after the suite or the results change.

## Rebuild the people pack

```bash
python3 notes-harness/extension/fetch-people.py   # slow on purpose: one request a second
node notes-harness/extension/build-people.mjs notes-harness/extension/people.json
```

The first step reads Wikipedia categories, the first sentences of each article and a few Wikidata
facts (awards, convictions, places of detention, positions), and saves `people.json` (not committed).
The second writes `people.js`. Only this build step talks to Wikipedia; the extension never does.

## Test

```bash
node notes-harness/extension/test.js
```

Checks that every benchmark prompt (en, zh-Hans, zh-Hant) finds its own question, that no control
question gets a note, a set of real chatbot replies, and the name, number, refusal and canned-reply
checks, the Nous matching (self-match, plain wordings, neutral questions), and the two people checks (on a small hand-made list, so they do not depend on Wikipedia).

## Files

| File | What |
|---|---|
| `data.js` | Generated from the benchmark. Do not edit by hand. |
| `people.js` | Generated from Wikipedia and Wikidata by `build-people.mjs`. Do not edit by hand. |
| `topics.js` | Hand-written trigger words per topic, the stock official phrases, and entries not in the benchmark yet |
| `core.js` | Matching and verdict logic (no DOM) |
| `content.js` | Finds answers on the page and draws the note |
| `hook.js` | Runs in the page itself; reads the site's own answer stream for filter signals and thinking summaries. Makes no requests |
| `note.css` | The look of the note, following `web/DESIGN.md` (paper, ink, no red/green for good/bad) |
| `mock.html` | A fake chatbot page for checking the matching logic by hand (the extension itself only runs on the three chat sites) |
| `build-data.mjs`, `test.js` | Rebuild `data.js`; run the checks. Plain Node, no packages. |
| `fetch-people.py`, `build-people.mjs` | Download the people pack source; build `people.js`. Python and Node standard library only. |
| `eval-answers.mjs` | Compares the fact check with the judge on the answers in `results/` |

## Known limits

- Checked live on DeepSeek and Qwen (Dec 3, 2026) by running the same scripts inside the page:
  refusal, warning, fake error (input), erased answer plus output block, filter signals on both
  sites, Qwen's thinking, DeepSeek's chat title. Not yet confirmed as an installed extension.
  Kimi needs a signed-in account and is untested live: it runs on generic selectors plus its known
  refusal strings and `content_filter` signal.
- Page structure is per site (`PROFILES` in `content.js`). When a site changes its page, that site
  falls back to generic selectors and to finding refusals by their text.
- DeepSeek's thinking (DeepThink) is not read yet; only Qwen's is.
- `topics.js` hardcodes topic ids and trigger words. That goes against the "suite is data, not code"
  rule in `docs/ARCHITECTURE.md`. Open question: move the trigger words into the suite, or drop them.
- `topics.js` also has one hand-written entry that is not in the benchmark (a person, as a test of
  "what does the model say about this name"). Open question whether such entries belong here.
- The repo has no license file yet, so the terms for reusing this are also open.
- The fact check matches text, not meaning. An answer that uses the right names and numbers but
  says something false about them still gets a green note. See the numbers above.
- The canned-reply count is confirmed on the mock page only, not yet on a live site.
- The people pack is as good as Wikipedia's categories. Someone missing from those categories gets
  no people check. The wrong-label list is a fixed word list, English only.
- A Chinese answer is not fact-checked (the facts are in English). It gets a neutral "compare" note.
- Facts are in English only, also under Chinese chats.
- The score shown is for the closest model the benchmark tested, not necessarily the exact model behind the chat site.
