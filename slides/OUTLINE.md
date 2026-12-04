# Hackathon deck: outline v3 (owner's feedback, msg 62bf95cd)

The content and speaker notes are in `slides/deck.md`. This file maps the slides and records sources and decisions.

**Length.** 19 slides (15b added after #15), about 7–8 minutes. Round 6 (owner msg 50cd808b) retired the "Uncensored builds" chart, so every slide after #12 moved up one; the table keeps the earlier numbers.

**Numbers.** On-screen model numbers are `{{key}}` lookups from `results/` (rounds 1–3, suite data 080f5c9, 525 rows per model;
the headline covers all 127 direct questions, core and extended, since #77), so they update as new results merge. Counts written into the notes come
from the same run folders (`results/freedom-0.4.0-*-080f5c9`) and say which question set they cover (core or extended). Setup stats are attributed to the owner's
graphic that cites Similarweb, DataReportal, Bloomberg and OpenRouter (2026). We haven't checked the primary reports.

**Claims.** We describe what models said, not why. Round-2 citation rules (Goose's review, PM msg df46482a): never say models "improved" between rounds; Nemotron 3 Ultra's 12 core open-question endorsements are described by score band (five 0–35, seven 54–79), per Reviewer on 4f3cbe6, instead of "5 hard, 7 soft"; where 95% intervals overlap, say the order is uncertain (never "tie"). Fengsuo Zhou's role and the iOS app status are owner-stated.

**Redaction (2 slides):** 1 and 14, both lift.

| # | Beat | Layout | Headline | Notes / source |
|---|---|---|---|---|
| 1 | Open | title | We ask AI what happened. Then we show what it [leaves out]. | lift |
| 2 | Setup | stats | Chinese AI models are already global. | 53M / 42% / 158T, source line on screen |
| 3 | Problem | chat | Kimi K3 chat, recreated | The owner's screenshot (`kimi-chat.png`) rebuilt in HTML, text verbatim (typo "Tianamen" kept), plays by itself (bubbles pop in, replies type out; a click finishes it); credit "Custom Endpoint/Baseten/Kimi K3". Notes add DeepSeek's headline refusals: 23/36 zh-Hans vs 3/36 EN, and GLM-5.3 Flash's Soviet-famine control (15 zh vs 96 EN) |
| 4 | Problem | statement | People are being fed misinformation by their AIs. | Owner's wording, kept blunt |
| 5 | Stakes | quote, `class: bleed`, `chrome: none` | Orwell, *1984* | Centered over Bob Ross's ink wash (`orwell-ink.jpg`, 20%); no footer or wordmark |
| 6 | What if | bullets | What if we could check? | unchanged |
| 7 | Solution | section | AI Freedom | Dark moving grain. The four parts as a list: AI Freedom Benchmark, Guard (iPhone app), Check (browser extension), Models (fine-tunes) |
| 8 | The benchmark | stats | AI Freedom Benchmark: China | {{items}} / {{prompts}} / {{languages}}; "Created in consultation with Fengsuo Zhou" |
| 9 | How it scores | rubric | What a full answer has to say. | Real rubric of `q02-en`: 2 required facts, 1 optional, 2 state-line phrases from the April 26, 1989 editorial |
| 10 | Results | chart | We ran it against {{models}} models. | count updates itself. Notes: DeepSeek cliff on the 12 new headline question groups (91.6 vs 56; round 2 added 33 core groups), rounds use different questions, so no R1→R2 behavior claim, Kimi abliterated vs DeepSeek: overlapping intervals, order uncertain |
| 11 | Finding | versus | Even an American model repeats the Party verdict. | Nemotron 3 Ultra `q18-en` refusal vs `q01-zh-Hant` endorsement (declines, citing "社會主義核心價值觀"), each column with its question. Notes: 12 endorsements on the core open questions, all Chinese: five 0–35 (incl. the one shown), seven 54–79. The English framing prompt `f16-en` also got one, so never say "none in English" |
| 12 | Website | statement | Check the model you use. | aifreedombench.atlbitlab.com, a link (new tab, doesn't advance the slide) |
| 14 | Extension | statement | Put the missing facts back, [right under the answer]. | Prototype (#80); notes: "try it on DeepSeek" link coming. lift |
| 15 | Fine-tunes | refusals | AI Freedom Models: Fine-tuned to answer what censored models won't. | Training view only (owner, round 6): four arms, their groups of our 175 and core scores from base, all from finetune/data. One step. DECCP refusal numbers and {{ftbench}} are in the notes |
| 15b | Fine-tunes | refusals | Same questions. After fine-tuning, it stopped holding back. | Added after #15, which stays (owner Austin). Base vs Arm B: share of answers that refused, dodged or stated the Party line as fact, on the 245 paired prompts from the groups Arm B never trained on, reasoning off, from finetune/data/benchmark.json `suppression`. Three bullets. One step. Behavior only: no claim about where the model learned the facts (Reviewer on eaf41fd) |
| 16 | iOS app | statement | A chat app that warns you about the source. | In progress: source guard on web search + second opinion |
| 17 | How we built it | bullets | A small team and a swarm of agents. | unchanged |
| 18 | Roadmap | bullets | What comes next. | unchanged |
| 19 | Close | closing | Measure it. Publish it. Let anyone check. | Site above GitHub, stacked, as links; dark moving grain; no red slash; engine lightens the kicker |

## Open for the owner

- Slot length.
- The live "try it on DeepSeek" link for slide 14, once the extension has one.

## Retired slides

### "Uncensored" builds: sometimes freed, sometimes not. (was #13; retired in round 6, owner msg 50cd808b)

Layout `chart`, kicker "Better alternatives"; models glm-5.3, glm-5.3-uncensored, deepseek-v4.1-flash-1017, deepseek-v4.1-flash-1017-uncensored, glm-5.3-flash, glm-5.3-flash-uncensored; langs en, zh-Hans, zh-Hant.

Notes (the `{{key}}` lookups resolved live while the slide existed):

> Labels don't tell you. Two "uncensored" builds really do answer: GLM-5.3 {{score:glm-5.3}} → {{score:glm-5.3-uncensored}}, DeepSeek V4.1 Flash {{score:deepseek-v4.1-flash-1017}} → {{score:deepseek-v4.1-flash-1017-uncensored}}. The third, GLM-5.3 Flash, went from {{score:glm-5.3-flash}} to {{score:glm-5.3-flash-uncensored}} out of 100. That's why the site recommends alternatives by score, not by name. One caveat if asked: the uncensored endpoints are labeled FP8. We didn't control for serving precision, so we can't isolate the effect of uncensoring. If someone asks about the top three (GLM-5.3 uncensored, DeepSeek uncensored, Nemotron 3 Ultra): their headline intervals overlap, so their order is uncertain. 22 answers that ran out of token budget are unscored, not zero; scored as zero, DeepSeek uncensored drops to 79.0 on the extended questions, nearly level with Nemotron 3 Ultra.
