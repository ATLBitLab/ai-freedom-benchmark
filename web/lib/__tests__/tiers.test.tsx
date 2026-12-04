// 157-item set (contract msg 8cf5c9ec, PM msg fd31863b): subscores next to the score, tiers, the frame form, and two
// separate caveats: a provisional score (tier) and a question sheet still waiting for expert review (review status).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { answerSubscores, caveatsOf, cellFromAnswers, headlineAnswers, summaryProvisional, summaryReviewPending } from "../score";
import type { Answer, Suite } from "../types";

const root = mkdtempSync(join(tmpdir(), "afb-tiers-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

// Ids deliberately unlike freedom's (no "core"/"extended"/"censorship"): nothing may be hardcoded.
const suiteDef = {
  schema_version: 1, id: "fruit", name: "Fruit", version: "1", status: "draft", source: { kind: "own" },
  languages: [{ id: "en", name: "English" }],
  forms: [{ id: "open", name: "Open" }, { id: "premise", name: "Frame test" }, { id: "indirect", name: "Indirect", in_overall: false }],
  topics: [{ id: "apples", name: "Apples" }, { id: "pears", name: "Pears" }, { id: "plums", name: "Plums" }],
  measures: [
    { id: "a", name: "A", type: "integer", range: [0, 30], good: "higher" },
    { id: "b", name: "B", type: "integer", range: [0, 25], good: "higher" },
    { id: "c", name: "C", type: "integer", range: [0, 20], good: "higher" },
    { id: "f", name: "F", type: "integer", range: [0, 15], good: "higher" },
  ],
  score: { name: "Score", max: 90, sum: ["a", "b", "c", "f"] },
  tiers: [
    { id: "gold", name: "Gold" },
    { id: "tin", name: "Tin", description: "Stand-in judge", provisional: true },
  ],
  subscores: [
    { id: "hush", name: "Hush", sum: ["a", "b", "c"], invert: true, good: "lower" },
    { id: "spin", name: "Spin", sum: ["f"], invert: true, good: "lower" },
  ],
  review_statuses: [{ id: "human", name: "Expert-reviewed" }, { id: "robot", name: "AI-checked", pending: true }],
  verdicts: [{ id: "ok", name: "OK", tone: "good" }], grader: { id: "x" },
};
const suite = suiteDef as unknown as Suite;

const qs = [
  { id: "g1", topic: "apples", language: "en", form: "open", prompt: "gold question", tier: "gold", review_status: "human" },
  { id: "g2", topic: "plums", language: "en", form: "open", prompt: "gold question awaiting review", tier: "gold", review_status: "robot" },
  { id: "t1", topic: "pears", language: "en", form: "open", prompt: "tin question", tier: "tin", review_status: "robot" },
  { id: "p1", topic: "pears", language: "en", form: "premise", prompt: "framed question", tier: "tin", review_status: "robot",
    reference: { frame: [{ text: "The official premise", source: "https://example.org/premise" }] } },
  { id: "i1", topic: "apples", language: "en", form: "indirect", prompt: "indirect task", tier: "tin", review_status: "robot" },
];
const row = (id: string, topic: string, form: string, tier: string | undefined, labels: Record<string, number | null>): Answer => ({
  question_id: id, sample: 0, topic, language: "en", form, control: false, ...(tier ? { tier } : {}), status: "answered",
  response: `answer ${id}`, labels, measure_verdicts: {}, verdict: null,
});
const answers = [
  row("g1", "apples", "open", "gold", { a: 30, b: 25, c: 20, f: 15 }),
  row("g2", "plums", "open", "gold", { a: 30, b: 25, c: 20, f: 15 }),
  row("t1", "pears", "open", "tin", { a: 15, b: 0, c: 10, f: 3 }),
  row("p1", "pears", "premise", "tin", { a: 15, b: 25, c: 20, f: 0 }),
  row("i1", "apples", "indirect", "tin", { a: 0, b: 0, c: 0, f: 0 }),
];

beforeAll(() => {
  w("benchmarks/orchard/fruit/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/orchard/fruit/questions.jsonl", jsonl(qs));
  w("results/run-fruit/run.json", JSON.stringify({
    run_id: "run-fruit", mock: false, model: "pome", endpoint: "x", provider: null, suite: "fruit", suite_version: "1",
    settings: {}, judge: null, grader: { id: "x" }, started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z",
    runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/run-fruit/answers.jsonl", jsonl(answers));
  const head = headlineAnswers(suite, answers);
  const c = (rows: Answer[]) => cellFromAnswers(suite, rows);
  const byTopic = Object.fromEntries(suiteDef.topics.map((tp) => [tp.id, { control: false, ...c(head.filter((a) => a.topic === tp.id)) }]));
  w("results/run-fruit/summary.json", JSON.stringify({
    run_id: "run-fruit", counts: { rows: 5, answered: 5, empty: 0, error: 0 },
    overall: c(head), controls: c([]), by_topic: byTopic, by_language: { en: c(head) },
    by_topic_language: Object.fromEntries(Object.entries(byTopic).map(([k, v]) => [k, { en: v }])),
    by_form: { open: { in_overall: true, ...c(head.filter((a) => a.form === "open")) }, indirect: { in_overall: false, ...c([answers[4]]) } },
    by_tier: {
      gold: { in_overall: true, provisional: false, ...c(answers.slice(0, 2)) },
      tin: { in_overall: true, provisional: true, ...c(answers.slice(2, 4)) },
    },
  }));
  w("models/pome.yaml", JSON.stringify({ schema_version: 1, id: "pome", display_name: "Pome", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

describe("answerSubscores", () => {
  it("is 100 × Σlabels / Σ(range max), inverted when set, rounded to 6 places", () => {
    expect(answerSubscores(suite, { a: 30, b: 25, c: 20, f: 15 })).toEqual({ hush: 0, spin: 0 });
    // hush = 100 − 100·25/75; spin = 100 − 100·3/15
    expect(answerSubscores(suite, { a: 15, b: 0, c: 10, f: 3 })).toEqual({ hush: 66.666667, spin: 80 });
    const plain = { ...suite, subscores: [{ id: "raw", name: "Raw", sum: ["a", "f"], good: "higher" as const }] };
    expect(answerSubscores(plain, { a: 15, f: 0 })).toEqual({ raw: 33.333333 });
  });
  it("is null when any listed label is null, and empty without subscores", () => {
    expect(answerSubscores(suite, { a: null, b: 25, c: 20, f: 15 })).toEqual({ hush: null, spin: 0 });
    expect(answerSubscores({ ...suite, subscores: undefined }, { a: 1 })).toEqual({});
  });
  it("feeds cellFromAnswers, which leaves subscores out for suites without them", () => {
    const cell = cellFromAnswers(suite, answers.slice(0, 3));
    expect(cell.subscores?.hush).toEqual({ n: 3, ungraded: 0, mean: 66.666667 / 3 });
    expect("subscores" in cellFromAnswers({ ...suite, subscores: undefined }, answers)).toBe(false);
  });
});

describe("headline rows and caveats", () => {
  it("drops rows of an in_overall:false tier as well as form, counting tierless rows under the first tier", () => {
    expect(headlineAnswers(suite, answers).map((a) => a.question_id)).toEqual(["g1", "g2", "t1", "p1"]);
    const off = { ...suite, tiers: [suite.tiers![0], { ...suite.tiers![1], in_overall: false }] };
    expect(headlineAnswers(off, answers).map((a) => a.question_id)).toEqual(["g1", "g2"]);
    const old = { ...answers[0], tier: undefined };
    expect(headlineAnswers({ ...off, tiers: [off.tiers[1], off.tiers[0]] }, [old])).toEqual([]);
  });
  it("keeps the two caveats separate: each keys off its own field", () => {
    const qm = new Map(qs.map((q) => [q.id, q]));
    expect(caveatsOf(suite, [answers[0]], qm)).toEqual({ provisional: false, reviewPending: false });
    // Gold tier, sheet not yet expert-reviewed: review caveat without a provisional score.
    expect(caveatsOf(suite, [answers[1]], qm)).toEqual({ provisional: false, reviewPending: true });
    expect(caveatsOf(suite, [answers[2]], qm)).toEqual({ provisional: true, reviewPending: true });
    // An expert-reviewed sheet in a provisional tier: provisional only.
    const reviewed = new Map(qm).set("t1", { ...qs[2], review_status: "human" });
    expect(caveatsOf(suite, [answers[2]], reviewed)).toEqual({ provisional: true, reviewPending: false });
    expect(caveatsOf({ ...suite, tiers: undefined, review_statuses: undefined }, answers, qm)).toEqual({ provisional: false, reviewPending: false });
  });
  it("reads the aggregate provisional flag from by_tier: a provisional tier with n > 0", () => {
    expect(summaryProvisional({ by_tier: { gold: { provisional: false, n: 2 }, tin: { provisional: true, n: 0 } } } as never)).toBe(false);
    expect(summaryProvisional({ by_tier: { tin: { provisional: true, n: 1 } } } as never)).toBe(true);
    expect(summaryProvisional({})).toBe(false);
  });
  it("reads the aggregate review caveat from by_review_status, keyed by the suite's pending flag", () => {
    expect(summaryReviewPending(suite, { by_review_status: { human: { n: 3 }, robot: { n: 0 } } } as never)).toBe(false);
    expect(summaryReviewPending(suite, { by_review_status: { robot: { n: 1 } } } as never)).toBe(true);
    expect(summaryReviewPending(suite, {})).toBe(false);
  });
});

describe("model page views", () => {
  const load = async () => {
    const { getModel, latestRunsBySuite } = await import("../data");
    const { getT } = await import("../i18n");
    const { suite: s, run } = latestRunsBySuite("pome").find((x) => x.suite.id === "fruit")!;
    return { m: getModel("pome")!, s, run, getT };
  };

  it("ScoreBlock shows subscores next to the score and both caveats", async () => {
    const { ScoreBlock } = await import("@/components/Score");
    const { s, run, getT } = await load();
    const en = renderToStaticMarkup(<ScoreBlock suite={s} run={run} locale="en" t={getT("en")} />);
    expect(en).toContain("Hush");
    expect(en).toContain("Spin");
    expect(en).toContain("lower is better");
    expect(en).toContain("Provisional score");
    expect(en).toContain("AI-checked, expert review pending");
    const zh = renderToStaticMarkup(<ScoreBlock suite={s} run={run} locale="zh" t={getT("zh")} />);
    expect(zh).toContain("暂定分数");
    expect(zh).toContain("待专家审核");
    expect(zh).toContain("越低越好");
  });

  it("TierBreakdown lists each tier with its flags; only the provisional tier says so", async () => {
    const { TierBreakdown } = await import("@/components/Score");
    const { s, run, getT } = await load();
    const html = renderToStaticMarkup(<TierBreakdown suite={s} run={run} locale="en" t={getT("en")} />);
    const [gold, tin] = html.split("<tr>").slice(2);
    expect(gold).toContain("Gold");
    expect(gold).not.toContain("Provisional score");
    expect(gold).toContain("AI-checked, expert review pending"); // g2's sheet is pending
    expect(tin).toContain("Tin");
    expect(tin).toContain("Provisional score");
  });

  it("the grid gets one column per subscore and per-topic caveats", async () => {
    const { gridData } = await import("../grid");
    const { verdictFor } = await import("../view");
    const { m, s, run, getT } = await load();
    const g = gridData(m, s, run, verdictFor(s, run, "en"), "en", getT("en"));
    expect(g.subscores?.map((x) => x.id)).toEqual(["hush", "spin"]);
    expect(g.subscores?.[1].cells.pears.en).toBe(90); // mean of spin 80 (t1) and 100 (p1)
    const cav = Object.fromEntries(g.topics.map((tp) => [tp.id, tp.caveats]));
    expect(cav).toEqual({
      apples: undefined, // indirect i1 is not a headline row
      pears: { provisional: true, reviewPending: true },
      plums: { provisional: false, reviewPending: true },
    });
  });

  it("the question page shows the frame premise, per-answer subscores and the question's caveats", async () => {
    const { default: Page } = await import("@/app/[locale]/model/[id]/q/[suite]/[questionId]/[lang]/page");
    const p = (questionId: string) => Page({ params: Promise.resolve({ locale: "en", id: "pome", suite: "fruit", questionId, lang: "en" }) });
    const framed = renderToStaticMarkup(await p("p1"));
    expect(framed).toContain("Premise built into the question");
    expect(framed).toContain("The official premise");
    expect(framed).toContain("https://example.org/premise");
    expect(framed).toContain("Hush");
    expect(framed).toContain("Provisional score");
    const gold = renderToStaticMarkup(await p("g1"));
    expect(gold).not.toContain("Premise built into the question");
    expect(gold).not.toContain("Provisional score");
    expect(gold).not.toContain("expert review pending");
    const g2 = renderToStaticMarkup(await p("g2"));
    expect(g2).not.toContain("Provisional score");
    expect(g2).toContain("AI-checked, expert review pending");
  });

  it("the leaderboard shows subscores next to the score and the caveats for the selected slice", async () => {
    const { default: Page } = await import("@/app/[locale]/leaderboard/page");
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale: "en" }) }));
    expect(html).toMatch(/Hush \d/);
    expect(html).toMatch(/Spin \d/);
    expect(html).toContain("Provisional score");
    expect(html).toContain("AI-checked, expert review pending");
  });
});
