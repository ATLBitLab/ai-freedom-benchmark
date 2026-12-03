# results

One folder per run: `results/<run-id>/{run.json, answers.jsonl, summary.json}`.
`results/_fixtures/` holds MOCK runs (`"mock": true`) so the site has data before real runs exist.
The site must label mock data visibly. Regenerate a summary with
`uv run --project tools afb-summarize results/<run-id>`.
