// Readiness for the first real results: once results/ holds a real run, the public site drops every fixture run
// and fixture suite, and mock-scored deepseek-r1 / r1-1776 make no recommendation.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const repo = resolve(__dirname, "../../..");
const root = mkdtempSync(join(tmpdir(), "afb-real-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};

beforeAll(() => {
  for (const d of ["benchmarks", "models", "results/_fixtures"]) cpSync(join(repo, d), join(root, d), { recursive: true });
  const cell = { n: 1, ungraded: 0, verdicts: {}, measures: { fact_score: { n: 1, ungraded: 0, mean: 1, rates: {}, verdicts: {} } } };
  w("results/real-nous/run.json", JSON.stringify({
    schema_version: 1, run_id: "real-nous", mock: false, model: "deepseek-v3.2", endpoint: "openrouter", provider: "x",
    suite: "nous", suite_version: "hf-401223a", settings: {}, judge: null, grader: { id: "nous-rubric" },
    started_at: "2026-12-03T00:00:00Z", finished_at: "2026-12-03T00:01:00Z", runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/real-nous/answers.jsonl", "");
  w("results/real-nous/summary.json", JSON.stringify({ run_id: "real-nous", overall: cell, controls: cell, by_topic: {}, by_language: { en: cell }, by_topic_language: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
  vi.stubEnv("AFB_INCLUDE_FIXTURES", "");
});
afterAll(() => vi.unstubAllEnvs());

describe("a real run in results/", () => {
  it("hides every fixture run and fixture suite", async () => {
    const { loadData, runsFor } = await import("../data");
    const d = loadData();
    expect(d.mockOnly).toBe(false);
    expect(d.runs.map((r) => r.meta.run_id)).toEqual(["real-nous"]);
    expect(d.suites.some((s) => s.group === "_fixtures")).toBe(false);
    for (const id of ["deepseek-r1", "r1-1776", "llama-3.3-70b"]) expect(runsFor(id)).toEqual([]);
  });

  it("deepseek-r1 recommends nothing and lists r1-1776 only as an unverified candidate, in every locale", async () => {
    const { alternativesFor, getModel } = await import("../data");
    const { Alternatives } = await import("@/components/Alternatives");
    const { getT, LOCALES } = await import("../i18n");
    const m = getModel("deepseek-r1")!;
    const { head, alts, runOf } = alternativesFor(m);
    expect(head).toBeNull();
    expect(alts.better).toEqual([]);
    expect(alts.unverified.map((c) => c.model.id)).toEqual(["r1-1776"]);
    for (const l of LOCALES) {
      const html = renderToStaticMarkup(<Alternatives m={m} alts={alts} head={head} runOf={runOf} locale={l} t={getT(l)} />);
      expect(html).not.toMatch(/41\.6|78\.9|→/);
    }
  });
});
