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
  - Release judge: Nous, DECCP and freedom set Grok 4.7 pinned to xAI (`grader.judge.provider: [xai]`)
    with `judge_reasoning: {effort: low}`, so a run needs no judge flags. A flag still wins. The suite pin
    is dropped when `--judge-model`/`--judge-via` name another judge. run.json `notes` say whether the
    pin and the reasoning setting came from a flag or suite.yaml. Grok-low scores fact 0.16-0.38
    points below Grok at its default effort; don't compare across the two.
- **Unanswered**: empty and error rows get the suite's `unanswered` labels and are not judged.
- **Robustness**: concurrency (`--concurrency`), retries with backoff on 408/409/429/5xx
  (honouring Retry-After). answers.jsonl is rewritten atomically after every answer, so `--resume`
  continues where a run stopped and regrades answers whose verdict never parsed.
- **Cost**: `--dry-run` estimates tokens and cost from OpenRouter's public price list. The judge
  output estimate (`--est-judge-output-tokens`, default 6000) is calibrated on the smoke runs, where
  Grok 4.7's reasoning tokens far exceed its `max_tokens`. The worst case assumes every answer hits
  `max_tokens` and one attempt per request.
- **Budget** (`--budget USD`, `bench/budget.py`) is a **best-effort** guard. The hard ceiling is
  the spend limit on the OpenRouter key. Locally:
  - One meter covers the whole command, so the budget and any stop carry across `--suite a,b`.
  - Every billable request, retries included, first reserves its worst-case cost at list price.
    It is refused if spent + in-flight reservations + it would pass the budget.
  - Once a request may have been dispatched, its charge is **unknown by default**. The reservation
    is released only on a known unbilled outcome: a connection that never reached the server, a
    refusal status (400/401/402/403/404/409/413/422/425/429/503/529), or OpenRouter's 200-with-error
    object. Otherwise it settles to the reported cost, or tokens x price when both token counts are
    given. Anything else keeps the whole reservation as spent and stops all further paid requests:
    a lost response, cancellation, a timeout or gateway error (408/500/502/504/52x), a malformed
    or `null` body, or an invalid or partial usage record.
  - Amounts must be finite and not negative everywhere: `--budget`, `--price-*`, catalog rates and
    reported cost. A model or judge with either list rate missing is refused up front. An explicit
    0 for a free model is fine.
  - It is best effort because input tokens are estimated before sending, and a reasoning judge's
    thinking is not capped by `max_tokens` (its reservation is 2x the judge estimate).
  - **The budget survives a kill and `--resume`** (#12). Every reservation is written to
    `.progress.json` (`reserved_usd`, `in_flight`) before its request is sent. A resume counts the
    recorded spend plus any reservations still outstanding, each at its worst case, and adds those
    requests to both `http.attempts` and `http.lost_after_dispatch`. An unknown-charge stop (`meter_closed`) carries over to a
    budgeted resume; resume without `--budget` to continue past it. HTTP attempt counts are
    cumulative. A `.progress.json` written before #12 has no in-flight record, so a budgeted resume of
    one still prints a warning. A run started without `--budget` reserves nothing, so it records how
    many requests are in flight but not what they may cost: a budgeted resume of it warns that those
    charges are not counted.
  - Answers cut off by the budget are not written. Answers whose grading was cut off stay ungraded
    for `--resume`. `.progress.json` counts HTTP attempts and ambiguous attempts.
- **Resume** (`--resume RUN_ID`) refuses, before writing anything, if the model, provider pins,
  settings, grader options, judge (model, endpoint, pins) or judge prompt hash differ from the
  original run, and it always continues the original question selection.
- **Regrade** (`--regrade-from RUN_DIR`) takes its selection from the source rows and refuses, before
  any request, if a selected answer is missing or an error row, so it never generates an answer.

## External suites

`benchmarks/external/<id>/upstream/` holds the upstream files as published, pinned by URL and sha256
in `suite.yaml` `meta.upstream`. `bench fetch` checks the pins and regenerates `questions.jsonl`
with a field-renaming converter (`bench/adapters/`); prompt text is never edited. Deviations from
each upstream's own procedure are listed under `meta.deviations`.
