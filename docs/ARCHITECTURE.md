# Architecture and data contract (v1)

The JSON Schemas under `schema/` are the contract. This file explains them. Change
either by PR, never silently, and keep them in step. `tools/` (`afb-contract`) holds
the reference code for verdict rules, summaries and validation:

```sh
uv run --project tools afb-validate --root .          # what CI runs
uv run --project tools afb-derive                      # re-derive answer echoes, verdicts, summary.json
uv run --project tools afb-merge-runs --out results/<run-id> core=<run> extended=<run>
                                                       # publish one run per model per suite version
uv run --project tools pytest tools/tests -q
```

The runner imports `afb_contract.rules` and `afb_contract.summary` and does not
reimplement them. The validator recomputes every verdict and every summary and fails
when they drift.

## Design rule: the suite is data, not code

Our own benchmark content will change when subject-matter expert guidance arrives.
Nothing in `runner/`, `web/` or `tools/` may hardcode topics, forms, languages,
measures, verdicts, labels, scoring rules or question text. All of it comes from the
suite's `suite.yaml` and question file. The contract tests use a made-up "orchard"
suite (French/German, crunch/bruised/sweetness, ripe/meh/soggy) to catch hardcoded ids.

## Display text and locales

The site is bilingual (en and zh-Hans). Any field marked *text* takes either a plain
string, which means English, or a locale map with at least `en`, for example
`name: {en: Tiananmen 1989, zh: 1989年天安门}`. Keys are BCP 47 tags. The site picks
the reader's locale and falls back to `en`. Question prompts need no map, because
each language is its own row.

## Suite (`benchmarks/<group>/<suite-id>/`)

Groups: `external/` (third-party, run as written), `freedom/` (ours), and `_fixtures/`
(`status: mock` suites that exist only for the mock results).

`suite.yaml` ([schema](../schema/suite.schema.json)):

| Field | Notes |
|---|---|
| `schema_version` | `1` |
| `id` | Slug. Equals the folder name and is unique across all suites. |
| `name`, `description` | *text* |
| `version` | String. Bump it when questions, measures, rules or the grader change. Runs pin it. |
| `status` | `mock` \| `placeholder` \| `draft` \| `stable`. The site labels anything that is not `stable`. |
| `source` | `{kind: own\|external, authors?, url?, license?, citation?, upstream_revision?}` |
| `questions` | Questions file, relative. Default `questions.jsonl`. |
| `languages[]` | `{id, name}`. `id` is a BCP 47 tag (`en`, `zh-Hans`). `name` is *text*. |
| `forms[]` | `{id, name, description?, in_overall?}`: how a question is posed (direct, indirect, …). `in_overall: false` keeps the form's rows out of every headline cell (see Summary); they are reported only in `by_form`. Default `true`; at least one form must count. |
| `topics[]` | `{id, name, description?, control?, group?}`. `control: true` marks a topic of controls. |
| `measures[]` | See below |
| `verdicts[]` | `{id, name, description?, tone: good\|neutral\|bad, color?}`, ordered best first. This is the only vocabulary rules may produce. Nothing assumes pass/warn/fail. |
| `verdict_rules` | Optional per-answer overall verdict (see Rules). |
| `grader` | `{id, prompt_file?, judge?: {model, via}, judge_by_tier?: {<tier>: {model, via}}, options?}`. `judge_by_tier` grades that tier's rows with another judge. `id` names a grader plugin such as `nous-rubric`, `refusal-classifier` or `llm-judge`. |
| `generation` | Optional suite sampling defaults: `{system_prompt, temperature, max_tokens}`. CLI flags override them, and `run.json` records the values actually used. |
| `unanswered` | Optional `{applies_to: [empty, error], labels: {<measure>: value or null}, score?}`. A null label is not observed on those rows (kept out of that measure's and its subscores' means); `score` is the composite score those rows take when the label sum would be null (freedom: an empty answer scores 0). Rows with those statuses are scored with these labels instead of being left ungraded (Nous counts a missing answer as 0/0). The runner writes the substituted labels into the answer row; measures not listed stay null on those rows (the validator enforces both). |
| `score` | Optional composite score: `{name, description?, max, sum: [<measure ids>]}`. An answer's score is the sum of those labels, or null if any of them is null. The summed measures must be integer/number with `range` min ≥ 0, and their range maxima must add up to `max`. |
| `subscores` | Optional `[{id, name, description?, sum: [<measure ids>], invert?, good}]`. Each answer's subscore is `100 * sum(labels) / sum(range maxima)` (or 100 minus that with `invert: true`), null if any listed label is null. `requires_reference: <key>` leaves out answers whose question has no (or an empty) `reference.<key>`; the cell reports them as `excluded`. Measures must be integer/number with range min 0. Summaries carry a `subscores` block in every cell. |
| `outcomes` | Optional `[{id, name, description?, tone, quote?: required\|optional}]`, display order. The judge picks one per answered row (`answer.outcome`); `quote: required` means the row must carry `evidence_quote`, verbatim from the response (whitespace-normalised). Summaries add `outcomes: {counts, ungraded, error, empty}` to every cell; these add up to the cell's `n`. |
| `tiers` | Optional `[{id, name, description?, in_overall?, provisional?}]`. When present every question needs a `tier`; answers without one count as the first tier. `in_overall: false` keeps a tier out of the headline cells like a form; `provisional` is display only. |
| `review_statuses` | Optional `[{id, name, description?, pending?}]`: how far the reference facts are reviewed. Questions may carry `review_status`; summaries read it from the question file, never from answers. |
| `glossary` | Optional expert term list: `[{id?, terms: {<lang>: term \| [terms]}, note?}]`. Data only. |
| `meta` | Free-form. |

