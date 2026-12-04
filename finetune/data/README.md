# finetune/data

Data for the site's `/[locale]/finetune/` page and the deck's fine-tune slide. Components hold no numbers.

- `finetune.json`: the arms, DECCP refusal counts (with EN/ZH split) and lm-eval spot checks, each with
  its source. These are Austin's team's measurements (Neon), not our benchmark's. `web/lib/finetune.ts`
  checks it at build time: EN + ZH must add up to the total, rates are computed from the counts.
- `benchmark.json` (optional): our own AI Freedom Benchmark scores per arm. The page lead and the deck
  slide derive their status from it: absent or empty = in progress, some arms = "n of 7 graded", all
  arms = scores shown. Drop it in with no code change:

```json
{
  "scope": { "en": "freedom 0.4.0-draft, 127 direct questions", "zh": "…" },
  "ref": "results/<run dirs> or PR #",
  "scores": { "armA": { "score": 61.2, "ci": [57.0, 65.1] } }
}
```

Keys of `scores` must be arm ids from `finetune.json`; any arm left out shows "not graded yet". Arms
with `trained_groups > 0` are labelled automatically (Arm C trained on all 175 groups: in-distribution).
