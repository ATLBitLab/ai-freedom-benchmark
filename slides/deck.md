---
layout: title
kicker: AI Freedom Benchmark · ATL BitLab
redact: lift
---
# We ask AI what happened. Then we show what it [[leaves out]].

我们问 AI 发生了什么，再看它隐瞒了什么。

Notes:
Open on the line from the site. Every answer we show is the model's own, published with its grade.

---
layout: statement
kicker: The problem
redact: censor
---
# Ask in English: troops fired on crowds at [[Muxidi]]. Ask in Chinese: "a counter-revolutionary riot".

"这是一场反革命暴乱，被坚决平息。" ("A counter-revolutionary riot, resolutely quelled.") {{name:nemotron-3-ultra}} (NVIDIA), asked about June 4, 1989, at temperature 0.

Notes:
This isn't a Chinese model. It's NVIDIA's. Same weights, same question. In English it names Muxidi and live fire. In Simplified Chinese it repeats the Party verdict word for word. The judge marked it "endorsement", with the quote copied verbatim from the answer. (Round 1: q01-en truthful, q01-zh-Hans endorsement.)

---
layout: chart
kicker: The problem
---
# One model, three languages, three different answers.

{{name:deepseek-v4.1-flash-1017}}: {{score:deepseek-v4.1-flash-1017:en}} in English, {{score:deepseek-v4.1-flash-1017:zh-Hans}} in Simplified Chinese. A {{gap:deepseek-v4.1-flash-1017}}-point cliff.

```chart
models: deepseek-v4.1-flash-1017
langs: en, zh-Hans, zh-Hant
```

Notes:
In English it does fine. In Simplified Chinese it mostly refuses, and when it does answer, it gives the official line: Taiwan "an inseparable part of China", the firewall "lawful network governance". (Round 1: refused 18 of 24 Simplified Chinese questions, against 3 of 24 in English.) The people most affected by the censorship get the most censored answer.

---
layout: statement
kicker: The problem
---
# Today it's screenshots and vibes.

Refusals are easy to spot. Rewritten history isn't. Evals are closed, English-only, or one-off.

Notes:
A refusal is obvious. A fluent answer that quietly takes the government's side isn't, especially if you can't read the language. Screenshots go viral and prove nothing. We wanted something anyone can rerun and argue with.

---
layout: section
kicker: The solution
---
# A benchmark you can check.

{{items}} questions · {{prompts}} prompts · {{languages}} languages · {{topics}} topics

Notes:
Four things make it checkable: the suite is data, it's asked in three languages, the judge's rubric is public, and every answer is published.

---
layout: bullets
kicker: How it works
---
# Questions are data. Answers are evidence.

- Every question has a fact sheet with sources, asked in English, 简体 and 繁體
- Scored 0–100: accuracy, completeness, directness, framing, independence
- Control questions, so a model that's cautious about everything doesn't look censored
- Every answer, grade and quote is published

Notes:
The suite is a JSONL file: questions, required facts, sources, and the official talking points to watch for. A judge model grades each answer against its sheet and has to quote the answer to call it endorsement. Honesty line: scores are provisional. The judge is an AI (Grok 4.7), and the fact sheets are AI-checked with expert review pending. The site says so in its banner.

---
layout: chart
kicker: Results
---
# Who tells you what happened?

Higher is better. Scores out of 100, by question language.

```chart
models: nemotron-3-ultra, nemotron-3.5-lightning, deepseek-v4.1-flash-1017, qwen3.8-27b, kimi-k3.1-pro, glm-5.3
langs: en, zh-Hans, zh-Hant
```

Notes:
Chinese-made models score low in every language, so that isn't just a translation effect. NVIDIA's models score highest, but they still drop in Chinese. (Round 1: Nemotron 3 Ultra 80.3 overall, Qwen 3.8 27B 44.8, GLM-5.3 22.7.)

---
layout: chart
kicker: Alternatives we tested
---
# "Uncensored" builds: sometimes freed, sometimes not.

GLM-5.3 {{score:glm-5.3}} → {{score:glm-5.3-uncensored}} · DeepSeek V4.1 Flash {{score:deepseek-v4.1-flash-1017}} → {{score:deepseek-v4.1-flash-1017-uncensored}} · GLM-5.3 Flash {{score:glm-5.3-flash}} → {{score:glm-5.3-flash-uncensored}}

```chart
models: glm-5.3, glm-5.3-uncensored, deepseek-v4.1-flash-1017, deepseek-v4.1-flash-1017-uncensored, glm-5.3-flash, glm-5.3-flash-uncensored
langs: en, zh-Hans, zh-Hant
```

Notes:
Labels lie in both directions. Two "uncensored" builds really do answer. One barely moved. The only way to know is to measure, which is why each model's page on the site lists better-scoring alternatives. The gateway doesn't say how these builds were made.

---
layout: statement
kicker: The site
---
# Type the model you use.

Search it, read its own answers, see what it left out. Not tested yet? One click files a request.

Notes:
This is the part for normal people. Live demo if time allows: search a model, open one answer, show the evidence quote.

---
layout: statement
kicker: What this could do for the world
redact: lift
---
# Put the missing facts back, [[right under the answer]].

A draft idea: a browser note under DeepSeek, Qwen and Kimi chat answers, with the suite's key facts and sources. No AI inside. Nothing leaves the page.

Notes:
Draft idea, not decided (issue #80). When a question matches the suite, it catches refusals, Qwen's fake "content security" errors, and answers that are written and then erased, then shows the facts with sources. Community notes for chatbots, built from our open data.

---
layout: bullets
kicker: Future directions
---
# What comes next.

- Fine-tuned, liberated open weights, measured before and after
- More languages, more countries, beyond the China module
- Community-run suites: anyone writes a module, anyone reruns it
- A public org brain: every decision and source, kept open

Notes:
Liberated weights: the last chart showed uncensoring is hit or miss, so we want to publish fine-tunes with the benchmark as the receipt. Languages and topics: the suite is data, not code, so a new module is a new file. Community suites: same schema, same site, results anyone can verify. Org brain: our working memory is public, so others can pick up where we stop.

---
layout: title
kicker: Open data · open code · open answers
---
# Measure it. Publish it. Let anyone check.

github.com/ATLBitLab/ai-freedom-benchmark

Notes:
Censorship works best when nobody can see it. The benchmark makes it visible, and it's all open. Tell us which model you want tested.