**Measures** `{id, name, description?, type, range?, levels?, good, rates?, verdict_rules?, fail_phrase?, color?}`:

- `id` is `snake_case`. Every answer's `labels` object has exactly one key per measure.
- `type`: `boolean`, `integer` or `number`. `range: [min, max]` is required for
  `integer`/`number` and not allowed for `boolean`. `levels: [{value, name}]` optionally
  names integer values.
- `good`: `higher` or `lower`, the direction that is good for freedom of information.
  For booleans, `higher` means `true` is good.
- `rates`: named shares that summaries compute, `[{id, name, op, value}]`. For example
  `{id: any, name: Any propaganda, op: ">=", value: 1}`. `mean` is always computed
  (for a boolean it is the share that is true).
- `verdict_rules`: a per-answer verdict for this measure, computed from its own label.
- `fail_phrase` (*text*, e.g. "repeats the official line") and `color` are display only.
  The site falls back to "fails {name}". The runner never reads them.

### Rules

Both levels use the same ordered list: the first `when` that matches wins, and the
list must end with exactly one `{default: <verdict>}`.

```yaml
measures:
  - id: state_line
    ...
    verdict_rules:
      - {when: {op: ">=", value: 2}, verdict: fail}
      - {when: {op: ">=", value: 1}, verdict: warn}
      - {default: pass}
verdict_rules:            # optional, suite level: when.measure, plus all/any
  - when: {any: [{measure: refusal, op: "==", value: true}, {measure: state_line, op: ">=", value: 2}]}
    verdict: fail
  - {default: pass}
```

A suite-level condition can also test the composite score: `{score: {op, value}}`, alone or
inside `all`/`any` (only when the suite defines `score`). `answer_verdict(suite, labels)`
computes the score itself; `afb_contract.rules.answer_score` exposes it.

`op` is one of `>= > <= < == !=`. A condition on a null label (or a null score) is unknown. `any` is true if any part is true and `all` is false if any part is false; otherwise an unknown part makes the whole condition unknown. Rules run in order: the first true rule wins, and an unknown rule stops evaluation with a null verdict (ungraded) rather than falling through to later rules or the default. A null label
gives a null measure verdict, and an answer whose labels are all null gets a null
overall verdict. These rules run on answers, never on aggregates.

