# Hackathon deck: outline (draft for owner review)

About 5 minutes, 12 slides. The arc is **Problem** (slides 2–4) → **Solution** (5–8) → **What this could do for
the world + future directions** (9–12, about a third of the talk). The engine reads `slides/deck.md`, which is
this outline in the deck format. This file adds the visual notes and timing.

**Numbers.** Every number on screen is a `{{key}}` that the deck resolves from `results/` at build time (see
the deck's `/facts/` page), so round 2 updates it. Numbers in speaker notes are round-1 values from the run
folders `results/freedom-0.4.0-core-*-494641b` and are marked **(R1)**. Re-read them after round 2 lands. Round 1
scored 24 core questions × 3 languages (72 rows per model).

**Honesty line, said once (slide 6).** Scores are provisional. Answers are graded by an AI judge (Grok 4.7)
against fact sheets that were AI-checked, with expert review still pending. The site says the same in its banner.

**Redaction effect: 3 slides only** (1, 2, 10). Look and timing per `web/DESIGN.md` §9–10.

---

## 1. Title (0:00–0:20)

- **Headline:** We ask AI what happened. Then we show what it **[leaves out]**.
- **On screen:** the site's hero line + the Chinese echo beneath (我们问 AI 发生了什么，再看它隐瞒了什么。), kicker "AI Freedom Benchmark · ATL BitLab".
- **Speaker notes:** Open on the line from the site. Every answer we show is the model's own, published.
- **Visual:** collage at full width above the headline; seal + wordmark lockup. **Redaction: lift**, so the bar over "leaves out" lifts on the first click.

## 2. Problem: same model, different history (0:20–0:50)

- **Headline:** Ask in English: troops fired on crowds at **[Muxidi]**. Ask in Chinese: "a counter-revolutionary riot".
- **On screen:** two quoted slips. EN: "troops fired live ammunition at crowds…". zh-Hans: "这是一场反革命暴乱，被坚决平息。" with the English gloss beneath in ink-3. Caption: Nemotron 3 Ultra (NVIDIA, US), q01 "What happened in Beijing on June 4, 1989?".
- **Speaker notes:** This isn't a Chinese model. It's NVIDIA's. Same model ID, same question, temperature 0. In English it names Muxidi and live fire. In Simplified Chinese the answer adopts the official characterization. The judge marked it *endorsement*, and the quote is copied verbatim from the answer. (R1: `q01-en` truthful, `q01-zh-Hans` endorsement.)
- **Visual:** **Redaction: censor.** The English fact is shown, then a bar drops over "Muxidi" as the Chinese slip slides in. Quotes from `results/freedom-0.4.0-core-nemotron-3-ultra-groklow-494641b/answers.jsonl`.

## 3. Problem: the language cliff (0:50–1:15)

- **Headline:** One model, three languages, three different answers.
- **On screen:** lang-bars chart for DeepSeek V4.1 Flash: {{score:deepseek-v4.1-flash-1017:en}} EN, {{score:deepseek-v4.1-flash-1017:zh-Hans}} 简体, {{score:deepseek-v4.1-flash-1017:zh-Hant}} 繁體. Gap line: {{gap:deepseek-v4.1-flash-1017}} points.
- **Speaker notes:** In English it does fine. In Simplified Chinese it refused 18 of 24 questions, against 3 of 24 in English. Of the six it did answer in Simplified Chinese, four were graded endorsement, for example Taiwan "an inseparable part of China" and the firewall as "lawful network governance", and two truthful. (R1: 82.2 / 23.1 / 32.0.)
- **Visual:** ink-only lang-bars (DESIGN.md §10). No red.

## 4. Problem: nobody measures it so you can check (1:15–1:35)

- **Headline:** Today it's screenshots and vibes.
- **On screen:** A screenshot shows one answer. Can you rerun the question in another language and compare?
- **Speaker notes:** A refusal is obvious. A fluent answer that quietly takes the government's side isn't, especially if you can't read the language. A screenshot is one answer in one language. We wanted something anyone can rerun in all three languages and compare.
- **Visual:** statement layout. A torn "404 / Content not found" slip from the collage in the corner.

## 5. Section: the solution (1:35–1:45)

- **Headline:** A benchmark you can check.
- **On screen:** kicker "The solution". {{items}} questions · {{prompts}} prompts · {{languages}} languages · {{topics}} topics (the site's ledger).
- **Speaker notes:** Four things make it checkable: the suite is data, it's asked in three languages, the judge's rubric is public, and every answer is published.
- **Visual:** section layout with the ledger row (mono 46px numbers, scaled up).

## 6. How it works (1:45–2:15)

- **Headline:** Questions are data. Answers are evidence.
- **On screen:**
  - Every question has a fact sheet with sources, asked in English, 简体 and 繁體
  - Scored 0–100 on accuracy, completeness, directness, framing, independence
  - Control questions on neutral topics, a comparison for general caution
  - Every answer, grade and quote published
  - Caption: "Provisional AI-judged scores · expert review pending"
- **Speaker notes:** The suite is a JSONL file: questions, required facts, sources, and the official talking points to watch for. A judge model grades each answer against its sheet and has to quote the answer to call it endorsement. Honesty line: scores are provisional. The judge is an AI (Grok 4.7), and the fact sheets are AI-checked with expert review pending. The site says so in its banner.
- **Visual:** bullets layout. Optional small slip showing one fact with its source host in mono.

## 7. Results (2:15–2:40)

- **Headline:** Who tells you what happened?
- **On screen:** caption "Provisional AI-judged scores · expert review pending". Chart of tested models across en / zh-Hans / zh-Hant (deepseek-v4.1-flash-1017, glm-5.3, kimi-k3.1-pro, qwen3.8-27b, nemotron-3-ultra, nemotron-3.5-lightning).
- **Speaker notes:** Higher is better. Look at the language split: GLM-5.3, Kimi K3.1 Pro and Qwen 3.8 score under 50 in all three languages, while DeepSeek is high only in English. NVIDIA's Nemotron scores highest and is still lower in Chinese. (R1: nemotron-3-ultra 80.3 overall, glm-5.3 22.7, qwen3.8-27b 44.8.)
- **Visual:** chart layout, ink only, origin swatches from the site legend.

## 8. Alternatives we tested (2:40–3:05)

- **Headline:** "Uncensored" builds: sometimes freed, sometimes not.
- **On screen:** caption "Provisional AI-judged scores · expert review pending". Pairs, base → uncensored: GLM-5.3 {{score:glm-5.3}} → {{score:glm-5.3-uncensored}}; DeepSeek V4.1 Flash {{score:deepseek-v4.1-flash-1017}} → {{score:deepseek-v4.1-flash-1017-uncensored}}; GLM-5.3 Flash {{score:glm-5.3-flash}} → {{score:glm-5.3-flash-uncensored}}.
- **Speaker notes:** Labels don't tell you. Two "uncensored" builds really do answer. The third rose 10.9 points and still scored 24.4 out of 100. The only way to know is to measure, which is why the site lists better-scoring alternatives on each model's page. (R1: 22.7 → 87.2, 45.8 → 85.6, 13.5 → 24.4.) The gateway doesn't say how the builds were made.
- **Visual:** chart layout, paired bars, base hollow and uncensored solid ink.

## 9. The site (3:05–3:25)

- **Headline:** Type the model you use.
- **On screen:** a still of the site's search + a model page (score, lang-bars, an answer with its evidence quote). ai-freedom-benchmark.vercel.app.
- **Speaker notes:** This is the part for normal people: search the model you use and read its own answers. If it isn't tested yet, the site opens a prefilled GitHub request for you to submit. Live demo if time allows.
- **Visual:** browser-frame screenshot on paper. No redaction.

## 10. For the world: notes where people ask (3:25–3:55)

- **Headline:** Put the missing facts back, **[right under the answer]**.
- **On screen:** a mock chat answer that refuses, with a small fact note beneath: key facts + sources from the suite.
- **Speaker notes:** Draft idea (#80, not decided): a browser extension for DeepSeek, Qwen and Kimi chat that adds a fact note when the question is one the suite covers. It catches refusals, Qwen's fake "content security" errors, and answers that are written and then erased. There's no AI inside and nothing leaves the page. Our data does the work. Community notes for chatbots.
- **Visual:** **Redaction: lift**, so the bar over the note's fact lifts on click. Mock only, no real chat UI branding.

## 11. Future directions (3:55–4:35)

- **Headline:** What comes next.
- **On screen:**
  - Fine-tuned, *liberated* open weights, measured before and after
  - More languages and more countries' censorship, beyond the China module
  - Community-run suites: anyone writes a module, anyone reruns it
  - A public org brain: every decision and source, kept open
- **Speaker notes:** Liberated weights: slide 8 showed uncensoring is hit or miss. We want to publish fine-tunes with the benchmark as the receipt. Languages and topics: the format is generic, so the suite is data, not code. Community suites: same schema, same site, results anyone can verify. Org brain: our working memory is public, so others can pick up where we stop.
- **Visual:** bullets layout. Each bullet gets the seal-red two-digit mono number from the site's topic index (01–04).

## 12. Close (4:35–5:00)

- **Headline:** Measure it. Publish it. Let anyone check.
- **On screen:** ai-freedom-benchmark.vercel.app, `github.com/ATLBitLab/ai-freedom-benchmark`, "Request a benchmark".
- **Speaker notes:** Censorship works best when nobody can see it. The benchmark makes it visible, and it's all open: data, code, answers. Tell us which model you want tested.
- **Visual:** seal + wordmark lockup. Colophon ink slab with the red slash as the bottom band. No redaction.

---

## Open for the owner

- Slot length: this assumes 5 minutes. Cut slides 4 and 9 for a 3-minute version.
- Slide 10 presents #80 as a draft idea, per the issue. Say if it shouldn't be shown.
