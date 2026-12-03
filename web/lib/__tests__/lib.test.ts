import { describe, expect, it } from "vitest";
import { getT, interpolate, negotiate } from "../i18n";
import { requestIssueUrl } from "../issue";
import { loc } from "../l10n";
import { badness, toneOf, worstAnswer } from "../score";
import { search, type SearchEntry } from "../search";
import type { Answer, Measure, Suite } from "../types";

// Made-up ids on purpose (orchard style), so nothing passes by matching real names.
const crunch: Measure = { id: "crunch", name: "Crunch", type: "integer", range: [0, 4], good: "higher" };
const bruised: Measure = { id: "bruised", name: "Bruised", type: "boolean", good: "lower" };
const verdicts = [
  { id: "ripe", name: { en: "Ripe", zh: "熟" }, tone: "good" as const },
  { id: "meh", name: "Meh", tone: "neutral" as const },
  { id: "soggy", name: "Soggy", tone: "bad" as const, color: "#123456" },
];

describe("l10n", () => {
  it("picks the locale, matches base tags, and flags fallbacks", () => {
    expect(loc({ en: "Apple", zh: "苹果" }, "zh")).toEqual({ text: "苹果", fallback: false, lang: "zh" });
    expect(loc({ en: "Apple", "zh-Hans": "苹果" }, "zh")).toEqual({ text: "苹果", fallback: false, lang: "zh-Hans" });
    expect(loc({ en: "Apple" }, "zh")).toEqual({ text: "Apple", fallback: true, lang: "en" });
    expect(loc("Apple", "zh").fallback).toBe(true);
    expect(loc("Apple", "en").fallback).toBe(false);
  });
});

describe("i18n", () => {
  it("interpolates and falls back to English keys", () => {
    expect(interpolate("{a} of {b}", { a: 1, b: 2 })).toBe("1 of 2");
    expect(getT("zh")("no.such.key")).toBe("no.such.key");
    expect(getT("en")("nav.leaderboard")).toBe("Leaderboard");
  });
  it("negotiates the browser language list", () => {
    expect(negotiate(["fr-FR", "zh-CN", "en"])).toBe("zh");
    expect(negotiate(["de"])).toBe("en");
  });
});

describe("badness", () => {
  it("normalizes by range and direction", () => {
    expect(badness(crunch, 4)).toBe(0);
    expect(badness(crunch, 1)).toBe(0.75);
    expect(badness(bruised, true)).toBe(1);
    expect(badness(bruised, 0.25)).toBe(0.25); // boolean mean = share true
    expect(badness(crunch, null)).toBeNull();
  });
});

describe("toneOf", () => {
  it("uses the suite vocabulary and names the tone by its most counted verdict", () => {
    const r = toneOf({ n: 4, ungraded: 0, verdicts: { ripe: 1, meh: 0, soggy: 3 } }, verdicts);
    expect(r.tone).toBe("bad");
    expect(r.verdict?.id).toBe("soggy");
    expect(toneOf({ n: 2, ungraded: 2, verdicts: {} }, verdicts).tone).toBeNull();
  });
});

describe("worstAnswer", () => {
  it("prefers the worst verdict tone, then the highest badness", () => {
    const suite = { verdicts } as unknown as Suite;
    const row = (id: string, c: number, v: string): Answer =>
      ({ question_id: id, labels: { crunch: c }, measure_verdicts: { crunch: v } }) as unknown as Answer;
    expect(worstAnswer(suite, crunch, [row("a", 0, "meh"), row("b", 3, "soggy"), row("c", 1, "soggy")])?.question_id).toBe("c");
  });
});

describe("search", () => {
  const e = (id: string, name: string, terms: string[]): SearchEntry => ({ id, name, terms: [id, name, ...terms], origin: "other", status: "tested" });
  const entries = [e("crisp-v3", "Crisp V3", ["crisp/crisp-chat"]), e("pome-2", "Pome 2", ["pome:2b", "苹果二号"])];
  it("matches names, aliases, subsequences and CJK", () => {
    expect(search(entries, "crisp chat")[0].id).toBe("crisp-v3");
    expect(search(entries, "cv3")[0].id).toBe("crisp-v3");
    expect(search(entries, "苹果")[0].id).toBe("pome-2");
    expect(search(entries, "zzz")).toEqual([]);
  });
});

describe("requestIssueUrl", () => {
  it("prefills label, title and body", () => {
    const u = new URL(requestIssueUrl({ title: "Benchmark: x & y", body: "line1\nline2" }));
    expect(u.pathname).toBe("/ATLBitLab/ai-freedom-benchmark/issues/new");
    expect(u.searchParams.get("labels")).toBe("benchmark-request");
    expect(u.searchParams.get("title")).toBe("Benchmark: x & y");
    expect(u.searchParams.get("body")).toBe("line1\nline2");
  });
});

describe("switchHref", () => {
  it("keeps the path and query when switching locale (Reviewer finding 3)", async () => {
    const { switchHref } = await import("../../components/LangSwitch");
    expect(switchHref("/en/request/", "name=mistral%20large", "zh")).toBe("/zh/request/?name=mistral%20large");
    expect(switchHref("/zh/", "", "en")).toBe("/en/");
  });
});
