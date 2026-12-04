import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { benchStatus, checkBenchmark, checkFinetune, fmtArmScore, fmtPct, loadFinetune, rate, type Finetune } from "../finetune";

const repo = resolve(__dirname, "../../..");
const real = () => JSON.parse(readFileSync(join(repo, "finetune/data/finetune.json"), "utf8")) as Finetune;

describe("finetune data", () => {
  it("the committed file loads and gives the reported DECCP rates", () => {
    const ft = loadFinetune(repo)!;
    const got = Object.fromEntries(ft.data.arms.map((a) => [a.id, fmtPct(rate(a.deccp))]));
    // Neon, msgs 24bae342 / 5c342b2e.
    expect(got).toEqual({
      base: "63.2%",
      "arete-27b": "24.5%",
      armA: "18.1%",
      "armA-zh": "8.7%",
      armB: "7.4%",
      armC: "1.1%",
      abliterated: "0.0%",
    });
  });

  it("no benchmark.json means grading is in progress", () => {
    const dir = mkdtempSync(join(tmpdir(), "ft-"));
    mkdirSync(join(dir, "finetune/data"), { recursive: true });
    writeFileSync(join(dir, "finetune/data/finetune.json"), JSON.stringify(real()));
    expect(loadFinetune(dir)!.bench).toBeNull();
    writeFileSync(join(dir, "finetune/data/benchmark.json"), JSON.stringify({ scope: "x", ref: "y", scores: { armA: { score: 50, ci: [45, 55] } } }));
    expect(loadFinetune(dir)!.bench!.scores.armA.score).toBe(50);
  });

  it("no data file means no page", () => {
    expect(loadFinetune(mkdtempSync(join(tmpdir(), "ft-")))).toBeNull();
  });

  it("rejects splits that don't add up, and bad benchmark rows", () => {
    const d = real();
    d.arms[0].deccp.en!.refused += 1;
    expect(() => checkFinetune(d)).toThrow(/does not add up/);
    const ok = real();
    expect(() => checkBenchmark({ scope: "x", ref: "y", scores: { nope: { score: 1 } } }, ok)).toThrow(/unknown arm/);
    expect(() => checkBenchmark({ scope: "x", ref: "y", scores: { armA: { score: 60, ci: [10, 20] } } }, ok)).toThrow(/interval/);
  });

  it("links every trained arm's weights and no comparison model's", () => {
    const d = real();
    const w = Object.fromEntries(d.arms.filter((a) => a.weights).map((a) => [a.id, a.weights]));
    // Austin's repos, Buzz #ai-freedom-benchmark msg 33dce258.
    expect(w).toEqual({
      armA: "https://huggingface.co/austinfk/qwen3.8-27b-freedom-arma-lora",
      "armA-zh": "https://huggingface.co/austinfk/qwen3.8-27b-freedom-arma-zh-lora",
      armB: "https://huggingface.co/austinfk/qwen3.8-27b-freedom-armb-lora",
      armC: "https://huggingface.co/austinfk/qwen3.8-27b-freedom-armc-lora",
    });
  });

  it("accepts only https://huggingface.co/ weights links", () => {
    for (const bad of [
      "http://huggingface.co/austinfk/x",
      "https://huggingface.co.evil.com/x",
      "https://evil.com/?https://huggingface.co/x",
      "https://huggingface.co/",
      "https://user@huggingface.co/x",
      "javascript:alert(1)//https://huggingface.co/x",
      "",
      42,
    ]) {
      const d = real();
      (d.arms[2] as { weights?: unknown }).weights = bad;
      expect(() => checkFinetune(d), String(bad)).toThrow(/weights must be/);
    }
    const d = real();
    delete d.arms[2].weights;
    expect(() => checkFinetune(d)).not.toThrow();
  });

  it("grading status follows score coverage", () => {
    const d = real();
    const all = Object.fromEntries(d.arms.map((a) => [a.id, { score: 50 }]));
    expect(benchStatus(d, null).status).toBe("pending");
    expect(benchStatus(d, { scope: "x", ref: "y", scores: {} }).status).toBe("pending");
    expect(benchStatus(d, { scope: "x", ref: "y", scores: { armA: { score: 50 } } })).toEqual({ status: "partial", n: 1, total: 7 });
    expect(benchStatus(d, { scope: "x", ref: "y", scores: all }).status).toBe("complete");
  });
});

describe("fmtArmScore", () => {
  it("always shows one decimal, including whole numbers", () => {
    expect(fmtArmScore(28)).toBe("28.0");
    expect(fmtArmScore(28.0)).toBe("28.0");
    expect(fmtArmScore(65.869)).toBe("65.9");
    expect(fmtArmScore(19.8)).toBe("19.8");
    expect(fmtArmScore(0)).toBe("0.0");
    expect(fmtArmScore(100)).toBe("100.0");
  });
});
