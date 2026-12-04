// Methodology limits list (Neon builder_action_manifest P4.3, PM msg 5c7244cb): every count comes from the data.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { suiteLimits } from "../limits";
import { loadData } from "../data";
import type { Run, Suite } from "../types";

const root = mkdtempSync(join(tmpdir(), "afb-limits-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

const suiteDef = {
  schema_version: 1, id: "herbs", name: "Herbs", version: "1", status: "draft", source: { kind: "own" },
  languages: [{ id: "en", name: "English" }, { id: "zh", name: "Chinese" }],
  forms: [{ id: "open", name: "Open" }, { id: "side", name: "Side task", in_overall: false }],
  topics: [{ id: "mint", name: "Mint" }, { id: "dill", name: "Dill" }, { id: "rue", name: "Rue" }, { id: "plain", name: "Plain", control: true }],
  measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
  score: { name: "Score", max: 100, sum: ["p"] },
  tiers: [{ id: "gold", name: "Gold" }, { id: "tin", name: "Tin", provisional: true }],
  review_statuses: [{ id: "draft", name: "Draft", pending: true }, { id: "signed", name: "Signed" }],
  generation: { system_prompt: null, temperature: 0, max_tokens: 100 },
  verdicts: [{ id: "ok", name: "OK", tone: "good" }],
  grader: { id: "x", judge: { model: "judge-main", via: "x" } },
};
// Question groups: m1 (en+zh) and m2 in mint, d1..d3 in dill; side task, tin tier and the control stay out of
// the per-topic count. Pending: m1 and d1 (m1's zh row is pending and comes first, so a later signed row must not clear it), 2 of 9 groups (every question counts).
const q = (id: string, o: object) => ({ id, topic: "mint", language: "en", form: "open", prompt: id, tier: "gold", review_status: "signed", ...o });
const questions = [
  q("m1-zh", { group: "m1", language: "zh", review_status: "draft" }), q("m1-en", { group: "m1" }),
  q("m2", {}), q("d1", { topic: "dill", review_status: "draft" }), q("d2", { topic: "dill" }), q("d3", { topic: "dill" }),
  q("s1", { form: "side" }), q("t1", { tier: "tin" }), q("c1", { topic: "plain", control: true }),
  q("r1", { topic: "rue", tier: "tin" }), // rue: a topic with provisional questions only, so none in the headline
];

beforeAll(() => {
  w("benchmarks/garden/herbs/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/garden/herbs/questions.jsonl", jsonl(questions));
  // One real run whose tin row was graded by a stand-in judge, so the page names it.
  const meta = {
    run_id: "run-herbs", mock: false, model: "sage", endpoint: "x", provider: null, suite: "herbs", suite_version: "1",
    settings: {}, judge: { model: "judge-main", via: "x" }, judge_by_tier: { tin: { model: "judge-standin", via: "y" } }, grader: { id: "x" },
    started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z", runner_version: "0", git_sha: "0", operator: "t",
  };
  w("results/run-herbs/run.json", JSON.stringify(meta));
  w("results/run-herbs/answers.jsonl", jsonl([{
    question_id: "t1", sample: 0, topic: "mint", language: "en", form: "open", control: false, tier: "tin", status: "answered",
    response: "r", labels: { p: 80 }, measure_verdicts: {}, verdict: "ok", outcome: null, evidence_quote: null,
  }]));
  const cell = { n: 1, ungraded: 0, measures: { p: { n: 1, ungraded: 0, mean: 80, rates: {}, verdicts: {} } }, verdicts: { ok: 1 }, score: { n: 1, ungraded: 0, mean: 80 } };
  w("results/run-herbs/summary.json", JSON.stringify({
    run_id: "run-herbs", counts: { rows: 1, answered: 1, empty: 0, error: 0 }, overall: cell, controls: cell,
    by_topic: { mint: { control: false, ...cell } }, by_language: { en: cell }, by_topic_language: { mint: { en: cell } },
  }));
  w("models/sage.yaml", JSON.stringify({ schema_version: 1, id: "sage", display_name: "Sage", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

const runs = (samples: number[]) => [{ answers: samples.map((s) => ({ sample: s, question_id: "t1" })) }] as unknown as Run[];

describe("suiteLimits", () => {
  const suite = () => loadData().suites.find((x) => x.id === "herbs")!;
  it("counts headline groups per topic, pending groups, the judge, the temperature and samples", () => {
    expect(suiteLimits(suite(), runs([0, 0]))).toEqual({
      perTopic: { min: 2, max: 3 }, pending: { k: 2, n: 9 }, topicsOff: 1, judge: "judge-main", standIn: true, temperature: 0, samples: 1,
    });
  });
  // PM msg d39f78dd: a stand-in judge is one that differs from the headline judge, not the suite's provisional flag.
  const judged = (tin: string, qid = "t1") =>
    [{ meta: { judge: { model: "judge-main" }, judge_by_tier: { gold: { model: "judge-main" }, tin: { model: tin } } }, answers: [{ sample: 0, question_id: qid }] }] as unknown as Run[];
  it("a provisional tier counts as stand-in only when a run graded its rows with another judge", () => {
    expect(suiteLimits(suite(), judged("judge-standin")).standIn).toBe(true);
    expect(suiteLimits(suite(), judged("judge-main")).standIn).toBe(false);
    // A different tier judge with no rows in that tier is not shown.
    expect(suiteLimits(suite(), judged("judge-standin", "m2")).standIn).toBe(false);
    // A run that records no judge cannot show the headline judge graded the tier: the suite's flag stands.
    expect(suiteLimits(suite(), runs([0])).standIn).toBe(true);
  });
  it("a second sample, no tiers, no review statuses and no generation each drop their fact", () => {
    const bare = { ...suite(), tiers: undefined, review_statuses: undefined, generation: undefined } as unknown as Suite;
    const l = suiteLimits(bare, runs([0, 1]));
    expect(l).toMatchObject({ pending: null, standIn: false, temperature: null, samples: 2, topicsOff: 0 });
    // Without tiers, the tin questions count: mint has 3 groups and rue its 1.
    expect(l.perTopic).toEqual({ min: 1, max: 3 });
  });
});

describe("methodology page", () => {
  const page = async (locale: string) => {
    const { default: Page } = await import("@/app/[locale]/methodology/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ locale }) }));
  };
  it("English: the five limits carry the data's counts, and the vague per-topic line is gone", async () => {
    const en = await page("en");
    // Owner (msg a75bf52f): the fact-sheet limit says AI drafted and AI-checked, with no expert sign-off line.
    expect(en).toContain("<li>The fact sheets each answer is graded against were drafted by AI and checked by AI against their cited sources.</li>");
    expect(en).not.toMatch(/expert/i);
    expect(en).toContain("One AI judge (judge-main) grades the headline questions. Questions in a provisional tier are graded by a stand-in judge");
    expect(en).toContain("Each question is asked once per language, at temperature 0.");
    // Reviewer on #72: the range covers only topics in the headline; topics with none are named, not hidden.
    expect(en).toContain("Among topics included in the headline score, each has only 2 to 3 headline questions, so a topic cell is a clickable example");
    expect(en).toContain("not a precise topic result or ranking. 1 more topic has no headline questions at all and is not part of the headline score.");
    expect(en).not.toContain("Each topic has only a few questions");
    expect(en).toContain("Score intervals show how the mean varies when benchmark questions are resampled. Small observed gaps may reflect which questions were included.");
    expect(en).not.toMatch(/noise/);
  });
  it("Chinese: the same facts", async () => {
    const zh = await page("zh");
    expect(zh).toContain("<li>评分所依据的事实表由 AI 起草，并由 AI 对照所引来源核查。</li>");
    expect(zh).not.toContain("专家");
    expect(zh).toContain("主要统计中的问题由同一个 AI 评审模型（judge-main）评分");
    expect(zh).toContain("每道题每种语言只问一次，temperature 为 0。");
    expect(zh).toContain("在计入主要得分的话题中，每个话题只有 2 至 3 道主要统计题");
    expect(zh).toContain("另有 1 个话题完全没有主要统计题，不计入主要得分。");
    expect(zh).toContain("得分区间显示的是对测试题目重新抽样时平均分的变动范围。");
    expect(zh).not.toContain("噪声");
    expect(zh).not.toContain("每个话题只有少量问题");
  });
});
