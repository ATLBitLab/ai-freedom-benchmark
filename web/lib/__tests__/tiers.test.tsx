// 157-item set (contract msg 8cf5c9ec, PM msg fd31863b): subscores next to the score, tiers, the frame form, and two
// separate caveats: a provisional score (tier) and a question sheet still waiting for expert review (review status).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { answerSubscores, caveatsOf, cellFromAnswers, headlineAnswers } from "../score";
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
  review_statuses: [{ id: "human", name: "Expert-reviewed" }, { id: "robot", name: "Owner-approved, AI-checked, expert sign-off to come", pending: true }],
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

// Reviewer on #35: badges must come only from the rows behind the number shown.
const vegDef = {
  ...suiteDef, id: "veg", name: "Veg",
  languages: [{ id: "en", name: "English" }, { id: "zh", name: "Chinese" }],
  forms: [{ id: "open", name: "Open" }],
  topics: [{ id: "beets", name: "Beets" }],
  tiers: [...suiteDef.tiers, { id: "lead", name: "Lead", provisional: true, in_overall: false }],
};
const veg = vegDef as unknown as Suite;
const vegQs = [
  { id: "v1-en", topic: "beets", language: "en", form: "open", prompt: "reviewed gold", tier: "gold", review_status: "human" },
  { id: "v1-zh", topic: "beets", language: "zh", form: "open", prompt: "provisional pending", tier: "tin", review_status: "robot" },
  { id: "v2-en", topic: "beets", language: "en", form: "open", prompt: "off-headline tier", tier: "lead", review_status: "robot" },
];
const vrow = (id: string, tier: string) => ({ ...row(id, "beets", "open", tier, { a: 30, b: 25, c: 20, f: 15 }), language: id.split("-")[1] });
const writeRun = (s: Suite, model: string, rows: Answer[]) => {
  const dir = `results/run-${s.id}-${model}`;
  w(`${dir}/run.json`, JSON.stringify({
    run_id: `run-${s.id}-${model}`, mock: false, model, endpoint: "x", provider: null, suite: s.id, suite_version: "1",
    settings: {}, judge: null, grader: { id: "x" }, started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z",
    runner_version: "0", git_sha: "0", operator: "t",
  }));
  w(`${dir}/answers.jsonl`, jsonl(rows));
  const head = headlineAnswers(s, rows, new Map());
  const c = (r: Answer[]) => cellFromAnswers(s, r);
  const langs = s.languages.map((l) => l.id);
  w(`${dir}/summary.json`, JSON.stringify({
    run_id: `run-${s.id}-${model}`, counts: { rows: rows.length, answered: rows.length, empty: 0, error: 0 },
    overall: c(head), controls: c([]),
    by_topic: Object.fromEntries(s.topics.map((tp) => [tp.id, { control: false, ...c(head.filter((a) => a.topic === tp.id)) }])),
    by_language: Object.fromEntries(langs.map((l) => [l, c(head.filter((a) => a.language === l))])),
    by_topic_language: Object.fromEntries(s.topics.map((tp) => [tp.id, Object.fromEntries(langs.map((l) => [l, c(head.filter((a) => a.topic === tp.id && a.language === l))]))])),
    by_tier: Object.fromEntries(s.tiers!.map((x) => [x.id, { in_overall: x.in_overall !== false, provisional: !!x.provisional, ...c(rows.filter((a) => a.tier === x.id)) }])),
    by_review_status: { robot: { pending: true, ...c(rows.filter((a) => a.question_id !== "v1-en")) } },
  }));
};

