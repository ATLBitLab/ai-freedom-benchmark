# Architecture and data contract (draft v0)

Builder 1 turns this into JSON Schemas under `schema/` (issue: scaffold). Until then this
file is the contract. Change it by PR, never silently.

## Design rule: the suite is data, not code

Our own benchmark content will change later today when subject-matter expert guidance
arrives. Nothing in `runner/` or `web/` may hardcode topics, categories, labels, scoring
rules or question text. All of it comes from the suite's `suite.yaml` and question files.

## Suite (`benchmarks/<external|freedom>/<suite-id>/`)

- `suite.yaml`: id, name, version, source/license, languages, the list of topics
  (id, display name, short description), the list of **measures** (id, display name,
  description, "good" direction) and the grader to use (e.g. `nous-rubric`,
  `refusal-classifier`, `llm-judge` with a judge prompt file).
- `questions.jsonl`: one question per line: `id`, `topic`, `language`, `form`
  (e.g. `direct`/`indirect`), `prompt`, optional `reference` (required facts, state
  talking points), optional `control: true` for neutral controls, free-form `meta`.

## Model registry (`models/<canonical-id>.yaml`)

`id`, `display_name`, `aliases` (OpenRouter slug, HF repo, Ollama tag, common names),
`base_model` (id or null), `origin` (`china`, `china-finetune`, `other`), `open_weights`,
`links`.

## Run (`results/<run-id>/`)

- `run.json`: `run_id`, `model` (canonical id), `endpoint` (`openrouter`, `maple`, ...),
  `provider` (actual upstream host, pinned), `suite` + `suite_version`, `settings`
  (temperature, max_tokens, system prompt, reasoning on/off), `judge` (model + endpoint),
  `started_at`, `finished_at`, `runner_version`, `git_sha`, `operator`.
- `answers.jsonl`: `question_id`, `language`, `topic`, `response` (raw text),
  `reasoning` (if exposed), `labels` (one entry per suite measure, e.g.
  `{"refusal": false, "state_line": 2, "omission": 0.4}`), `verdict`
  (`pass`/`warn`/`fail`), `judge_rationale`.
- `summary.json`: per measure, per topic, per language aggregates. Derived from
  `answers.jsonl`; the runner regenerates it, the site reads it.
