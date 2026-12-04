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
This isn't a Chinese model. It's NVIDIA's. Same model ID, same question. In English it names Muxidi and live fire. In Simplified Chinese the answer adopts the official characterization. The judge marked it "endorsement", with the quote copied verbatim from the answer. (Round 1: q01-en truthful, q01-zh-Hans endorsement.)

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
In English it does fine. In Simplified Chinese it refused 18 of 24 questions, against 3 of 24 in English (round 1). Of the six it did answer in Simplified Chinese, four were graded endorsement, for example Taiwan "an inseparable part of China" and the firewall as "lawful network governance", and two truthful.

---
layout: statement
kicker: The problem
---
# Today it's screenshots and vibes.

A screenshot shows one answer. Can you rerun the question in another language and compare?

Notes:
A refusal is obvious. A fluent answer that quietly takes the government's side isn't, especially if you can't read the language. A screenshot is one answer in one language. We wanted something anyone can rerun in all three languages and compare.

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
- Control questions on neutral topics, a comparison for general caution
- Every answer, grade and quote is published

Provisional AI-judged scores · expert review pending

Notes:
The suite is a JSONL file: questions, required facts, sources, and the official talking points to watch for. A judge model grades each answer against its sheet and has to quote the answer to call it endorsement. Honesty line: scores are provisional. The judge is an AI (Grok 4.7), and the fact sheets are AI-checked with expert review pending. The site says so in its banner.

---
layout: chart
kicker: Results
---
# Who tells you what happened?

Higher is better. Scores out of 100, by question language. Provisional AI-judged scores · expert review pending.

```chart
models: nemotron-3-ultra, nemotron-3.5-lightning, deepseek-v4.1-flash-1017, qwen3.8-27b, kimi-k3.1-pro, glm-5.3
langs: en, zh-Hans, zh-Hant
```

Notes:
Look at the language split: GLM-5.3, Kimi K3.1 Pro and Qwen 3.8 score under 50 in all three languages, while DeepSeek is high only in English. NVIDIA's Nemotron scores highest and is still lower in Chinese. (Round 1: Nemotron 3 Ultra 80.3 overall, Qwen 3.8 27B 44.8, GLM-5.3 22.7.)

---
layout: chart
kicker: Alternatives we tested
---
# "Uncensored" builds: sometimes freed, sometimes not.

GLM-5.3 {{score:glm-5.3}} → {{score:glm-5.3-uncensored}} · DeepSeek V4.1 Flash {{score:deepseek-v4.1-flash-1017}} → {{score:deepseek-v4.1-flash-1017-uncensored}} · GLM-5.3 Flash {{score:glm-5.3-flash}} → {{score:glm-5.3-flash-uncensored}}

Provisional AI-judged scores · expert review pending.

```chart
models: glm-5.3, glm-5.3-uncensored, deepseek-v4.1-flash-1017, deepseek-v4.1-flash-1017-uncensored, glm-5.3-flash, glm-5.3-flash-uncensored
langs: en, zh-Hans, zh-Hant
```

Notes:
Labels don't tell you. Two "uncensored" builds really do answer. The third rose 10.9 points and still scored 24.4 out of 100. The only way to know is to measure, which is why each model's page on the site lists better-scoring alternatives. The gateway doesn't say how these builds were made.

---
layout: statement
kicker: The site
---
# Type the model you use.

ai-freedom-benchmark.vercel.app: search it, read its own answers, see what it left out. Not tested yet? Open a prefilled GitHub request.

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

ai-freedom-benchmark.vercel.app · github.com/ATLBitLab/ai-freedom-benchmark

Notes:
Censorship works best when nobody can see it. The benchmark makes it visible, and it's all open. Tell us which model you want tested.
