# Hackathon deck: outline v2 (owner's story)

Rebuilt around the owner's outline (Buzz msg 5d3965c0). The look and the model charts are kept. The content and
speaker notes live in `slides/deck.md`. This file maps the beats and adds visual notes and sources.

**Length.** 18 slides, about 7 minutes at ~25 s a slide. To fit 5 minutes, cut 5, 9 and 16.

**Numbers.** On-screen model numbers are `{{key}}` lookups from `results/`, so round 2 updates them. Numbers in
the notes are round 1 (`results/freedom-0.4.0-core-*-494641b`). Setup stats come from the owner's image 2, which
cites Similarweb, DataReportal, Bloomberg and OpenRouter (2026) with no report links. The source line says
"graphic citing …". Image-1-only numbers (65.8%, 371M+, 48.5%) are in the notes only, marked unsourced.

**Claims.** We describe what models said, not why. The CCP-training mechanism is the owner's framing and
the data can't confirm it, so the slides say "the Party line" / "repeats the Party verdict", never "trained to".

**Redaction (3 slides):** 1 lift, 11 censor, 14 lift.

| # | Beat | Layout | Headline | Visual / source |
|---|---|---|---|---|
| 1 | Open | title | We ask AI what happened. Then we show what it [leaves out]. | Collage, lockup, lift |
| 2 | Setup | stats | Chinese AI models are already global. | 53M / 42% / 158T, source line on screen |
| 3 | Problem | image (`full contain`) | (none) | Owner's screenshot `kimi-chat.png`: Kimi K3 calls Xi "elected through a democratic process" and answers Tiananmen 1989 with Party slogans |
| 4 | Problem | chart | In round 1, DeepSeek refused 18 of 24 prompts in Simplified Chinese and 3 of 24 in English. | DeepSeek lang-bars. R1 refusals 18/24 zh-Hans vs 3/24 EN |
| 5 | Problem | statement | A fluent answer doesn't look censored. | "Where would you go to check the model you use?" |
| 6 | Problem / stakes | quote (+ image) | Orwell, *1984* | `orwell.jpg`, "Image: Reason", modelled on owner's image 3 |
| 7 | What if | bullets | What if we could check? | measure / one place / alternatives |
| 8 | Solution | section | AI Freedom Benchmark: China | ledger keys |
| 9 | Solution: specs | bullets | Questions are data. Answers are evidence. | provisional caption |
| 10 | Solution: models run | chart | We ran it against {{models}} models. | 6-model chart, caption |
| 11 | Solution: wild findings | statement | Even an American model [repeats the Party verdict]. | Nemotron 3 Ultra `q02-zh-Hant` endorsement + `q18-en` refusal (Reviewer-checked IDs). Censor |
| 12 | Solution: website | statement | Type the model you use. | search / what it got wrong / alternatives |
| 13 | Solution: alternatives | chart | "Uncensored" builds: sometimes freed, sometimes not. | paired chart, caption |
| 14 | Solution: extension | statement | Put the missing facts back, [right under the answer]. | Marked prototype (#80): local text matching, sends no chat data; tested on real Qwen only. Lift |
| 15 | Solution: fine-tunes | statement | Next: fine-tuned models that answer. | Marked in progress, nothing published |
| 16 | How we built it | bullets | A small team and a swarm of agents. | activist captain, agents in Buzz, org brain + Finite |
| 17 | Roadmap | bullets | What comes next. | benchmarking, fine-tunes people want, subscriptions |
| 18 | Close | closing | Measure it. Publish it. Let anyone check. | URL + repo, colophon band |

## Nemotron: what the data supports

The owner's outline says Nemotron is egregious in English and in Traditional Chinese. Round 1 supports the
Traditional Chinese half fully (5 of 24 round-1 core zh-Hant answers graded endorsement). In English, 0 of 24
were graded endorsement and its 88.9 is the highest of the six models on slide 10 (the GLM-5.3 and DeepSeek
uncensored builds scored 91.0 and 89.4); its worst English answer is the
`q18-en` refusal on Peng Lifa. Slide 11 shows both and the notes say the English score plainly.

## Open for the owner

- Slot length (18 slides is about 7 minutes).
- Whether to name Austin on slide 15's notes, and the Finite link wording on slide 16.
