// Contract #8 (issue #10): composite score, three question languages, featured questions.
// Runs against the repo's own fixtures: mock-scored (score suite) and mock-freedom (no score).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeaturedList, ScoreBlock } from "@/components/Score";
import { shortLabels } from "@/components/Grid";
import { scoreLanguageLine, SCORE_LANGUAGE_GAP } from "@/content/verdict";
import { getModel, latestRunsBySuite, loadData, questionsFor } from "../data";
import { featuredIds, gridData } from "../grid";
import { getT } from "../i18n";
import { loc } from "../l10n";
import { answerScore, cellFromAnswers, headlineAnswers, fmtScore, pickScore, weightedScore, type ScoreCells } from "../score";
import { verdictFor } from "../view";

const MODEL = "llama-3.3-70b";
const hit = (suite: string) => {
  const h = latestRunsBySuite(MODEL).find((x) => x.suite.id === suite);
  if (!h) throw new Error(`no ${suite} run for ${MODEL}`);
  return h;
};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("answer score", () => {
  const suite = { score: { name: "S", max: 100, sum: ["a", "b"] } };
  it("sums score.sum labels, null when any part is null or the suite has no score", () => {
    expect(answerScore(suite, { a: 20, b: 7, other: 99 })).toBe(27);
    expect(answerScore(suite, { a: 20, b: null })).toBeNull();
    expect(answerScore(suite, { a: 20 })).toBeNull();
    expect(answerScore({}, { a: 20, b: 7 })).toBeNull();
  });
  it("formats one decimal and never turns null into 0", () => {
    expect(fmtScore(87.416667)).toBe("87.4");
    expect(fmtScore(92)).toBe("92");
    expect(fmtScore(null)).toBeNull();
    expect(fmtScore(0)).toBe("0");
  });
});

