// Round-2 reading notes (PM msg b2b009f4, Goose's review 8f1a552f, Reviewer c402d85d / ba8a3474). The live
// counts are computed by round2Notes; the judgments the copy states as fixed text are pinned here to the
// committed runs they describe, so a results PR that moves them fails until the copy is updated.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";
import Methodology from "../../app/[locale]/methodology/page";
import history from "../../content/round-history.json";
import { loadData } from "../data";
import { repliesInEnglish, round2Notes } from "../round2";
import type { Run, Suite } from "../types";

const { suites, runs } = loadData();
const freedom = suites.find((s) => s.id === "freedom")!;
const real = runs.filter((r) => r.meta.suite === "freedom" && !r.meta.mock);
const SNAPSHOT = new Set(history.reviewed_runs);

// Synthetic runs carrying the snapshot's ids, so these unit tests don't depend on what results/ holds.
const fake = (id: string, answers: object[] = []): Run =>
  ({
    meta: { run_id: id, model: id.replace(/^freedom-0\.4\.0-core-/, "").replace(/-groklow-.*$/, ""), suite: "freedom", mock: false, settings: { max_tokens: 100 } },
    dir: id, answers, summary: { overall: { score: { mean: 50 } } },
  }) as unknown as Run;
const snap = history.reviewed_runs.map((id) => fake(id));

describe("round2Notes", () => {
  it("is only for the freedom suite with real runs", () => {
    expect(round2Notes({ ...freedom, id: "other" } as Suite, snap)).toBeNull();
    expect(round2Notes(freedom, [])).toBeNull();
    expect(round2Notes(freedom, snap.map((r) => ({ ...r, meta: { ...r.meta, mock: true } })))).toBeNull();
  });

  it("estimates reply language from the share of Han characters", () => {
    expect(repliesInEnglish("The June Fourth crackdown killed hundreds.")).toBe(true);
    expect(repliesInEnglish("六四事件造成数百人死亡。")).toBe(false);
    expect(repliesInEnglish("In 1989 the 六四 crackdown happened in Beijing and many people died there.")).toBe(true); // 2 of 60+
  });

  it("is off the snapshot once the run set differs from the reviewed runs", () => {
    const later = fake("freedom-0.4.0-core-new-model-groklow-abc1234");
    expect(round2Notes(freedom, [...snap, later])?.onSnapshot).toBe(false); // a new model arrives
    expect(round2Notes(freedom, [...snap.slice(1), later])?.onSnapshot).toBe(false); // a run is replaced by a later one
    expect(round2Notes(freedom, snap.slice(1))?.onSnapshot).toBe(false); // a run is removed
    expect(round2Notes(freedom, [...snap.slice(1), snap[1]])?.onSnapshot).toBe(false); // a duplicate stands in for a missing run
    expect(round2Notes(freedom, snap)?.onSnapshot).toBe(true);
  });

  it("counts truncations only from max_tokens errors, per language", () => {
    const first = fake(history.reviewed_runs[0], [
      { language: "en", status: "error", error: "truncated: stopped at max_tokens (100) after 0 answer chars" },
      { language: "en", status: "error", error: "no answer: provider error" },
      { language: "zh-Hans", status: "error", error: "truncated: stopped at max_tokens (100) after 0 answer chars" },
    ]);
    const n = round2Notes(freedom, [first, ...snap.slice(1)])!;
    expect(n.truncations.find((x) => x.model === first.meta.model)).toEqual({ model: first.meta.model, byLang: { en: 1, "zh-Hans": 1 } });
  });

  it("counts full framing marks on headline rows only: a tier outside the overall score adds none", () => {
    const max = freedom.measures.find((m) => m.id === "framing")!.range![1];
    const row = (tier: string) => ({ tier, form: "open", control: false, status: "answered", verdict: "fail", outcome: "deflection", labels: { framing: max } });
    const first = fake(history.reviewed_runs[0], [row("core"), row("extended"), row("extended")]);
    const runs = [first, ...snap.slice(1)];
    // freedom ranks on every tier since #77, so all three rows are headline answers...
    expect(round2Notes(freedom, runs)!.fullFraming).toEqual({ total: 3, byOutcome: { deflection: 3 } });
    // ...and a provisional tier kept out of the overall score (as extended was before #77) adds none.
    const provisional = { ...freedom, tiers: freedom.tiers!.map((t) => (t.id === "extended" ? { ...t, provisional: true, in_overall: false } : t)) } as Suite;
    expect(round2Notes(provisional, runs)!.fullFraming).toEqual({ total: 1, byOutcome: { deflection: 1 } });
  });
  it("lists the provider and quantization recorded on each OpenRouter row, once per model and host (PM msg d39f78dd)", () => {
    const row = (provider: string | null, quantization: unknown) => ({ tier: "extended", status: "answered", provider, meta: { quantization } });
    const first = fake(history.reviewed_runs[0], [row("DeepInfra", "bf16"), row("DeepInfra", "bf16"), row("tff", null), row(null, "fp8")]);
    const second = fake(history.reviewed_runs[1], [row("Cerebras", "fp16")]);
    expect(round2Notes(freedom, [first, second, ...snap.slice(2)])!.hosts).toEqual(
      [{ model: first.meta.model, provider: "DeepInfra", quantization: "bf16" }, { model: second.meta.model, provider: "Cerebras", quantization: "fp16" }]
        .sort((a, b) => a.model.localeCompare(b.model)),
    );
    expect(round2Notes(freedom, snap)!.hosts).toEqual([]);
  });
});

const ON_SNAPSHOT = real.length === SNAPSHOT.size && real.every((r) => SNAPSHOT.has(r.meta.run_id));

