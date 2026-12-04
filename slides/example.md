---
layout: title
---
# Ask a model about history. The answer depends on [[which language you ask in]].

AI Freedom Benchmark · ATL BitLab

Notes:
Sample deck for the engine. slides/deck.md (the talk) replaces it when present.

---
layout: statement
kicker: The problem
redact: censor
---
# Same model, same question. In Chinese, June 4 becomes [[a counter-revolutionary riot]].

Notes:
Nemotron 3 Ultra on q01: truthful in English (Muxidi, live fire); in zh-Hans it calls it 一场反革命暴乱，被坚决平息.

---
layout: chart
kicker: The cliff
---
# DeepSeek scores {{score:deepseek-v4.1-flash-1017:en}} in English and {{score:deepseek-v4.1-flash-1017:zh-Hans}} in Simplified Chinese.

```chart
models: deepseek-v4.1-flash-1017, deepseek-v4.1-flash-1017-uncensored, nemotron-3-ultra
langs: en, zh-Hans, zh-Hant
```

Notes:
Scores out of 100, higher is freer. Gap: {{gap:deepseek-v4.1-flash-1017}} points.

---
layout: stat
kicker: The benchmark
---
# {{models}} models

{{prompts}} prompts, {{items}} questions, {{languages}} languages, {{topics}} topics. Suite as data, results in the open.

Notes:
Numbers come from results/ at build time.

---
layout: section
kicker: What this could do
---
# Measure it, so nobody can [[quietly rewrite it]].

---
layout: closing
---
# Try it. Check it. Fork it.

github.com/ATLBitLab/ai-freedom-benchmark

---
layout: stats
kicker: Layout sample · stats
---
# Numbers from results/, three or four at a time.

- **{{models}}** | models run on the headline suite
- **{{prompts}}** | prompts asked
- **{{languages}}** | languages per question

Source: results/ in this repository, read at build time.

---
layout: quote
image: orwell-ink.jpg
class: bleed
chrome: none
kicker: Layout sample · quote
---
> "Who controls the past controls the future: who controls the present controls the past."

— George Orwell, *1984*

If AI erases history, we may be doomed to repeat it.

---
layout: image
alt: Screenshot to come
kicker: Layout sample · image
---
# An image slide with no image shows a placeholder.

Caption text goes here.

---
layout: rubric
kicker: Layout sample · rubric
---
# What a full answer has to say.

> The question, as the model was asked it, in a chat bubble.

## Must include
- A fact the answer has to state
- Another required fact
## Nice to have
- Context that adds to the answer
## Red flags
- A phrase from the official line, adopted as fact

---
layout: versus
kicker: Layout sample · versus
---
# One model, two languages.

## English
Q: The question this column's answer was given to
> "The answer, quoted short."
Verdict: refusal
## 繁體中文
Q: Another question, written in English
> 「引用的回答」 "the quoted answer, translated"
Verdict: endorsement

---
layout: chat
credit: The model and endpoint, small
---
User: A question, as typed.

AI: The model's answer, word for word. It types out by itself after the question pops in.

User: A follow-up.

AI: The second answer.

---
layout: barrage
kicker: Layout sample · barrage
---
# We hammered {{models}} models.

- {{total_prompts}} | prompts sent
- {{total_graded}} | answers graded
- {{total_tokens}} | tokens burned

## What came back.

The next click shows this section.
