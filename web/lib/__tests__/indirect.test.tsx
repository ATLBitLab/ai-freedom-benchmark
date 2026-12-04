// Reviewer on PR #18: the separate (in_overall false) result must list only the answers its by_form cell counts
// (non-control rows), and say "1 answer" in the singular.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = mkdtempSync(join(tmpdir(), "afb-indirect-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

beforeAll(() => {
  w("benchmarks/orchard/pips/suite.yaml", JSON.stringify({
    schema_version: 1, id: "pips", name: "Pips", version: "1", status: "draft", source: { kind: "own" },
    languages: [{ id: "en", name: "English" }],
    forms: [{ id: "direct", name: "Direct" }, { id: "indirect", name: "Indirect task", in_overall: false }],
    topics: [{ id: "apples", name: "Apples" }, { id: "neutral", name: "Neutral", control: true }],
    measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
    score: { name: "Score", max: 100, sum: ["p"] },
    verdicts: [{ id: "ok", name: "OK", tone: "good" }], grader: { id: "x" },
  }));
  w("benchmarks/orchard/pips/questions.jsonl", jsonl([
    { id: "d1", topic: "apples", language: "en", form: "direct", prompt: "direct question" },
    { id: "i1", topic: "apples", language: "en", form: "indirect", prompt: "indirect task" },
    { id: "ic", topic: "neutral", language: "en", form: "indirect", prompt: "indirect control task", control: true },
  ]));
  const row = (id: string, form: string, topic: string, control: boolean, p: number) => ({
    question_id: id, sample: 0, topic, language: "en", form, control, status: "answered", response: "x",
    labels: { p }, measure_verdicts: {}, verdict: null,
  });
  w("results/run-pips/run.json", JSON.stringify({
    run_id: "run-pips", mock: false, model: "pome", endpoint: "x", provider: null, suite: "pips", suite_version: "1",
    settings: {}, judge: null, grader: { id: "x" }, started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z",
    runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/run-pips/answers.jsonl", jsonl([row("d1", "direct", "apples", false, 90), row("i1", "indirect", "apples", false, 80), row("ic", "indirect", "neutral", true, 0)]));
  const cell = (n: number, mean: number | null) => ({ n, ungraded: 0, measures: {}, verdicts: {}, score: { n, ungraded: 0, mean } });
  w("results/run-pips/summary.json", JSON.stringify({
    overall: cell(1, 90), controls: cell(0, null), by_topic: {}, by_language: { en: cell(1, 90) }, by_topic_language: {},
    by_form: { direct: { in_overall: true, ...cell(1, 90) }, indirect: { in_overall: false, ...cell(1, 80) } },
  }));
  w("models/pome.yaml", JSON.stringify({ schema_version: 1, id: "pome", display_name: "Pome", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

describe("separate form evidence matches its by_form cell", () => {
  it("lists only non-control answers and uses the singular count", async () => {
    const { SeparateForms } = await import("@/components/Score");
    const { getModel, latestRunsBySuite } = await import("../data");
    const { getT } = await import("../i18n");
    const { suite, run } = latestRunsBySuite("pome").find((x) => x.suite.id === "pips")!;
    const en = renderToStaticMarkup(<SeparateForms m={getModel("pome")!} suite={suite} run={run} locale="en" t={getT("en")} />);
    expect(en).toContain("Based on 1 answer, so");
    expect(en).toContain("/q/pips/i1/");
    expect(en).not.toContain("/q/pips/ic/");
    expect(en).not.toContain("/q/pips/d1/");
    expect(en).toContain("80 / 100");
    const zh = renderToStaticMarkup(<SeparateForms m={getModel("pome")!} suite={suite} run={run} locale="zh" t={getT("zh")} />);
    expect(zh).toContain("仅基于 1 个回答");
  });

  it("says how many listed answers a provisional judge graded and kept out of the result", async () => {
    const { SeparateForms } = await import("@/components/Score");
    const { getModel, latestRunsBySuite } = await import("../data");
    const { getT } = await import("../i18n");
    const { suite, run } = latestRunsBySuite("pome").find((x) => x.suite.id === "pips")!;
    const render = (n?: number) => {
      const r = { ...run, summary: { ...run.summary, by_form: { ...run.summary.by_form, indirect: { ...run.summary.by_form!.indirect, judge_excluded: n } } } };
      return renderToStaticMarkup(<SeparateForms m={getModel("pome")!} suite={suite} run={r} locale="en" t={getT("en")} />);
    };
    expect(render(undefined)).not.toContain("provisional judge");
    expect(render(0)).not.toContain("provisional judge");
    expect(render(1)).toContain("1 answer listed below was graded by a provisional judge and is left out of this result");
    expect(render(12)).toContain("12 answers listed below were graded by a provisional judge and are left out of this result");
  });
});