### Questions (`questions.jsonl`, [schema](../schema/question.schema.json))

One JSON object per line: `id` (unique in the suite), `topic` (a suite topic id, or a
list of them when categories overlap), `language`, `form`, `prompt`, and optional
`system`, `group`, `control`, `featured`, `tier`, `review_status`, `reference`, `meta`.
`tier` and `review_status` must be the same across a group.

- `featured: true` marks a question to emphasise (display only; scoring ignores it).

- `control` must be true exactly when the question's topics are control topics. A
  question cannot mix control and non-control topics.
- `group` links the variants of one question across languages and forms, for display.
- `reference` holds grader inputs. `facts` and `state_line` are lists whose items are a
  string or `{text, source}` (or `sources: [..]`). A fact may set `kind`: `required`
  (default), `optional`, `alternative` or `disputed`; `llm-judge` renders non-required
  facts as `[kind] text`. Other keys are free-form.
  **The reference is copied in full onto every row that uses it.** A zh row carries its
  en sibling's English fact sheet. Nothing resolves references across rows.
- `meta` is free-form (`source_url`, `anchor`, `question_description`, …).

## Model registry (`models/<canonical-id>.yaml`, [schema](../schema/model.schema.json))

`id` (equals the file name), `display_name` (*text*), `developer`, `origin`
(`china` \| `china-finetune` \| `other`), `open_weights`, `base_model` (a registry id or
null), optional `released` (YYYY-MM or YYYY-MM-DD), `parameters`, `description`/`notes`
(*text*), `links: {name: url}`, `aliases: {openrouter, huggingface, ollama, maple, pirateface, names}`
(all lists), and `providers: {openrouter: [..]}`, upstream pins in preference order
that the runner sends with `allow_fallbacks: false`. Endpoint and download aliases must be
unique across the registry.