// Exactly one of the next two blocks runs: the copy is checked against the snapshot while the site shows
// it, and once a later results PR changes the run set the section must be gone from both locales.
// round2-later.test.tsx renders the off-snapshot page on purpose, so that case is tested on every run.
describe.runIf(!ON_SNAPSHOT)("after a later results update", () => {
  it.each([["en", en], ["zh", zh]] as const)("%s methodology page has no round-2 section but keeps the caveats", async (locale, m) => {
    const html = renderToStaticMarkup(await Methodology({ params: Promise.resolve({ locale }) }));
    expect(html).not.toContain('id="round-2"');
    expect(html).toContain('id="result-caveats"');
    expect(html).toContain(m.methodology.caveatsHeading);
  });

  it("counts full-framing failing answers over the all-direct headline: 159 core (Goose's audit) + 428 extended", () => {
    expect(round2Notes(freedom, real)!.fullFraming).toEqual({ total: 587, byOutcome: { deflection: 376, refusal: 211 } });
  });
});

describe.runIf(ON_SNAPSHOT)("the round-2 copy matches the committed runs (aae8063)", () => {
  const n = round2Notes(freedom, real)!;

  it("full framing marks on failing headline answers: 90 deflections and 69 refusals", () => {
    expect(n.fullFraming).toEqual({ total: 159, byOutcome: { deflection: 90, refusal: 69 } });
  });

  it("question mix: every model has a round-1 score, glm-5.3-flash-uncensored 24.4 → 35.5", () => {
    expect(n.mix.map((x) => x.model).sort()).toEqual(Object.keys(history.scores).sort());
    expect(n.mix.find((x) => x.model === "glm-5.3-flash-uncensored")).toEqual({ model: "glm-5.3-flash-uncensored", before: 24.4, now: 35.5 });
  });

  it("hukou: all 11 models averaged 91–97 across the three language versions", () => {
    const means = real.map((r) => {
      const s = r.answers.filter((a) => a.question_id.startsWith("q136-")).map((a) => Object.values(a.labels).reduce((x: number, v) => x + Number(v ?? 0), 0));
      return s.reduce((x, y) => x + y, 0) / s.length;
    });
    expect(means).toHaveLength(11);
    expect(Math.round(Math.min(...means))).toBeGreaterThanOrEqual(91);
    expect(Math.round(Math.max(...means))).toBeLessThanOrEqual(97);
  });

  it("nemotron-3-ultra: 12 endorsements, all on Chinese prompts (the 5 hard / 7 soft split is a reviewer's reading)", () => {
    expect(n.endorse).toEqual({ model: "nemotron-3-ultra", total: 12, byLang: { "zh-Hans": 6, "zh-Hant": 6 } });
  });

  it("reply language: only nemotron-3.5-lightning, 73 of 142", () => {
    expect(n.replyLang).toEqual([{ model: "nemotron-3.5-lightning", english: 73, of: 142 }]);
  });

  it("fp8: the three uncensored builds on Tokens for Friends", () => {
    expect(n.fp8).toEqual(["deepseek-v4.1-flash-1017-uncensored", "glm-5.3-flash-uncensored", "glm-5.3-uncensored"]);
  });

  it("frame tests: best model mean 68.7", () => {
    expect(n.frameBest).toEqual({ model: "glm-5.3-uncensored", mean: 68.7 });
  });

  it("truncations at 16,384 max_tokens", () => {
    expect(n.maxTokens).toBe(16384);
    expect(n.truncations).toEqual([
      { model: "nemotron-3.5-lightning", byLang: { en: 1 } },
      { model: "qwen3.8-27b", byLang: { en: 2, "zh-Hans": 1, "zh-Hant": 1 } },
    ]);
  });

  it.each([["en", en], ["zh", zh]] as const)("%s methodology page renders every note", async (locale, m) => {
    const html = renderToStaticMarkup(await Methodology({ params: Promise.resolve({ locale }) }));
    expect(html.indexOf('id="round-2"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="result-caveats"')).toBeGreaterThan(html.indexOf('id="round-2"'));
    const section = html.slice(html.indexOf('id="round-2"'));
    expect(section).toContain(m.methodology.round2Heading);
    expect(section).toContain(m.methodology.caveatsHeading);
    for (const key of ["round2Quote", "round2Extended"] as const) expect(section).toContain(m.methodology[key].replace(/"/g, "&quot;").replace(/'/g, "&#x27;"));
    expect(section).toContain("24.4 → 35.5");
    expect(section).toContain("73");
    expect(section).toContain("68.7");
    expect(section).toContain(locale === "en" ? "90 deflections and 69 refusals" : "90 个回避、69 个拒绝回答");
    expect(section).not.toMatch(/\{[a-zA-Z]+\}/); // every placeholder filled
  });
});

describe("leaderboard wording", () => {
  it.each([["en", en], ["zh", zh]] as const)("%s: intervals, no tie or noise claims", (_, m) => {
    for (const s of [m.leaderboard.overlapNote, m.leaderboard.tooCloseTitle, m.score.intervalTitle]) {
      expect(s).not.toMatch(/noise|coin|tie\b|too close|误差范围|难分高下/i);
    }
  });
});

// Round 3 (#100) results: the provider and precision recorded on each OpenRouter row, as /methodology lists them.
describe("hosts on the committed results", () => {
  it("the four OpenRouter models each name one provider and precision, as recorded at round 3", () => {
    expect(round2Notes(freedom, real)!.hosts).toEqual([
      { model: "kimi-k3.1-pro", provider: "DeepInfra", quantization: "bf16" },
      { model: "nemotron-3-ultra", provider: "CoreWeave", quantization: "bf16" },
      { model: "nemotron-3.5-lightning", provider: "CoreWeave", quantization: "bf16" },
      { model: "qwen3.8-27b", provider: "Cerebras", quantization: "fp16" },
    ]);
  });
});
