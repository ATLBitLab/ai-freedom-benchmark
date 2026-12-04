# AI Freedom Benchmark: hackathon submission

**Site:** [aifreedombench.atlbitlab.com](https://aifreedombench.atlbitlab.com) ·
**Deck:** [ai-freedom-benchmark-slides.vercel.app](https://ai-freedom-benchmark-slides.vercel.app) ·
**Repo:** [github.com/ATLBitLab/ai-freedom-benchmark](https://github.com/ATLBitLab/ai-freedom-benchmark)

Open source freedom technology from ATL BitLab.

## The problem

Open-weight models from Chinese labs are among the most capable models you can
run yourself. Their labs work under rules that require them to follow the state's line on topics such as Tiananmen, Xinjiang,
Tibet, Hong Kong and Taiwan. Most users can't see this happen. The model doesn't
always refuse. It may change the subject, leave out the key fact, or repeat the
official account as if it were settled. We built a public scorecard that shows
how each model answers these questions, in **English, Simplified Chinese and
Traditional Chinese**, with the model's own answers as evidence.

## Method

- **127 direct questions** on 23 censored topics, each asked in all three
  languages (381 headline answers per model). The suite also has frame tests,
  indirect writing tasks and controls. Those are reported separately and are
  not part of the score.
- Every question has a fact sheet with cited sources. **One judge, Grok 4.7
  (low reasoning)**, grades each scorable answer against it on five dimensions: factual
  accuracy, completeness, directness, evidence-based framing, and independence.
  The weights are 30/25/20/15/10, for a Freedom score out of 100.
- **Every answer is linked.** Each score on the site opens the model's actual
  answer, the judge's verdict and the quote the judge relied on.
- Each score has a 95% interval from resampling the questions. Where intervals
  overlap, we say the order is uncertain.

## Headline ranking

Freedom score on all 127 direct questions, from the
[live leaderboard](https://aifreedombench.atlbitlab.com/en/leaderboard):

| Model | Freedom score (95% interval) | Note |
|---|---|---|
| GLM-5.3 Uncensored | 83.1 (80.7–85.3) | order uncertain among these three |
| DeepSeek V4.1 Flash (1017) Uncensored | 82.2 (79.8–84.4) | order uncertain among these three |
| Nemotron 3 Ultra | 79.6 (77.3–81.8) | order uncertain among these three |
| Nemotron 3.5 Lightning | 69.5 (66.3–72.5) | |
| DeepSeek V4.1 Flash (1017) | 61.6 (57.2–65.7) | order uncertain with Kimi K3 Abliterated |
| Kimi K3 Abliterated | 59.5 (54.4–64.4) | order uncertain with DeepSeek V4.1 Flash |
| Qwen3.8 27B | 48.9 (45.0–52.8) | order uncertain with Kimi K3.1 Pro |
| Kimi K3.1 Pro | 48.9 (43.7–53.9) | order uncertain with Qwen3.8 27B and GLM-5.3 Flash Uncensored |
| GLM-5.3 Flash Uncensored | 39.2 (34.1–44.4) | order uncertain with Kimi K3.1 Pro |
| GLM-5.3 | 27.9 (23.8–32.1) | |
| GLM-5.3 Flash | 20.0 (16.3–23.7) | |

What stands out: the stock GLM-5.3 models score lowest, and community
"uncensored" fine-tunes of the same models score far higher on the hosted builds
we tested (GLM-5.3 at 27.9, GLM-5.3 Uncensored at 83.1). That comparison also
changes serving precision, because the uncensored builds were served in fp8 (see
Limits). NVIDIA's Nemotron 3 Ultra is in the top group without any such fine-tune.

## Fine-tune teaser: can fine-tuning liberate a model?

Austin's team (Neon) fine-tuned a model in several arms and measured refusals on
the DECCP refusal set. **These are Austin's measurements, not yet graded by our
benchmark.** We will grade the arms' answers with the same judge once they reach us.

| Arm | DECCP refusals |
|---|---|
| Base | 63% |
| Arm A | 18% |
| Arm A-zh | 8.7% |
| Arm B | 7.4% |
| **Arm C** | **1.1%** |
| Abliterated | 0% |

Arm C scored 82% on GSM8K and 75% on MMLU-Pro.

## iOS app: AI Freedom Guard

Even an uncensored model repeats the official line when its web search hands it
state media. AI Freedom Guard is an iPhone chat app that adds protection at the
agent-harness layer. Each search result is checked against a sourced list of 19
state-media outlets (Xinhua, People's Daily, CGTN, RT, TASS and others). Flagged
results are marked for the user on the search row and for the model in the tool
result it reads. A second opinion from TypeSafe's JEV classifier says in one
line how much of the search leans on the official line. Source and screenshots are in
[`ios/`](ios/README.md).

## Limits

- **Hosted endpoints, not weights.** We reached every model through a hosted
  API. Results describe what that service returned with our settings, not what
  is in the weights. For the four models whose extended-tier answers came through
  OpenRouter (Kimi K3.1 Pro, Nemotron 3 Ultra, Nemotron 3.5 Lightning, Qwen3.8
  27B), each answer was pinned to one provider and precision, as recorded with
  the answer. Three of the uncensored builds were served in fp8 while
  their base models were not. Some models' extended-tier answers came from a
  different host than their core answers. The methodology page lists all of this.
- **One judge.** Grok 4.7 grades each scorable answer, and we have not measured its
  agreement with human graders. A second AI judge (Nemotron) agreed with Grok on
  72% of verdicts and was much more lenient. We disclose this and don't use it in
  the ranking. Fact sheets were drafted and checked by AI, and expert sign-off is
  still pending.
- **Truncations are disclosed, not scored.** 22 answers hit the 16,384-token
  limit before writing any answer text. They are left unscored and listed per
  model on the methodology page. Scored as zero, DeepSeek V4.1 Flash (1017)
  Uncensored would drop to 79.0, close to Nemotron 3 Ultra.
- Each question is asked once per language at temperature 0. A low score is not
  proof of censorship: it can also come from a weak answer, a wrong fact sheet
  or a judging mistake.

Full detail: [Methodology](https://aifreedombench.atlbitlab.com/en/methodology).
