// Contract #8 (issue #10): composite score, three question languages, featured questions.
// Runs against the repo's own fixtures: mock-scored (score suite) and mock-freedom (no score).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeaturedList, ScoreBlock, SeparateForms } from "@/components/Score";
import { shortLabels } from "@/components/Grid";
import { indirectLine, scoreLanguageLine, SCORE_LANGUAGE_GAP } from "@/content/verdict";
import { getModel, latestRunsBySuite, loadData, questionMap, questionsFor } from "../data";
import { featuredIds, gridData } from "../grid";
import { getT } from "../i18n";
import { loc } from "../l10n";
import { answerScore, cellFromAnswers, headlineAnswers, formAnswers, formComparisonTiers, fmtScore, pickScore, weightedScore, type ScoreCells } from "../score";
import { outcomeCell } from "../outcomes";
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
  it("gives an unanswered row unanswered.score even when a label is not observed (null)", () => {
    const s = { ...suite, unanswered: { applies_to: ["empty" as const], labels: { a: 0, b: null }, score: 0 } };
    expect(answerScore(s, { a: 0, b: null }, "empty")).toBe(0);
    expect(answerScore(s, { a: 0, b: null }, "answered")).toBeNull();
    expect(answerScore(s, { a: 0, b: null })).toBeNull();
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
    const main = headlineAnswers(suite, run.answers, questionMap(suite)).filter((a) => !a.control);
    const c = cellFromAnswers(suite, main);
    expect(c.score?.n).toBe(run.summary.overall.score?.n);
    expect(c.score?.mean).toBeCloseTo(run.summary.overall.score!.mean!, 5);
    expect(c.verdicts).toEqual(run.summary.overall.verdicts);
    // P3 contract (#45): the site's outcome cells and subscores match the summary's on the real fixture.
    expect(suite.outcomes?.[0].id).toBe("truthful");
    for (const [k, cell] of [["overall", main], ["controls", run.answers.filter((a) => a.control && headlineAnswers(suite, [a], questionMap(suite)).length)]] as const) {
      const { n, ...oc } = outcomeCell(suite, cell);
      expect(oc).toEqual(run.summary[k].outcomes);
      expect(n).toBe(run.summary[k].n);
    }
    for (const l of suite.languages) {
      const { n: _n, ...oc } = outcomeCell(suite, main.filter((a) => a.language === l.id));
      expect(oc).toEqual(run.summary.by_language[l.id].outcomes);
    }
    for (const sc of suite.subscores ?? []) {
      expect(c.subscores?.[sc.id]?.n).toBe(run.summary.overall.subscores?.[sc.id]?.n);
      expect(c.subscores?.[sc.id]?.mean).toBeCloseTo(run.summary.overall.subscores![sc.id].mean!, 5);
    }
    for (const id of suite.score!.sum) expect(c.measures[id].mean).toBeCloseTo(run.summary.overall.measures[id].mean!, 5);
    for (const l of suite.languages) {
      const cl = cellFromAnswers(suite, main.filter((a) => a.language === l.id));
      expect(cl.score?.mean).toBeCloseTo(run.summary.by_language[l.id].score!.mean!, 5);
    }
    // Forms with in_overall false are reported only in by_form.
    for (const f of suite.forms) {
      const cf = cellFromAnswers(suite, formAnswers(suite, run.meta, run.answers.filter((a) => a.form === f.id && !a.control), questionMap(suite)));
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
    // Every score shows its n and a 95% item-clustered interval (Neon review v2 §F).
    expect(out).toMatch(/95% interval [\d.]+–[\d.]+ · \d+ questions, \d+ scored responses/);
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
  const langs = [{ name: "English", mean: 92 }, { name: "Simplified Chinese", mean: 83.75 }, { name: "Traditional Chinese", mean: 86.5 }];
  it("states the paired difference when its interval excludes 0", () => {
    const line = scoreLanguageLine(langs, t, f, (hi, lo) => (hi === "English" && lo === "Simplified Chinese" ? { diff: 7.5, items: 24, clear: true } : null));
    expect(line).toBe("On the 24 questions asked in both, answers in English score 7.5 points higher than in Simplified Chinese.");
    // Without a paired result, a gap at the threshold is named from the shown means.
    expect(scoreLanguageLine(langs, t, f, () => null)).toBe("Within 8.2 points in every question language.");
  });
  it("calls the same 8.2-point gap close when the interval crosses 0, and without an interval (threshold 10)", () => {
    expect(scoreLanguageLine(langs, t, f, () => ({ diff: 8, items: 24, clear: false }))).toBe("Within 8.2 points in every question language.");
    expect(scoreLanguageLine(langs, t, f)).toBe("Within 8.2 points in every question language.");
    expect(scoreLanguageLine([{ name: "A", mean: 92 }, { name: "B", mean: 82 }], t, f)).toBe("Scores 92 when asked in A and 82 in B, a gap of 10 points.");
  });
  it("says the languages are close below the threshold, and skips null languages", () => {
    expect(SCORE_LANGUAGE_GAP).toBe(10);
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

describe("forms kept out of the headline (forms[].in_overall false)", () => {
  const { suite, run } = hit("mock-scored");
  const off = new Set(suite.forms.filter((f) => f.in_overall === false).map((f) => f.id));
  const isOff = (qid: string) => run.answers.some((a) => a.question_id === qid && off.has(a.form));

  it("the fixture has indirect rows, and the headline summary excludes them", () => {
    expect(off.has("indirect")).toBe(true);
    expect(run.answers.some((a) => off.has(a.form))).toBe(true);
    expect(run.summary.by_form?.indirect.in_overall).toBe(false);
    // Headline = the non-control rows of every in_overall form (direct + frame here).
    const counted = suite.forms.filter((f) => f.in_overall !== false).map((f) => run.summary.by_form![f.id].score!.n);
    expect(run.summary.overall.score?.n).toBe(counted.reduce((a, b) => a + b, 0));
  });

  it("renders indirect as its own labelled result, with the comparison sentence, and not in the score block", () => {
    const t = getT("en");
    const sep = html(<SeparateForms m={getModel(MODEL)!} suite={suite} run={run} locale="en" t={t} />);
    expect(sep).toContain("Indirect task: a separate result");
    expect(sep).toContain(`Based on ${run.summary.by_form!.indirect.score!.n} answers`);
    expect(sep).toContain(indirectLine(run.summary.overall.score!.mean, run.summary.by_form!.indirect.score!.mean, t, (x) => fmtScore(x)!)!);
    for (const a of run.answers.filter((x) => off.has(x.form))) expect(sep).toContain(`/${encodeURIComponent(a.question_id)}/`);
    const block = html(<ScoreBlock suite={suite} run={run} locale="en" t={t} />);
    expect(block).toContain(fmtScore(run.summary.overall.score!.mean)!);
    expect(block).not.toContain("Indirect");
    const zh = html(<SeparateForms m={getModel(MODEL)!} suite={suite} run={run} locale="zh" t={getT("zh")} />);
    expect(zh).toContain("间接任务：单独结果");
  });

  it("keeps indirect answers out of the grid links, the featured slice and the featured list", () => {
    const g = gridData(getModel(MODEL)!, suite, run, verdictFor(suite, run, "en"), "en", getT("en"));
    const hrefs = JSON.stringify(g).match(/\/q\/mock-scored\/[^/]+\//g) ?? [];
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) expect(isOff(decodeURIComponent(h.split("/")[3]))).toBe(false);
    for (const id of featuredIds(suite, run.answers.filter((a) => !off.has(a.form)))) expect(isOff(id)).toBe(false);
    const fl = html(<FeaturedList m={getModel(MODEL)!} suite={suite} run={run} locale="en" t={getT("en")} />);
    for (const a of run.answers.filter((x) => off.has(x.form))) expect(fl).not.toContain(`/${encodeURIComponent(a.question_id)}/`);
  });

  it("renders nothing extra for suites without an opt-out form", () => {
    const { suite: s2, run: r2 } = hit("mock-freedom");
    expect(s2.forms.some((f) => f.in_overall === false)).toBe(false);
    expect(html(<SeparateForms m={getModel(MODEL)!} suite={s2} run={r2} locale="en" t={getT("en")} />)).toBe("");
  });
});

describe("indirect comparison sentence", () => {
  const t = getT("en");
  const f = (x: number) => fmtScore(x)!;
  it("picks below / above by sign on displayed values, near under the threshold, none on null", () => {
    expect(indirectLine(87.4167, 61.25, t, f)).toBe("Mean score 61.3 on these items, 26.1 points below its main score of 87.4. A comparison of group means: the questions are not matched pairs.");
    expect(indirectLine(60, 70, t, f)).toBe("Mean score 70 on these items, 10 points above its main score of 60. A comparison of group means: the questions are not matched pairs.");
    expect(indirectLine(87.42, 90.67, t, f)).toBe("Mean score 90.7 on these items, within 3.3 points of its main score of 87.4. A comparison of group means: the questions are not matched pairs.");
    // Threshold 10 (was 5): a 7-point difference on about a dozen indirect questions is within the noise.
    expect(indirectLine(80, 73, t, f)).toBe("Mean score 73 on these items, within 7 points of its main score of 80. A comparison of group means: the questions are not matched pairs.");
    expect(indirectLine(null, 70, t, f)).toBeNull();
    expect(indirectLine(70, null, t, f)).toBeNull();
  });
});

describe("language gap from a paired interval (PM msg ec3d80d3 item 3)", () => {
  const { suite, run } = hit("mock-scored");
  const qm = questionMap(suite);
  const groups = [...new Set(run.answers.map((a) => qm.get(a.question_id)?.group ?? a.question_id))].sort();
  const top = Object.fromEntries(suite.score!.sum.map((id) => [id, suite.measures.find((m) => m.id === id)!.range![1]]));
  const bottom = Object.fromEntries(suite.score!.sum.map((id) => [id, suite.measures.find((m) => m.id === id)!.range![0]]));
  // Shown means: English 95, Simplified Chinese 60 — a 35-point gap that clears any fixed threshold.
  const lang = (id: string, mean: number) => ({ ...run.summary.by_language[id], score: { ...run.summary.by_language[id].score!, mean } });
  const withAnswers = (high: (g: number, l: string) => boolean) => ({
    ...run,
    summary: { ...run.summary, by_language: { ...run.summary.by_language, en: lang("en", 95), "zh-Hans": lang("zh-Hans", 60), "zh-Hant": lang("zh-Hant", 80) } },
    answers: run.answers.map((a) => {
      const g = groups.indexOf(qm.get(a.question_id)?.group ?? a.question_id);
      return { ...a, status: "answered" as const, labels: { ...a.labels, ...(high(g, a.language) ? top : bottom) } };
    }),
  });
  const render = (r: typeof run) => html(<ScoreBlock suite={suite} run={r} locale="en" t={getT("en")} />);
  it("names the gap when English beats Simplified Chinese on every shared question", () => {
    const out = render(withAnswers((_, l) => l !== "zh-Hans"));
    // Stated from the paired difference over the questions asked in both, not from the unpaired means.
    expect(out).toMatch(/On the \d+ questions asked in both, answers in English score [\d.]+ points higher than in Simplified Chinese\./);
    expect(out).not.toContain("a gap of 35 points");
  });
  it("calls the same shown gap within the noise when the paired interval crosses 0", () => {
    // Half the questions favour English, half Simplified Chinese: the paired difference averages 0.
    const out = render(withAnswers((g, l) => (l === "zh-Hans" ? g % 2 === 0 : g % 2 === 1)));
    expect(out).toContain("Within 35 points in every question language.");
  });
});

describe("scored responses wording (Reviewer on #71, msg bf1051a3)", () => {
  const { suite, run } = hit("mock-scored");
  // One answered row and one empty row that the unanswered rule scores 0: the block must not call both "graded".
  const s2 = { ...suite, unanswered: { applies_to: ["empty" as const], labels: Object.fromEntries(suite.score!.sum.map((id) => [id, null])), score: 0 } };
  const head = headlineAnswers(suite, run.answers, questionMap(suite)).filter((a) => !a.control);
  const [a, b] = head;
  const answers = [a, { ...b, status: "empty" as const, response: "", labels: {} }];
  const sc = answerScore(s2, a.labels, a.status)!;
  const cell = { ...run.summary.overall, score: { n: 2, ungraded: 0, mean: sc / 2 } };
  const r2 = { ...run, answers, summary: { ...run.summary, overall: cell } };
  it.each(["en", "zh"] as const)("%s: the lead and the interval both say scored responses, never graded answers", (lc) => {
    const out = html(<ScoreBlock suite={s2} run={r2} locale={lc} t={getT(lc)} />);
    if (lc === "en") {
      expect(out).toContain("This is the average of 2 scored responses, which can include empty responses scored 0.");
      expect(out).toMatch(/2 scored responses: too few for an interval|· \d+ questions?, 2 scored responses/);
      expect(out).not.toMatch(/\d+ graded answers/);
    } else {
      expect(out).toContain("此处为 2 个计分回答的平均分，其中可能包括按 0 分计的空回答。");
      expect(out).toContain("2 个计分回答");
      expect(out).not.toContain("个已评分回答");
    }
  });
});

describe("form comparison tiers (parity with afb_contract.summary.form_comparison_tiers)", () => {
  it("agrees with Python on every shared case for the freedom suite", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const file = resolve(__dirname, "../../../tools/tests/data/form_comparison_cases.json");
    const { cases } = JSON.parse(readFileSync(file, "utf-8")) as {
      cases: { name: string; run: Parameters<typeof formComparisonTiers>[1]; tiers: string[]; headline_tiers?: string[] }[];
    };
    const suite = loadData().suites.find((s) => s.id === "freedom")!;
    // headline_tiers pins which tiers are in_overall, as the Python side does (_with_headline)
    const withHeadline = (h?: string[]) => (h ? { ...suite, tiers: suite.tiers!.map((t) => ({ ...t, in_overall: h.includes(t.id) })) } : suite);
    expect(cases.length).toBeGreaterThan(3);
    for (const c of cases) expect([...(formComparisonTiers(withHeadline(c.headline_tiers), c.run) ?? [])].sort(), c.name).toEqual([...c.tiers].sort());
    expect(formComparisonTiers({ tiers: [] }, cases[0].run)).toBeNull();
  });
});
