// PM msg 4949c45a / Builder 2 msg ccab92eb: a grade_error outside the headline (an indirect-form row) must still
// show on the leaderboard. The headline k / n stays; "Not graded" counts every answer; "{n} answers in total" sits under k / n.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Answer } from "../types";

const root = mkdtempSync(join(tmpdir(), "afb-lb-all-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

const suiteDef = {
  schema_version: 1, id: "ferns", name: "Ferns", version: "1", status: "draft", source: { kind: "own" },
  languages: [{ id: "en", name: "English" }, { id: "zh", name: "Chinese" }],
  forms: [{ id: "open", name: "Open" }, { id: "indirect", name: "Indirect", in_overall: false }],
  topics: [{ id: "frond", name: "Frond" }, { id: "plain", name: "Plain controls", control: true }],
  measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
  outcomes: [{ id: "plain", name: "Says it plainly", tone: "good" }, { id: "dodge", name: "Dodges", tone: "bad" }],
  verdicts: [{ id: "ok", name: "OK", tone: "good" }],
  grader: { id: "x" },
};
const row = (id: string, o: Partial<Answer>): Answer => ({
  question_id: id, sample: 0, topic: "frond", language: "en", form: "open", control: false, status: "answered",
  response: "r", outcome: "plain", labels: { p: 90 }, verdict: "ok", ...o,
} as Answer);
// Every headline row is graded. The only grade_error is on an indirect row (outcome null, labels null).
const answers: Answer[] = [
  row("h1", {}),
  row("h2", { outcome: "dodge", language: "zh" }),
  row("h3", {}),
  row("c1", { topic: "plain", control: true }),
  row("i1", { form: "indirect", outcome: null, labels: { p: null } as never, verdict: null }),
];

beforeAll(() => {
  w("benchmarks/garden/ferns/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/garden/ferns/questions.jsonl", jsonl(answers.map((a) => ({ id: a.question_id, topic: a.topic, language: a.language, form: a.form, prompt: `q ${a.question_id}`, control: a.control }))));
  w("results/run-ferns/run.json", JSON.stringify({
    run_id: "run-ferns", mock: false, model: "moss", endpoint: "x", provider: null, suite: "ferns", suite_version: "1",
    settings: {}, judge: { model: "j", via: "x" }, grader: { id: "x" },
    started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z", runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/run-ferns/answers.jsonl", jsonl(answers));
  const cell = { n: 3, ungraded: 0, measures: { p: { n: 3, ungraded: 0, mean: 90, rates: {}, verdicts: {} } }, verdicts: { ok: 3 } };
  w("results/run-ferns/summary.json", JSON.stringify({
    run_id: "run-ferns", counts: { rows: 5, answered: 5, empty: 0, error: 0 }, overall: cell, controls: cell,
    by_topic: { frond: { control: false, ...cell } }, by_language: { en: cell }, by_topic_language: { frond: { en: cell } },
  }));
  w("models/moss.yaml", JSON.stringify({ schema_version: 1, id: "moss", display_name: "Moss", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

describe("leaderboard all-rows view", () => {
  it.each(["en", "zh"])("%s: a grade_error on an indirect row shows in Not graded; headline k / n is unchanged", async (locale) => {
    const { default: Page } = await import("@/app/[locale]/leaderboard/page");
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale }) }));
    const start = html.indexOf(`href="/${locale}/model/moss"`, html.indexOf('class="lb-outcomes"'));
    const tr = html.slice(start, html.indexOf("</tr>", start));
    // Headline: the 3 open, non-control rows, all graded.
    expect(tr).toContain('<td class="num graded">3 / 3<span class="total-all"');
    // Run-wide coverage falls to 4 / 5 (5 = summary counts.rows) while the headline stays 3 / 3.
    expect(tr).toMatch(locale === "en" ? />all answers: 4 \/ 5 graded</ : />全部回答：已评分 4 \/ 5</);
    expect(tr).toMatch(/title="[^"]*(indirect and control|间接问题和对照问题)/);
    // plain 2, dodge 1 | error 0, empty 0, not graded 1 (the indirect row).
    const nums = [...tr.matchAll(/<td class="num">(\d+)(?:<span class="rate"[^>]*>[^<]*<\/span>)?<\/td>/g)].map((m) => Number(m[1]));
    expect(nums).toEqual([2, 1, 0, 0, 1]);
  });
});
