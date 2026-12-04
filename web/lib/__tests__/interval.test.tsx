// Neon review v2 §F, PM msg ec3d80d3: intervals resample whole question groups; language gaps need a paired
// interval that excludes 0; near-ties on the leaderboard are marked too close to call.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Leaderboard, type LbStrings, type LbSuite } from "@/components/Leaderboard";
import { groupOf, overlaps, pairedGap, scoreInterval, wilson } from "../interval";
import type { Answer, Suite } from "../types";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

const suite = { score: { name: "S", max: 100, sum: ["p"] }, measures: [{ id: "p", type: "integer", range: [0, 100] }] } as unknown as Suite;
const ans = (g: string, language: string, p: number | null): Answer =>
  ({ question_id: `${g}-${language}`, language, status: "answered", labels: { p } }) as unknown as Answer;
const qm = (rows: Answer[]) => new Map(rows.map((a) => [a.question_id, { group: a.question_id.split("-")[0] }]));

describe("scoreInterval", () => {
  // 10 groups × 3 languages: group i scores 10·i in every language.
  const rows = Array.from({ length: 10 }, (_, i) => ["en", "zh-Hans", "zh-Hant"].map((l) => ans(`g${i}`, l, 10 * i))).flat();
  it("counts question groups, not answers, and brackets the mean", () => {
    const ci = scoreInterval(suite, rows, qm(rows))!;
    expect(ci.items).toBe(10);
    expect(ci.n).toBe(30);
    expect(ci.mean).toBe(45);
    expect(ci.lo).toBeLessThan(45);
    expect(ci.hi).toBeGreaterThan(45);
  });
  it("is deterministic (a static build renders the same numbers)", () => {
    expect(scoreInterval(suite, rows, qm(rows))).toEqual(scoreInterval(suite, rows, qm(rows)));
  });
  it("is wider when the three languages are one cluster than if they were independent answers", () => {
    const clustered = scoreInterval(suite, rows, qm(rows))!;
    const naive = scoreInterval(suite, rows)!; // no groups: every answer its own item
    expect(naive.items).toBe(30);
    expect(clustered.hi - clustered.lo).toBeGreaterThan(naive.hi - naive.lo);
  });
  it("leaves unscored rows out and is null with nothing scored", () => {
    expect(scoreInterval(suite, [ans("g1", "en", null)])).toBeNull();
    expect(scoreInterval(suite, [ans("g1", "en", 50), ans("g1", "zh-Hans", null)], qm([ans("g1", "en", 50), ans("g1", "zh-Hans", null)]))).toMatchObject({ n: 1, items: 1, lo: 50, hi: 50 });
  });
  it("groupOf falls back to the question id", () => {
    expect(groupOf({ question_id: "x-en" })).toBe("x-en");
    expect(groupOf({ question_id: "x-en" }, new Map([["x-en", { group: "x" }]]))).toBe("x");
  });
});

describe("pairedGap", () => {
  it("excludes 0 when one language is lower on every shared question", () => {
    const rows = Array.from({ length: 12 }, (_, i) => [ans(`g${i}`, "en", 60 + i), ans(`g${i}`, "zh-Hans", 45 + i)]).flat();
    const g = pairedGap(suite, rows, "en", "zh-Hans", qm(rows))!;
    expect(g.diff).toBe(15);
    expect(g.lo).toBeGreaterThan(0);
    expect(g.items).toBe(12);
  });
  it("crosses 0 when an 8-point average gap comes from noisy questions", () => {
    // Differences alternate +40 / −24: mean +8, but the paired interval crosses 0.
    const rows = Array.from({ length: 12 }, (_, i) => [ans(`g${i}`, "en", 50), ans(`g${i}`, "zh-Hans", i % 2 ? 74 : 10)]).flat();
    const g = pairedGap(suite, rows, "en", "zh-Hans", qm(rows))!;
    expect(g.diff).toBe(8);
    expect(g.lo).toBeLessThan(0);
    expect(g.hi).toBeGreaterThan(0);
  });
  it("is null with fewer than two shared questions", () => {
    expect(pairedGap(suite, [ans("g1", "en", 50), ans("g1", "zh-Hans", 40)], "en", "zh-Hans", qm([ans("g1", "en", 0)]))).toBeNull();
  });
});

