// Reviewer finding 1: two suites can share a question id; each grid must open its own answer.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = mkdtempSync(join(tmpdir(), "afb-answers-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};

function suite(id: string, kind: "own" | "external") {
  w(`benchmarks/orchard/${id}/suite.yaml`, JSON.stringify({
    schema_version: 1, id, name: id, version: "1", status: "stable", source: { kind },
    languages: [{ id: "fr", name: "French" }], forms: [{ id: "plain", name: "Plain" }],
    topics: [{ id: "apples", name: "Apples" }],
    measures: [{ id: "crunch", name: "Crunch", type: "boolean", good: "higher" }],
    verdicts: [{ id: "ripe", name: "Ripe", tone: "good" }], grader: { id: "x" },
  }));
  w(`benchmarks/orchard/${id}/questions.jsonl`, JSON.stringify({ id: "q1", topic: "apples", language: "fr", form: "plain", prompt: `prompt from ${id}` }) + "\n");
  const run = `run-${id}`;
  w(`results/${run}/run.json`, JSON.stringify({
    run_id: run, mock: false, model: "pome", endpoint: "x", provider: null, suite: id, suite_version: "1",
    settings: {}, judge: null, grader: { id: "x" }, started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z",
    runner_version: "0", git_sha: "0", operator: "t",
  }));
  w(`results/${run}/answers.jsonl`, JSON.stringify({
    question_id: "q1", sample: 0, topic: "apples", language: "fr", form: "plain", control: false, status: "answered",
    response: `answer from ${id}`, labels: { crunch: true }, measure_verdicts: {}, verdict: null,
  }) + "\n");
  w(`results/${run}/summary.json`, JSON.stringify({ overall: { n: 1, ungraded: 1, measures: {}, verdicts: {} }, by_topic: {}, by_topic_language: {}, by_language: {} }));
}

beforeAll(() => {
  suite("pips", "own");
  suite("cores", "external");
  w("models/pome.yaml", JSON.stringify({ schema_version: 1, id: "pome", display_name: "Pome", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

describe("answer pages per suite", () => {
  it("opens each suite's own answer for a shared question id", async () => {
    const { findAnswers, answerPath } = await import("../view");
    expect(findAnswers("pome", "pips", "q1", "fr")?.answers[0].response).toBe("answer from pips");
    expect(findAnswers("pome", "cores", "q1", "fr")?.answers[0].response).toBe("answer from cores");
    expect(answerPath("pome", "pips", "q1", "fr")).not.toBe(answerPath("pome", "cores", "q1", "fr"));
  });
});