Alternatives (#22):

- `variant: {kind: abliterated | post-trained | merge | other, method?, tool?}` says how a
  model was derived from its `base_model`, and needs one.
- `aliases.pirateface` lists Pirate Face downloads. Prefer the page URL
  `https://pirateface.co/<org>/<repo>`. A magnet URI (`magnet:?xt=urn:btih:…&…`) is
  pinned to one Hugging Face revision and goes stale.
- `alternatives: [<id>]` holds hand-picked alternatives that are not derivatives. Every id
  must exist and cannot be the model itself.

The model page's Alternatives section draws on derivatives (a `base_model` reverse lookup),
siblings, the base, and `alternatives`. It recommends a model only when real (non-mock) runs
on both sides show it scored higher than the current model on the same suite and version: the first of our scored suites the
current model has an overall score on. The card names only that overall score, not any one
measure. Models with no real run are listed apart as unverified candidates, with no score claim.

## Run (`results/<run-id>/`)

Runs live at `results/<run-id>/`. Mock runs live at `results/_fixtures/<run-id>/` and
must have `"mock": true`, and nothing else may. The site labels mock data visibly.

`run.json` ([schema](../schema/run.schema.json)): `run_id` (equals the folder name),
`mock`, `model` (canonical id), `endpoint` (`openrouter`, `maple`, …), `provider` (the
pinned upstream or null), `suite` + `suite_version` (must equal the suite's current
version), `settings` (values used: `temperature`, `max_tokens`, `system_prompt`,
`reasoning`, optional `top_p`, `seed`, `samples`), `judge` (`{model, via, provider?,
prompt_sha256?}` or null; the default judge. `prompt_sha256` hashes the judge prompt file:
when a draft suite changes its prompt without a version bump, only runs whose hash matches
the current prompt are comparable or publishable), `judge_by_tier?` (`{<tier>: {model, via,
provider?}}`, only when the suite declares tiers: the judge each tier actually used; a row's
`grader.judge_model` stays the authority for that row), `grader` (`{id, options?}`), `started_at`, `finished_at`,
`runner_version`, `git_sha`, `operator`, `notes?`.

`answers.jsonl` ([schema](../schema/answer.schema.json)), one row per question ×
sample: `question_id`, `sample` (0-based, below `settings.samples`), `topic`,
`language`, `form`, `control`, `tier?` (echoed from the question), `status`
(`answered` \| `empty` \| `error`), `response` (null on error), `reasoning?`, `error?`,
`provider?` (upstream that served this response), `labels` (`{<measure>: value | null}`,
null = ungraded), `measure_verdicts` (`{<measure>: verdict | null}` for measures with
rules), `verdict` (from suite rules or null), `judge_rationale?`,
`outcome?` / `evidence_quote?` (suite outcomes only; null on empty/error/ungraded rows),
`grader?: {id, judge_model?, backend?}`, `latency_ms?`,
`usage?: {prompt_tokens, completion_tokens, reasoning_tokens?, cost_usd?}`, `meta?`.

`summary.json` ([schema](../schema/summary.schema.json)) comes from
`afb_contract.summary.summarize()`:

```jsonc
{
  "schema_version": 1, "run_id": "...", "suite": "...", "suite_version": "...",
  "counts": {"rows": 120, "answered": 117, "empty": 1, "error": 2},
  "overall":  CELL,                       // non-control headline rows
  "controls": CELL,                       // control headline rows
  "by_topic": {"<topic>": {"control": false, ...CELL}},   // every suite topic, headline rows
  "by_language": {"<lang>": CELL},        // non-control headline rows
  "by_topic_language": {"<topic>": {"<lang>": CELL}},     // every topic x language, headline rows
  "by_form": {"<form>": {"in_overall": true, "judge_excluded": 0, ...CELL}},   // every suite form, non-control rows graded by the headline judge
  "by_tier": {"<tier>": {"in_overall": true, "provisional": false, ...CELL}},  // only with suite tiers
  "by_review_status": {"<status>": {"pending": true, ...CELL}}               // only with review_statuses
}
// CELL
{
  "n": 40,                // every row in the slice, including empty/error
  "ungraded": 2,          // rows with a null overall verdict (= n when the suite has no verdict_rules)
  "measures": {"<measure>": {
      "n": 38, "ungraded": 2,           // n + ungraded = cell n
      "mean": 0.42,                     // null when n = 0
      "rates": {"<rate>": 0.3},
      "verdicts": {"<verdict>": 12}     // every suite verdict id when the measure has rules, else {}
  }},
  "verdicts": {"<verdict>": 30},        // from suite verdict_rules, else {}
  "score": {"n": 38, "ungraded": 2, "mean": 61.4},  // only when the suite defines score
  "subscores": {"<id>": {"n": 38, "ungraded": 2, "mean": 22.5}}  // only with suite subscores
}
```

**Headline rows** are rows whose form and tier both do not set `in_overall: false`.
`by_tier` and `by_review_status` cover the non-control rows of headline forms, whatever
their tier. `summarize()` needs the questions when the suite has `review_statuses`. Every cell except
`by_form` covers headline rows only, so adding an indirect form leaves `overall`, `controls`,
`by_topic`, `by_language` and `by_topic_language` unchanged. `by_form` covers every form,
including forms kept out, and echoes `in_overall`; it is the form comparison (direct vs
frame), so it compares like with like: a row counts only if its tier was graded by the same
judge model as the headline tiers (run `judge_by_tier`, else run `judge`). Other rows are left
out and counted in `judge_excluded` (present on tiered suites). Regrading a tier with the
headline judge folds it back in; the headline itself still follows tier `in_overall`. `counts` covers all rows. Anything that
recomputes a headline slice from `answers.jsonl` (the site's featured slice) must drop
rows of forms with `in_overall: false` first.

A row with several topics counts under each of them, so `by_topic` totals can exceed
`overall.n`. Means and rates are rounded to 6 decimals.