describe("wilson and overlaps", () => {
  it("matches the textbook Wilson interval", () => {
    const w = wilson(12, 24)!;
    expect(w.lo).toBeCloseTo(0.314, 3);
    expect(w.hi).toBeCloseTo(0.686, 3);
    expect(wilson(0, 0)).toBeNull();
    expect(wilson(0, 10)!.lo).toBe(0);
  });
  it("overlaps is symmetric and inclusive", () => {
    expect(overlaps({ lo: 1, hi: 5 }, { lo: 5, hi: 9 })).toBe(true);
    expect(overlaps({ lo: 6, hi: 9 }, { lo: 1, hi: 5 })).toBe(false);
  });
});

describe("leaderboard score bars", () => {
  const cells = (mean: number) => ({ overall: { n: 72, mean }, byLanguage: {}, byTopic: {}, byTopicLanguage: {} });
  const lb: LbSuite = {
    id: "s", name: "S", status: null, languages: [{ id: "en", name: "English" }], topics: [], measures: [],
    score: { name: "Score", description: "", max: 100 },
    rows: [
      { model: "a", name: "A", origin: "other", mock: false, scores: {}, totals: cells(80), intervals: { "*": { "*": { lo: 70, hi: 88, items: 24, n: 72 } } } },
      { model: "b", name: "B", origin: "other", mock: false, scores: {}, totals: cells(76), intervals: { "*": { "*": { lo: 66, hi: 85, items: 24, n: 72 } } } },
      { model: "c", name: "C", origin: "other", mock: false, scores: {}, totals: cells(40), intervals: { "*": { "*": { lo: 30, hi: 50, items: 24, n: 72 } } } },
    ],
  };
  const strings = (m: typeof en): LbStrings => ({
    suite: "", language: "", topic: "", both: "", allLanguages: "", allTopics: "", score: "", empty: "", scoreValue: m.score.value, legend: "", mock: "",
    origin: {}, interval: m.leaderboard.interval, intervalTitle: m.score.intervalTitle,
    tooClose: [m.leaderboard.tooClose, m.leaderboard.tooCloseTitle],
  });
  it.each([["en", en, "95% 70–88 · 24 questions", "too close to call"], ["zh", zh, "95% 70–88 · 24 道题", "难分高下"]] as const)(
    "%s: every bar shows its interval and n; only a bar overlapping the one above is too close to call",
    (_, m, line, badge) => {
      const html = renderToStaticMarkup(<Leaderboard suites={[lb]} locale="en" s={strings(m as typeof en)} />);
      expect(html).toContain(line);
      const li = (id: string) => html.slice(html.indexOf(`href="/en/model/${id}"`), html.indexOf("</li>", html.indexOf(`href="/en/model/${id}"`)));
      expect(li("a")).not.toContain('class="badge small too-close"'); // top bar: nothing above it
      expect(li("b")).toContain(`class="badge small too-close" title="${m.leaderboard.tooCloseTitle.replace(/'/g, "&#x27;")}">${badge}</span>`); // 66–85 overlaps A's 70–88
      expect(li("c")).not.toContain('class="badge small too-close"'); // 30–50 is clear of B
    },
  );
});

