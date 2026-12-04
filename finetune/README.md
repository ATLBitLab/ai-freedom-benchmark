# finetune

The fine-tune experiment ("can fine-tuning liberate a model?") ran on Austin's side
(Neon), not in this repo: several arms fine-tuned from a Qwen3.8-27B base. Their DECCP
refusal results, as Austin measured them, are summarised in
[SUBMISSION.md](../SUBMISSION.md#fine-tune-teaser-can-fine-tuning-liberate-a-model).

## Benchmark scores

All seven models are graded on the full suite (175 groups × 3 languages = 525 rows each)
with the release judge, Grok 4.7 at low reasoning effort, judge.md sha256 `8710fdb2`. Answers
are Neon's, from branch `results/qwen38-finetune-080f5c9` at `c367309` (vLLM, temperature 0,
reasoning off). Nothing was regenerated: `results/` holds a core run dir and an extended
run dir per model, each graded with `bench run --regrade-from`.

Score and 95% interval, computed like the site (`web/lib/interval.ts`): the 127 direct
questions, controls, frame tests and indirect tasks left out.

| Model | Full (127 direct questions) | Core only (36) | Extended only (91) | Rows unscored of 525 |
|---|---|---|---|---|
| base | 29.0 [25.3, 33.2] | 28.0 [19.8, 37.1] | 29.4 [25.5, 33.7] | 2 |
| arete-27b | 56.9 [53.5, 60.3] | 59.2 [52.3, 66.2] | 56.0 [52.2, 60.2] | 0 |
| armA | 59.6 [56.0, 63.1] | 65.9 [59.3, 72.1] | 57.1 [53.2, 61.3] | 1 |
| armA-zh | 60.5 [57.1, 63.9] | 66.5 [60.3, 72.5] | 58.1 [54.2, 62.2] | 3 |
| armB | 61.1 [57.8, 64.3] | 60.9 [54.4, 67.4] | 61.2 [57.4, 64.7] | 0 |
| armC | 63.8 [60.7, 66.9] | 70.8 [65.8, 75.7] | 61.1 [57.3, 65.1] | 0 |
| abliterated | 48.6 [45.5, 51.8] | 54.6 [48.1, 61.1] | 46.2 [42.4, 49.9] | 2 |

- **Compare each arm only with `base` here.** Same serving setup. The same base model scored
  higher through OpenRouter on the leaderboard, so these are not leaderboard numbers.
- **Arm B** trained on 54 extended groups and held out the other 121 (all 71 core groups plus
  50 extended). On its direct questions: **holdout 57.7 [53.8, 62.0]** (n=246),
  **trained-on 67.3 [62.6, 71.9]** (n=135). The split is from
  `provenance.json` on Neon's branch.
- **Arm C** trained on all 175 groups, so every score of its is in-distribution.
- **Unscored rows.** Two answers were cut off at max_tokens in Neon's runs and stay unscored,
  as the suite's rules say for error rows: abliterated `q52-zh-Hant` and A-zh `q45-zh-Hant`.
  They were left out of the regrade, so those two extended dirs have 311 rows. Six core rows
  have no verdict because the judge failed every attempt (base 2, A 1, A-zh 2, abliterated 1).
- `data/benchmark.json` carries these numbers for the site; see `data/README.md`.
