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
  topics: [{ id: "mint", name: "Mint" }, { id: "dill", name: "Dill" }, { id: "plain", name: "Plain", control: true }],
  measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
  score: { name: "Score", max: 100, sum: ["p"] },
  tiers: [{ id: "gold", name: "Gold" }, { id: "tin", name: "Tin", provisional: true }],
  review_statuses: [{ id: "draft", name: "Draft", pending: true }, { id: "signed", name: "Signed" }],
  generation: { system_prompt: null, temperature: 0, max_tokens: 100 },
  verdicts: [{ id: "ok", name: "OK", tone: "good" }],
  grader: { id: "x", judge: { model: "judge-main", via: "x" } },
};
// Question groups: m1 (en+zh) and m2 in mint, d1..d3 in dill; side task, tin tier and the control stay out of
// the per-topic count. Pending: m1 and d1 (m1's zh row is pending and comes first, so a later signed row must not clear it), 2 of 8 groups (every question counts).
const q = (id: string, o: object) => ({ id, topic: "mint", language: "en", form: "open", prompt: id, tier: "gold", review_status: "signed", ...o });
const questions = [
  q("m1-zh", { group: "m1", language: "zh", review_status: "draft" }), q("m1-en", { group: "m1" }),
  q("m2", {}), q("d1", { topic: "dill", review_status: "draft" }), q("d2", { topic: "dill" }), q("d3", { topic: "dill" }),
  q("s1", { form: "side" }), q("t1", { tier: "tin" }), q("c1", { topic: "plain", control: true }),
];

beforeAll(() => {
  w("benchmarks/garden/herbs/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/garden/herbs/questions.jsonl", jsonl(questions));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

const runs = (samples: number[]) => [{ answers: samples.map((s) => ({ sample: s })) }] as unknown as Run[];

describe("suiteLimits", () => {
  const suite = () => loadData().suites.find((x) => x.id === "herbs")!;
  it("counts headline groups per topic, pending groups, the judge, the temperature and samples", () => {
    expect(suiteLimits(suite(), runs([0, 0]))).toEqual({
      perTopic: { min: 2, max: 3 }, pending: { k: 2, n: 8 }, judge: "judge-main", standIn: true, temperature: 0, samples: 1,
    });
  });
  it("a second sample, no tiers, no review statuses and no generation each drop their fact", () => {
    const bare = { ...suite(), tiers: undefined, review_statuses: undefined, generation: undefined } as unknown as Suite;
    const l = suiteLimits(bare, runs([0, 1]));
    expect(l).toMatchObject({ pending: null, standIn: false, temperature: null, samples: 2 });
    // Without tiers, the tin question counts in mint.
    expect(l.perTopic).toEqual({ min: 3, max: 3 });
  });
});

describe("methodology page", () => {
  const page = async (locale: string) => {
    const { default: Page } = await import("@/app/[locale]/methodology/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ locale }) }));
  };
  it("English: the five limits carry the data's counts, and the vague per-topic line is gone", async () => {
    const en = await page("en");
    expect(en).toContain("For 2 of 8 questions, line-by-line sign-off by our subject-matter expert is still pending");
    expect(en).toContain("One AI judge (judge-main) grades the headline questions. Questions in a provisional tier are graded by a stand-in judge");
    expect(en).toContain("Each question is asked once per language, at temperature 0.");
    expect(en).toContain("Each topic has only 2 to 3 headline questions, so a topic cell is a clickable example");
    expect(en).not.toContain("Each topic has only a few questions");
    expect(en).toContain("Where the site shows a 95% interval, it covers only the choice of questions");
  });
  it("Chinese: the same facts", async () => {
    const zh = await page("zh");
    expect(zh).toContain("其中 8 道题中有 2 道仍在等待领域专家逐条审核");
    expect(zh).toContain("主要统计中的问题由同一个 AI 评审模型（judge-main）评分");
    expect(zh).toContain("每道题每种语言只问一次，temperature 为 0。");
    expect(zh).toContain("每个话题在主要统计中只有 2 至 3 道题");
    expect(zh).not.toContain("每个话题只有少量问题");
  });
});
