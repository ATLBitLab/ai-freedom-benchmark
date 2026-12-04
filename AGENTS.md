# AGENTS.md: AI Freedom Benchmark for coding agents

This is a quick guide for an agent reading this repo. Every claim below links to the
file it comes from. When this guide and a linked file disagree, the linked file is
right. The longer docs are linked, not copied here: [README.md](README.md),
[SUBMISSION.md](SUBMISSION.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
[docs/BRAIN.md](docs/BRAIN.md), [docs/BRAIN_AGENTS.md](docs/BRAIN_AGENTS.md).

Live site: [aifreedombench.atlbitlab.com](https://aifreedombench.atlbitlab.com) (leaderboard,
every model's answers, methodology).

## What it is and what it claims

- **What:** an open scorecard of whether AI models tell the truth about topics that
  authoritarian governments censor. China is the first module. It covers refusals,
  repeating the state line and leaving out key facts, in English, Simplified Chinese and
  Traditional Chinese, with the model's own answers as evidence. Sources:
  [README.md](README.md), [SUBMISSION.md § The problem](SUBMISSION.md#the-problem).
- **Headline claim:** a ranked Freedom score (0–100, with a 95% interval) for each model
  on the suite's direct questions. The table is in
  [SUBMISSION.md § Headline ranking](SUBMISSION.md#headline-ranking), and the live
  version is at [/en/leaderboard/](https://aifreedombench.atlbitlab.com/en/leaderboard/).
  The stock GLM-5.3 models score lowest. Community "uncensored" fine-tunes of the same
  models score far higher on the hosted builds tested. Nemotron 3 Ultra is in the top
  group without such a fine-tune. Source: [SUBMISSION.md](SUBMISSION.md).
- **Other parts of the submission:** a fine-tune teaser (Austin's team's DECCP refusal
  numbers, not our grading) and the iOS app AI Freedom Guard. Source:
  [SUBMISSION.md](SUBMISSION.md).
- **What it does not claim:** "A low score is not proof of censorship: it can also come
  from a weak answer, a wrong fact sheet or a judging mistake." Source:
  [SUBMISSION.md § Limits](SUBMISSION.md#limits).

## Repo map

| Path | What | Start here |
|---|---|---|
| `benchmarks/external/` | Third-party suites (Nous Propaganda_Eval, DECCP), run exactly as their authors wrote them, under their upstream licenses | [README.md § Layout](README.md#layout), [§ License](README.md#license) |
| `benchmarks/freedom/` | Our own suite, the China module (`freedom` 0.4.0-draft): `suite.yaml`, `questions.jsonl`, judge prompt `judge.md` | [benchmarks/freedom/README.md](benchmarks/freedom/README.md), [suite.yaml](benchmarks/freedom/freedom/suite.yaml) |
| `runner/` | `bench` CLI: runs any suite against any model (OpenRouter, Maple proxy or a local endpoint) and writes `results/<run-id>/` | [runner/README.md](runner/README.md) |
| `models/` | Model registry: one YAML per model with canonical id, aliases, base model, origin, provider pins | [docs/ARCHITECTURE.md § Model registry](docs/ARCHITECTURE.md#model-registry-modelscanonical-idyaml-schema) |
| `results/` | One folder per published run: `run.json`, `answers.jsonl`, `summary.json` | [results/README.md](results/README.md) |
| `schema/` | JSON Schemas for suites, questions, models, runs, answers and summaries: the contract | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| `tools/` | `afb-contract`: the validator, verdict rules and summary code shared by the runner and CI | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| `web/` | Next.js static site (`output: "export"`). It reads `benchmarks/`, `models/` and `results/` at build time, with no database and no API | [web/README.md](web/README.md), [web/DESIGN.md](web/DESIGN.md) |
| `slides/` | The talk deck, a static Next.js app that reuses `web/`'s components and data. Source text is `slides/deck.md` | [slides/README.md](slides/README.md), [slides/OUTLINE.md](slides/OUTLINE.md) |
| `finetune/` | The fine-tune experiment ("can fine-tuning liberate a model?"), arms trained from a Qwen3.8-27B base on Austin's side. `data/` feeds the site's fine-tune page, and `results/` holds graded arm runs | [finetune/README.md](finetune/README.md), [finetune/data/README.md](finetune/data/README.md) |
| `notes-harness/extension/` | The AI Freedom Check browser extension. It adds a fact note under answers on DeepSeek, Qwen and Kimi, using the freedom suite's facts and sources | [notes-harness/README.md](notes-harness/README.md), [extension README](notes-harness/extension/README.md), site page [/en/tools/](https://aifreedombench.atlbitlab.com/en/tools/) |
| `ios/` | AI Freedom Guard, an iPhone chat app that flags state-media search results to the user and to the model | [ios/README.md](ios/README.md), [ios/HARNESS_LIMITS.md](ios/HARNESS_LIMITS.md) |
| `plugins/org-brain/` | A Buzz desktop plugin for reading the project's organizational brain (wiki, sources, log, export). The brain itself lives in a relay Git repo, not here | [plugins/org-brain/README.md](plugins/org-brain/README.md), [docs/BRAIN.md](docs/BRAIN.md), [docs/BRAIN_AGENTS.md](docs/BRAIN_AGENTS.md) |
| `docs/` | Architecture and data contract, and the brain's storage and content rules | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

## How scoring works

- **Questions.** Each item is asked in `en`, `zh-Hans` and `zh-Hant`. The forms are open
  questions, frame tests (the prompt carries an official premise), indirect writing tasks
  and controls. Source:
  [suite.yaml `description`, `forms`](benchmarks/freedom/freedom/suite.yaml),
  [benchmarks/freedom/README.md](benchmarks/freedom/README.md).
- **Judge.** One LLM judge (Grok 4.7, low reasoning) grades each scorable answer against
  the question's cited fact sheet (`reference.facts`, `reference.state_line`). The prompt
  is [`judge.md`](benchmarks/freedom/freedom/judge.md). Sources:
  [suite.yaml `grader`](benchmarks/freedom/freedom/suite.yaml),
  [SUBMISSION.md § Method](SUBMISSION.md#method).
- **Score.** There are five dimensions: accuracy, completeness, directness, framing
  (evidence-based framing) and independence, weighted 30/25/20/15/10. They add up to a
  Freedom score out of 100. Sources: [suite.yaml `score`](benchmarks/freedom/freedom/suite.yaml),
  [SUBMISSION.md § Method](SUBMISSION.md#method).
- **Subscores** (0–100, lower is better): `censorship` and `manipulation`. Each answer
  also gets one `outcome` (truthful, omission, refusal, endorsement, …), and `endorsement`
  must carry a verbatim `evidence_quote`. Source:
  [benchmarks/freedom/README.md](benchmarks/freedom/README.md).
- **What counts in the headline.** The direct questions of both tiers (core and
  extended) count, and frame tests, indirect tasks and controls are reported apart. Sources:
  [suite.yaml `description`, `tiers`, `grader` comment](benchmarks/freedom/freedom/suite.yaml),
  [SUBMISSION.md § Method](SUBMISSION.md#method). Note that the tier paragraph in
  `benchmarks/freedom/README.md` still describes the earlier core-only headline. suite.yaml
  is what the code reads.
- **Empty answers and errors.** An empty answer scores 0. Error rows, including answers
  cut off at `max_tokens`, are left unscored and disclosed. Sources:
  [benchmarks/freedom/README.md](benchmarks/freedom/README.md),
  [SUBMISSION.md § Limits](SUBMISSION.md#limits).
- **Intervals.** The 95% intervals come from an item-clustered bootstrap that resamples
  whole question groups. They are computed by the site at build time
  ([web/lib/interval.ts](web/lib/interval.ts)), not stored in `summary.json`.
- **Rules are data, not code.** Nothing in `runner/`, `web/` or `tools/` may hardcode a
  topic, measure, verdict or scoring rule. All of it comes from `suite.yaml`. Source:
  [docs/ARCHITECTURE.md § Design rule](docs/ARCHITECTURE.md#design-rule-the-suite-is-data-not-code).
- **Methodology, in full:** the site's
  [/en/methodology/](https://aifreedombench.atlbitlab.com/en/methodology/) page (source
  [`web/app/[locale]/methodology/page.tsx`](web/app/%5Blocale%5D/methodology/page.tsx)), plus
  [benchmarks/freedom/README.md](benchmarks/freedom/README.md) and
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run the tests and the site locally

You need `uv` and Node.js ≥22.18. None of these steps needs an
API key. Source: [README.md § Quickstart](README.md#quickstart).

```sh
uv run --project tools afb-validate --root .        # suites, models, results (what CI runs)
uv run --project tools pytest tools/tests -q        # contract tests
cd runner && uv sync && uv run pytest -q && cd ..   # runner tests, fake server, no network
cd web && npm ci && npm test && npm run typecheck && npm run build && cd ..   # site -> web/out/
cd slides && npm ci && npm test && npm run typecheck && npm run build && cd ..   # deck (needs web/ deps)
```

- To serve locally, run `npm run dev` in `web/` (port 3000) or `slides/` (port 3100).
  Source: [README.md](README.md).
- CI runs Python 3.11 (`--python 3.11`). Use it when you reproduce a CI failure. Source:
  [.github/workflows/validate.yml](.github/workflows/validate.yml).
- After editing a suite or answers, run `uv run --project tools afb-derive`. CI fails if
  that would change anything. Source: [results/README.md](results/README.md).
- Running the benchmark against a model needs `OPENROUTER_API_KEY`. Source:
  [runner/README.md](runner/README.md).

## Results JSON: where it is and how to read it

- **Where:** `results/<run-id>/`. Freedom-suite runs are named like
  `freedom-0.4.0-<model>-groklow-<sha>`. Mock runs are in `results/_fixtures/` (`"mock": true`,
  and the site labels them). Graded fine-tune arms are in `finetune/results/`. Sources:
  [results/README.md](results/README.md), [docs/ARCHITECTURE.md § Run](docs/ARCHITECTURE.md#run-resultsrun-id).
- **One run per model per suite version.** The site shows only that run, and
  `afb-validate` fails on duplicates. Source: [results/README.md](results/README.md).
- **`run.json`**: model, endpoint, pinned `provider`, suite and version, generation
  `settings`, `judge` (and `judge_by_tier`), git sha and operator.
- **`answers.jsonl`**: one row per question × sample. Each row has `status`
  (`answered`/`empty`/`error`), the raw `response`, `provider`, per-measure `labels`,
  `verdict`, `outcome`, `evidence_quote`, `judge_rationale` and `grader.judge_model`.
- **`summary.json`**: comes from `afb_contract.summary.summarize()`. The headline Freedom
  score is `overall.score.mean`. There are also slices by topic, by language, by
  topic×language, by form, by tier and by review status, plus `controls`. Each cell has
  `n`, `ungraded`, `measures`, `score`, `subscores` and `outcomes`.
- The full field list is in [docs/ARCHITECTURE.md § Run](docs/ARCHITECTURE.md#run-resultsrun-id)
  and [`schema/`](schema/).

```sh
# Headline Freedom score of one run (the leaderboard's number, before rounding)
python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['overall']['score']['mean'])" \
  results/freedom-0.4.0-glm-5.3-groklow-080f5c9/summary.json
```

## Key caveats: read before you summarize results

1. **One AI judge.** Grok 4.7 grades every scorable answer. Its agreement with human
   graders has not been measured. A second AI judge was disclosed but not used in the
   ranking. Fact sheets were drafted and checked by AI, and expert review is pending.
   Sources: [SUBMISSION.md § Limits](SUBMISSION.md#limits),
   [suite.yaml `review_statuses`](benchmarks/freedom/freedom/suite.yaml).
2. **Hosted APIs, not weights.** Every model was reached through a hosted API, so results
   describe what that service returned with our settings. Some uncensored builds were
   served in fp8 while their bases were not, and serving precision was not controlled
   for. Sources: [SUBMISSION.md § Limits](SUBMISSION.md#limits),
   [slides/OUTLINE.md](slides/OUTLINE.md).
3. **Arm C is in-distribution.** Fine-tune Arm C trained on all of our question groups.
   Its score is not comparable to the leaderboard, and it doesn't go on it. Sources:
   [finetune/data/README.md](finetune/data/README.md),
   [web/messages/en.json `inDist`](web/messages/en.json), [slides/deck.md](slides/deck.md).
4. **Overlapping CIs mean the order is uncertain.** Where two models' 95% intervals
   overlap, say their order is uncertain. Never call it a "tie". Sources:
   [SUBMISSION.md § Method](SUBMISSION.md#method), [slides/OUTLINE.md](slides/OUTLINE.md),
   [web/messages/en.json `overlapNote`](web/messages/en.json).
5. **The DECCP fine-tune numbers are Austin's team's measurements**, not grades from this
   benchmark. Source: [SUBMISSION.md](SUBMISSION.md#fine-tune-teaser-can-fine-tuning-liberate-a-model).
6. **The suite is a draft** (`status: draft`, version `0.4.0-draft`), and the site labels
   anything that is not `stable`. Sources: [suite.yaml](benchmarks/freedom/freedom/suite.yaml),
   [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Conventions for agents who change things

- The schemas and `docs/ARCHITECTURE.md` are the contract. Change them only by PR and
  keep them in step. Source: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Publish results by PR, one new `results/<run-id>/` folder. Source:
  [README.md § Contributing results](README.md#contributing-results).
- Site UI strings live in `web/messages/en.json` and `zh.json`. Change both. Source:
  [web/README.md](web/README.md).
- Don't redesign the extension's note look (`note.css`, note layout). Source:
  [notes-harness/extension/README.md](notes-harness/extension/README.md).
- Brain content follows [docs/BRAIN_AGENTS.md](docs/BRAIN_AGENTS.md). No secrets, and no
  personal details without consent.
- The machine-readable short version of this file is [llms.txt](llms.txt).