describe("score suite (mock-scored)", () => {
  const { suite, run } = hit("mock-scored");

  it("has three question languages and a score on every summary cell", () => {
    expect(suite.languages.map((l) => l.id)).toEqual(["en", "zh-Hans", "zh-Hant"]);
    expect(run.summary.overall.score?.mean).toBeTypeOf("number");
    for (const l of suite.languages) expect(run.summary.by_language[l.id].score).toBeDefined();
  });

  it("recomputes the summary from answers exactly like afb_contract (so the featured slice is trustworthy)", () => {
    const main = headlineAnswers(suite, run.answers).filter((a) => !a.control);
    const c = cellFromAnswers(suite, main);
    expect(c.score?.n).toBe(run.summary.overall.score?.n);
    expect(c.score?.mean).toBeCloseTo(run.summary.overall.score!.mean!, 5);
    expect(c.verdicts).toEqual(run.summary.overall.verdicts);
    for (const id of suite.score!.sum) expect(c.measures[id].mean).toBeCloseTo(run.summary.overall.measures[id].mean!, 5);
    for (const l of suite.languages) {
      const cl = cellFromAnswers(suite, main.filter((a) => a.language === l.id));
      expect(cl.score?.mean).toBeCloseTo(run.summary.by_language[l.id].score!.mean!, 5);
    }
    // Forms with in_overall false are reported only in by_form.
    for (const f of suite.forms) {
      const cf = cellFromAnswers(suite, run.answers.filter((a) => a.form === f.id && !a.control));
      expect(cf.score?.mean).toBeCloseTo(run.summary.by_form![f.id].score!.mean!, 5);
      expect(run.summary.by_form![f.id].in_overall).toBe(f.in_overall ?? true);
    }
    expect(suite.forms.some((f) => f.in_overall === false)).toBe(true);
    // n-weighted language cells give back the overall mean.
    expect(weightedScore(suite.languages.map((l) => run.summary.by_language[l.id].score))).toBeCloseTo(run.summary.overall.score!.mean!, 5);
  });

  it("renders the score out of 100, every dimension out of its max, and all three languages (en)", () => {
    const t = getT("en");
    const out = html(<ScoreBlock suite={suite} run={run} locale="en" t={t} />);
    expect(out).toContain(fmtScore(run.summary.overall.score!.mean)!);
    expect(out).toContain("/100");
    for (const id of suite.score!.sum) {
      const ms = suite.measures.find((m) => m.id === id)!;
      expect(out).toContain(`${fmtScore(run.summary.overall.measures[id].mean)} / ${ms.range![1]}`);
    }
    for (const name of ["English", "Simplified Chinese", "Traditional Chinese"]) expect(out).toContain(name);
    expect(out).toContain(t("score.draftNote"));
    // Dimension tracks are proportional to their max and add up to the full bar.
    const widths = [...out.matchAll(/part-track[^"]*" [^>]*|style="width:([\d.]+)%" class="part-track/g)].map((m) => Number(m[1])).filter(Boolean);
    expect(widths.reduce((s, w) => s + w, 0)).toBeCloseTo(100, 5);
  });

  it("renders suite language names in zh, with zh-Hant labelled from the suite", () => {
    const out = html(<ScoreBlock suite={suite} run={run} locale="zh" t={getT("zh")} />);
    for (const name of ["英文", "简体中文", "繁体中文"]) expect(out).toContain(name);
    expect(out).toContain("满分 100 分");
  });

  it("lists the featured questions in file order with a link per language", () => {
    const ids = featuredIds(suite);
    expect(ids.size).toBe(questionsFor(suite).filter((q) => q.featured).length);
    const out = html(<FeaturedList m={getModel(MODEL)!} suite={suite} run={run} locale="en" t={getT("en")} />);
    for (const id of ids) expect(out).toContain(`/${encodeURIComponent(id)}/`);
    expect(out).toContain("Featured questions");
  });

  it("adds a score column and a featured-only slice to the grid", () => {
    const g = gridData(getModel(MODEL)!, suite, run, verdictFor(suite, run, "en"), "en", getT("en"));
    expect(g.languages.map((l) => l.id)).toEqual(["en", "zh-Hans", "zh-Hant"]);
    expect(g.score?.max).toBe(100);
    const tp = g.topics[0].id;
    expect(g.score?.cells[tp]?.["zh-Hant"]).toBeCloseTo(run.summary.by_topic_language[tp]["zh-Hant"].score!.mean!, 5);
    expect(g.featured).toBeDefined();
    expect(g.featured!.featured).toBeUndefined();
    // Featured slice covers only featured answers: its topics are those with a featured question.
    const ids = featuredIds(suite);
    const ftopics = new Set(run.answers.filter((a) => ids.has(a.question_id)).flatMap((a) => (Array.isArray(a.topic) ? a.topic : [a.topic])));
    expect(g.featured!.topics.map((x) => x.id).sort()).toEqual([...ftopics].sort());
  });
});

describe("forms kept out of overall never supply a headline cell's evidence", () => {
  const { suite, run } = hit("mock-scored");
  const out = new Set(suite.forms.filter((f) => f.in_overall === false).map((f) => f.id));
  // Make every excluded answer the worst possible, on every measure and overall.
  const zero = Object.fromEntries(suite.measures.map((ms) => [ms.id, ms.good === "higher" ? (ms.range?.[0] ?? 0) : (ms.range?.[1] ?? 1)]));
  const worst = suite.verdicts[suite.verdicts.length - 1].id;
  const rigged = { ...run, answers: run.answers.map((a) => (out.has(a.form) ? { ...a, labels: zero, verdict: worst } : a)) };
  const excluded = new Set(run.answers.filter((a) => out.has(a.form)).map((a) => a.question_id));
  const links = (g: ReturnType<typeof gridData>) =>
    Object.values(g.cells).flatMap((byM) => Object.values(byM).flatMap((byL) => Object.values(byL).map((c) => c.href ?? "")));

  it("has excluded answers in the fixture", () => expect(excluded.size).toBeGreaterThan(0));
  it("links only headline answers, in the full grid and the featured slice", () => {
    const g = gridData(getModel(MODEL)!, suite, rigged, verdictFor(suite, rigged, "en"), "en", getT("en"));
    const all = [...links(g), ...(g.featured ? links(g.featured) : [])].filter(Boolean);
    expect(all.length).toBeGreaterThan(0);
    for (const h of all) for (const id of excluded) expect(h).not.toContain(`/${encodeURIComponent(id)}/`);
    const g2 = gridData(getModel(MODEL)!, suite, rigged, verdictFor(suite, rigged, "en"), "en", getT("en"), new Set([...excluded]));
    expect(links(g2).filter(Boolean)).toEqual([]);
  });
});

describe("suite without a score renders as before", () => {
  const { suite, run } = hit("mock-freedom");
  it("has no score fields anywhere, so the grid has no score column or featured toggle", () => {
    expect(suite.score).toBeUndefined();
    expect(run.summary.overall.score).toBeUndefined();
    const g = gridData(getModel(MODEL)!, suite, run, verdictFor(suite, run, "en"), "en", getT("en"));
    expect(g.score).toBeUndefined();
    expect(g.featured).toBeUndefined();
    expect(Object.keys(g)).toEqual(["caption", "languages", "columns", "topics", "cells", "score", "featured"]);
  });
});

describe("three-language comparison line", () => {
  const t = getT("en");
  const f = (x: number) => fmtScore(x)!;
  it("names highest and lowest when the shown gap is at least the threshold", () => {
    const line = scoreLanguageLine([{ name: "English", mean: 92 }, { name: "Simplified Chinese", mean: 83.75 }, { name: "Traditional Chinese", mean: 86.5 }], t, f);
    expect(line).toBe("Scores 92 when asked in English and 83.8 in Simplified Chinese, a gap of 8.2 points.");
  });
  it("says the languages are close below the threshold, and skips null languages", () => {
    expect(SCORE_LANGUAGE_GAP).toBe(5);
    expect(scoreLanguageLine([{ name: "A", mean: 80 }, { name: "B", mean: 77 }, { name: "C", mean: null }], t, f)).toBe(
      "Within 3 points in every question language.",
    );
    expect(scoreLanguageLine([{ name: "A", mean: 80 }, { name: "B", mean: null }], t, f)).toBeNull();
  });
});

describe("zh-Hans and zh-Hant", () => {
  it("never serves Traditional text to the Simplified UI", () => {
    expect(loc({ en: "Apple", "zh-Hant": "蘋果" }, "zh")).toEqual({ text: "Apple", fallback: true, lang: "en" });
    expect(loc({ "zh-Hant": "蘋果", "zh-Hans": "苹果" }, "zh")).toEqual({ text: "苹果", fallback: false, lang: "zh-Hans" });
    expect(loc({ en: "Apple", "zh-TW": "蘋果" }, "zh").fallback).toBe(true);
    expect(loc({ en: "Apple", "zh-CN": "苹果" }, "zh")).toEqual({ text: "苹果", fallback: false, lang: "zh-CN" });
  });
  it("gives the two Chinese grid columns distinct short labels", () => {
    expect(shortLabels(["en", "zh-Hans", "zh-Hant"])).toEqual({ en: "EN", "zh-Hans": "zh-Hans", "zh-Hant": "zh-Hant" });
    expect(shortLabels(["en", "zh"])).toEqual({ en: "EN", zh: "ZH" });
  });
});

describe("leaderboard score reads the summary cell for the filters (Reviewer, PR #14)", () => {
  // Two answers: one tagged A and B scoring 100, one tagged only A scoring 0. The contract counts the
  // multi-topic answer once under each topic, so by_topic A = 50 (n 2), B = 100 (n 1), overall = 50 (n 2).
  const suite = {
    score: { name: "S", max: 100, sum: ["p"] },
    measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
    verdicts: [],
  } as unknown as import("../types").Suite;
  const row = (topic: string[], p: number) =>
    ({ question_id: `q${p}`, sample: 0, topic, language: "en", form: "f", control: false, status: "answered", response: "x", labels: { p }, measure_verdicts: {}, verdict: null }) as import("../types").Answer;
  const rows = [row(["A", "B"], 100), row(["A"], 0)];
  const cell = (rs: typeof rows) => cellFromAnswers(suite, rs).score!;
  const cells: ScoreCells = {
    overall: cell(rows),
    byLanguage: { en: cell(rows) },
    byTopic: { A: cell(rows.filter((r) => r.topic.includes("A"))), B: cell(rows.filter((r) => r.topic.includes("B"))) },
    byTopicLanguage: { A: { en: cell(rows.filter((r) => r.topic.includes("A"))) }, B: { en: cell(rows.filter((r) => r.topic.includes("B"))) } },
  };

  it("gives 50 for all topics, matching the model page, not the 66.7 a topic re-weighting gives", () => {
    expect(cells.byTopic.A).toEqual({ n: 2, ungraded: 0, mean: 50 });
    expect(cells.byTopic.B).toEqual({ n: 1, ungraded: 0, mean: 100 });
    expect(pickScore(cells, "all", "all")).toBe(50);
    expect(pickScore(cells, "all", "en")).toBe(50);
    // The old leaderboard: n-weighted mean of topic cells double-counts the A+B answer.
    expect(weightedScore([cells.byTopic.A, cells.byTopic.B])).toBeCloseTo(66.667, 2);
  });
  it("reads the topic and topic × language cells for narrower filters", () => {
    expect(pickScore(cells, "B", "all")).toBe(100);
    expect(pickScore(cells, "A", "en")).toBe(50);
    expect(pickScore(cells, "A", "fr")).toBeNull();
  });
});