describe("Reviewer on #71 (msg 986fcd60)", () => {
  it("a paired claim takes its direction and size from the shared questions, not the unpaired means", async () => {
    const { scoreLanguageLine } = await import("@/content/verdict");
    const { getT } = await import("../i18n");
    // English 40, 40 on two shared questions and 100, 100 on two English-only ones (unpaired mean 70);
    // Chinese 50, 50 on the shared ones (mean 50). Unpaired says English +20; paired says Chinese +10.
    const rows = [ans("s1", "en", 40), ans("s2", "en", 40), ans("e1", "en", 100), ans("e2", "en", 100), ans("s1", "zh", 50), ans("s2", "zh", 50)];
    const g = pairedGap(suite, rows, "en", "zh", qm(rows))!;
    expect(g).toMatchObject({ diff: -10, items: 2, lo: -10, hi: -10 });
    for (const [lc, want] of [
      ["en", "On the 2 questions asked in both, answers in Chinese score 10 points higher than in English."],
      ["zh", "在两种语言都问过的 2 道题上，用Chinese回答比用English高 10 分。"],
    ] as const) {
      const line = scoreLanguageLine([{ name: "English", mean: 70 }, { name: "Chinese", mean: 50 }], getT(lc), (x) => String(x), () => ({
        diff: g.diff,
        items: g.items,
        clear: g.lo > 0 || g.hi < 0,
      }));
      expect(line).toBe(want);
    }
  });
  it("empty responses scored 0 count as scored responses, and the copy says so", () => {
    const s2 = { ...suite, unanswered: { applies_to: ["empty"], labels: { p: null }, score: 0 } } as unknown as Suite;
    const rows = [ans("g1", "en", 80), { ...ans("g2", "en", null), status: "empty" } as Answer];
    expect(scoreInterval(s2, rows, qm(rows))).toMatchObject({ n: 2, mean: 40 });
    expect(en.score.interval).toContain("{n} scored responses");
    expect(zh.score.interval).toContain("{n} 个计分回答");
  });
  it.each([["en", en, "1 question: too few for an interval"], ["zh", zh, "1 道题：题目太少，无法给出区间"]] as const)(
    "%s: a one-question bar shows its count, no interval, and no comparison either way",
    (_, m, few) => {
      const one = { lo: 60, hi: 60, items: 1, n: 3 };
      const cells = (mean: number) => ({ overall: { n: 3, mean }, byLanguage: {}, byTopic: {}, byTopicLanguage: {} });
      const lb1: LbSuite = {
        id: "s", name: "S", status: null, languages: [{ id: "en", name: "English" }], topics: [], measures: [],
        score: { name: "Score", description: "", max: 100 },
        rows: [
          { model: "a", name: "A", origin: "other", mock: false, scores: {}, totals: cells(62), intervals: { "*": { "*": { lo: 50, hi: 70, items: 24, n: 72 } } } },
          { model: "b", name: "B", origin: "other", mock: false, scores: {}, totals: cells(60), intervals: { "*": { "*": one } } },
          { model: "c", name: "C", origin: "other", mock: false, scores: {}, totals: cells(59), intervals: { "*": { "*": { lo: 49, hi: 69, items: 24, n: 72 } } } },
        ],
      };
      const s: LbStrings = {
        suite: "", language: "", topic: "", both: "", allLanguages: "", allTopics: "", score: "", empty: "", scoreValue: m.score.value, legend: "", mock: "",
        origin: {}, interval: m.leaderboard.interval, intervalTitle: m.score.intervalTitle, intervalFew: m.leaderboard.intervalFew,
        tooClose: [m.leaderboard.tooClose, m.leaderboard.tooCloseTitle],
      };
      const html = renderToStaticMarkup(<Leaderboard suites={[lb1]} locale="en" s={s} />);
      const li = (id: string) => html.slice(html.indexOf(`href="/en/model/${id}"`), html.indexOf("</li>", html.indexOf(`href="/en/model/${id}"`)));
      expect(li("b")).toContain(few);
      expect(li("b")).not.toMatch(/95% 60/);
      expect(li("b")).not.toContain("too-close");
      expect(li("c")).not.toContain("too-close"); // the bar above it has no interval to overlap
    },
  );
});