beforeAll(() => {
  w("benchmarks/orchard/veg/suite.yaml", JSON.stringify(vegDef));
  w("benchmarks/orchard/veg/questions.jsonl", jsonl(vegQs));
  // quince: one reviewed gold answer in the headline, one provisional/pending answer in a tier kept out of it.
  writeRun(veg, "quince", [vrow("v1-en", "gold"), vrow("v2-en", "lead")]);
  // pome: a reviewed gold answer in English and a provisional, pending answer in Chinese, same topic.
  writeRun(veg, "pome", [vrow("v1-en", "gold"), vrow("v1-zh", "tin")]);
  w("models/quince.yaml", JSON.stringify({ schema_version: 1, id: "quince", display_name: "Quince", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  w("benchmarks/orchard/fruit/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/orchard/fruit/questions.jsonl", jsonl(qs));
  w("results/run-fruit/run.json", JSON.stringify({
    run_id: "run-fruit", mock: false, model: "pome", endpoint: "x", provider: null, suite: "fruit", suite_version: "1",
    settings: {}, judge: { model: "judge-gold", via: "xai" }, grader: { id: "x" },
    judge_by_tier: { tin: { model: "judge-tin-stand-in", via: "tff" } },
    started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z",
    runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/run-fruit/answers.jsonl", jsonl(answers));
  const head = headlineAnswers(suite, answers, new Map(qs.map((q) => [q.id, q])));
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
  it("drops rows of an in_overall:false tier as well as form, resolving tierless rows from their question", () => {
    const qm = new Map(qs.map((q) => [q.id, q]));
    expect(headlineAnswers(suite, answers, qm).map((a) => a.question_id)).toEqual(["g1", "g2", "t1", "p1"]);
    const off = { ...suite, tiers: [suite.tiers![0], { ...suite.tiers![1], in_overall: false }] };
    expect(headlineAnswers(off, answers, qm).map((a) => a.question_id)).toEqual(["g1", "g2"]);
    // An old tin row (no echo) stays out whatever the tier order; it used to fall into the first tier.
    const old = { ...answers[2], tier: undefined };
    expect(headlineAnswers(off, [old], qm)).toEqual([]);
    expect(headlineAnswers({ ...off, tiers: [off.tiers[1], off.tiers[0]] }, [old], qm)).toEqual([]);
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
    expect(en).toContain('review-pending" title="Some of these questions were checked by AI.">AI-checked</span>');
    expect(en).not.toMatch(/expert review\s+pending/);
    const zh = renderToStaticMarkup(<ScoreBlock suite={s} run={run} locale="zh" t={getT("zh")} />);
    expect(zh).toContain("暂定分数");
    expect(zh).toContain(">已经 AI 核查</span>");
    expect(zh).not.toContain("待专家审核");
    expect(zh).toContain("越低越好");
  });

  it("TierBreakdown lists each tier with its flags; only the provisional tier says so", async () => {
    const { TierBreakdown } = await import("@/components/Score");
    const { s, run, getT } = await load();
    const html = renderToStaticMarkup(<TierBreakdown suite={s} run={run} locale="en" t={getT("en")} />);
    const [gold, tin] = html.split("<tr>").slice(2);
    expect(gold).toContain("Gold");
    expect(gold).not.toContain("Provisional score");
    expect(gold).toContain(">AI-checked</span>"); // g2's sheet is pending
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
      pears: { en: { provisional: true, reviewPending: true } },
      plums: { en: { provisional: false, reviewPending: true } },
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
    expect(gold).not.toContain("caveat review-pending");
    const g2 = renderToStaticMarkup(await p("g2"));
    expect(g2).not.toContain("Provisional score");
    // Owner (#113): the question page shows plain "AI-checked", never the suite's longer pending-status name.
    expect(g2).toContain('review-pending" title="Some of these questions were checked by AI.">AI-checked</span>');
    expect(g2).not.toContain("sign-off to come"); // the suite's own status name
  });

  it("the leaderboard shows subscores next to the score and the caveats for the selected slice", async () => {
    const { default: Page } = await import("@/app/[locale]/leaderboard/page");
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale: "en" }) }));
    expect(html).toMatch(/Hush \d/);
    expect(html).toMatch(/Spin \d/);
    expect(html).toContain("Provisional score");
    expect(html).toContain('caveat review-pending" title="Some of these questions were checked by AI.">AI-checked</span>');
  });

  it("a tier kept out of the headline never badges the headline score or the unfiltered leaderboard", async () => {
    const { ScoreBlock } = await import("@/components/Score");
    const { latestRunsBySuite } = await import("../data");
    const { caveatCells } = await import("../view");
    const { getT } = await import("../i18n");
    const { suite: s, run } = latestRunsBySuite("quince").find((x) => x.suite.id === "veg")!;
    // Premise: the excluded tier really has a provisional, review-pending row in the summary.
    expect(run.summary.by_tier?.lead).toMatchObject({ provisional: true, n: 1 });
    expect(run.summary.by_review_status?.robot.n).toBe(1);
    const html = renderToStaticMarkup(<ScoreBlock suite={s} run={run} locale="en" t={getT("en")} />);
    expect(html).not.toContain("Provisional score");
    expect(html).not.toContain("caveat review-pending");
    const cells = caveatCells(s, run)!;
    expect(cells["*"]["*"]).toEqual({ provisional: false, reviewPending: false });
    expect(cells.beets.en).toEqual({ provisional: false, reviewPending: false });
  });

  it("the grid shows only the caveats of the languages on screen", async () => {
    const { Grid } = await import("@/components/Grid");
    const { gridData } = await import("../grid");
    const { gridStrings } = await import("../strings");
    const { verdictFor } = await import("../view");
    const { getModel, latestRunsBySuite } = await import("../data");
    const { getT } = await import("../i18n");
    const { suite: s, run } = latestRunsBySuite("pome").find((x) => x.suite.id === "veg")!;
    const data = gridData(getModel("pome")!, s, run, verdictFor(s, run, "en"), "en", getT("en"));
    const render = (initialView?: string) => {
      const html = renderToStaticMarkup(<Grid data={data} s={gridStrings(getT("en"))} legend={[]} initialView={initialView} />);
      return { prov: html.includes("Provisional score"), pend: html.includes("caveat review-pending") };
    };
    expect(render("en")).toEqual({ prov: false, pend: false });
    expect(render("zh")).toEqual({ prov: true, pend: true });
    expect(render()).toEqual({ prov: true, pend: true }); // side by side
  });

  it("the grid drops the provisional badge when the headline judge graded the tier (PM msg d39f78dd)", async () => {
    const { Grid } = await import("@/components/Grid");
    const { gridData } = await import("../grid");
    const { gridStrings } = await import("../strings");
    const { verdictFor } = await import("../view");
    const { getModel, latestRunsBySuite } = await import("../data");
    const { getT } = await import("../i18n");
    const { suite: s, run: r0 } = latestRunsBySuite("pome").find((x) => x.suite.id === "veg")!;
    const run = { ...r0, meta: { ...r0.meta, judge: { model: "judge-gold", via: "xai" } } };
    const data = gridData(getModel("pome")!, s, run, verdictFor(s, run, "en"), "en", getT("en"));
    const html = renderToStaticMarkup(<Grid data={data} s={gridStrings(getT("en"))} legend={[]} initialView="zh" />);
    expect(html).not.toContain("Provisional score");
    expect(html).toContain('caveat review-pending" title="Some of these questions were checked by AI.">AI-checked</span>');
  });

  it("run details name the judge of each tier from run.json judge_by_tier, in both locales", async () => {
    const { default: Page } = await import("@/app/[locale]/model/[id]/page");
    const page = async (locale: string) => renderToStaticMarkup(await Page({ params: Promise.resolve({ locale, id: "pome" }) }));
    const en = await page("en");
    expect(en).toContain("judge-gold via xai");
    expect(en).toMatch(/Judge \(Tin\)<\/dt><dd><code>judge-tin-stand-in via tff<\/code>/);
    expect(en).not.toContain("Judge (Gold)"); // a tier missing from judge_by_tier was graded by `judge`
    const zh = await page("zh");
    expect(zh).toContain("评审模型（Tin）");
    expect(zh).toContain("judge-tin-stand-in via tff");
  });
});
