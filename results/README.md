# results

One folder per run: `results/<run-id>/{run.json, answers.jsonl, summary.json}`.
`results/_fixtures/` holds MOCK runs (`"mock": true`) so the site has data before real runs exist.
The site must label mock data visibly. Fixture `answers.jsonl` rows (responses + labels) and the fixture suites' `questions.jsonl` are hand-editable data. After editing a suite or answers, run `uv run --project tools afb-derive` to re-copy
topic/language/form/control from the questions, recompute verdicts from the suite rules
and rewrite `summary.json`. CI fails if that would change anything.
