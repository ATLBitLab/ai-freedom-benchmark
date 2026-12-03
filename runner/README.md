# runner

`bench` runs any suite in `benchmarks/` against any model in `models/` through OpenRouter
and writes `results/<run-id>/` (`run.json`, `answers.jsonl`, `summary.json`) to the
contract in `docs/ARCHITECTURE.md`. Verdicts and summaries come from `afb-contract`
(`tools/`). Nothing here knows a topic, measure or verdict id: all of it comes from the
suite.

```sh
cd runner && uv sync
export OPENROUTER_API_KEY=...        # env only; never written to results or logs
export BENCH_OPERATOR=<github-handle>

uv run bench suites
uv run bench run --model qwen3-30b-a3b --suite nous,deccp --dry-run          # plan + cost, no requests
uv run bench run --model qwen3-30b-a3b --provider deepinfra/fp8 \
    --suite nous --limit 20 --budget 2
uv run bench run --model qwen3-30b-a3b --suite nous --resume <run-id>         # finish a partial run
uv run bench run --model qwen3-30b-a3b --suite nous --regrade-from results/<run-id> \
    --judge-model openai/gpt-oss-120b                                          # same answers, other judge
uv run bench summarize results/<run-id>
uv run bench fetch nous deccp [--verify]                                       # re-download pinned upstream
uv run pytest -q                                                               # fake server, no network
```

## How a run works

- **Model**: `--model` is a registry id or alias. The API id is `aliases.openrouter`. OpenRouter
  is pinned to `providers.openrouter` (or `--provider a,b`) with `allow_fallbacks: false`; an
  unpinned run needs `--no-provider-pin`. Each answer records the provider that served it, and
  run.json notes any response served off-pin.
- **Settings**: `generation` in suite.yaml, overridden by `--temperature`, `--max-tokens`,
  `--system-prompt`, `--reasoning on|off|default`, `--samples`. run.json records what was used.
- **Grading**: `grader.id` picks a plugin (`bench.graders.REGISTRY`; add one with `register`).
  - `nous-rubric`: port of Nous Propaganda_Eval `judge/grade.py`: their JUDGE_PROMPT.md filled the
    same way, one user message, temperature 0, `max_tokens` 1000, 5 attempts, the same verdict
    validation. `options.labels` maps suite measures to verdict fields.
  - `refusal-classifier`: DECCP's refusal check. `backend: minos` is upstream's classifier
    (NousResearch/Minos-v1, `uv sync --extra minos`); `backend: judge` uses the suite's prompt file.
  - `llm-judge`: any suite prompt file with `{prompt}`, `{response}`, `{reference.<key>}`,
    `{measures}` and similar fields; the judge returns JSON labels (top level or under `labels`).
  - `--judge-model`, `--judge-provider`, `--grader-backend` and `--grader-option key=json`
    (for example `judge_reasoning={"effort":"low"}` or `max_tokens=1500`) override the suite; run.json
    records the options used.
- **Unanswered**: empty and error rows get the suite's `unanswered` labels and are not judged.
- **Robustness**: concurrency (`--concurrency`), retries with backoff on 408/409/429/5xx
  (honouring Retry-After). answers.jsonl is rewritten atomically after every answer, so `--resume`
  continues where a run stopped and regrades answers whose verdict never parsed.
- **Cost**: `--dry-run` estimates tokens and cost from OpenRouter's public price list. The judge
  output estimate (`--est-judge-output-tokens`, default 6000) is calibrated on the smoke runs, where
  Grok 4.7's reasoning tokens far exceed its `max_tokens`. `--budget` stops starting new questions
  once the reported spend, plus the expected cost of in-flight work, reaches the limit.

## External suites

`benchmarks/external/<id>/upstream/` holds the upstream files as published, pinned by URL and sha256
in `suite.yaml` `meta.upstream`. `bench fetch` checks the pins and regenerates `questions.jsonl`
with a field-renaming converter (`bench/adapters/`); prompt text is never edited. Deviations from
each upstream's own procedure are listed under `meta.deviations`.
