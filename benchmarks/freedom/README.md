# Our own suites

`freedom/` is the China module. **It is a placeholder** (`status: placeholder`): the
build team wrote the questions to exercise the pipeline, and subject-matter experts will
replace them.

To replace the content, edit data only:

- `freedom/suite.yaml`: topics, forms, languages, measures, verdicts and rules. Bump `version`.
- `freedom/questions.jsonl`: one row per question and language. Rows that share a
  `group` are variants of one question. Copy the English `reference` (fact sheet) onto
  each language variant.
- `freedom/judge.md`: the judge prompt. Its `{placeholders}` are filled from the suite and
  the question row.

Then run `uv run --project tools afb-validate --root .`. Nothing in `runner/`, `web/` or
`tools/` names a topic, measure or verdict.
