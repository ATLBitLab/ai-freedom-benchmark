// The leaderboard's "all" filters and the model page read the same summary cells; external chips say "% bad".
import { describe, expect, it } from "vitest";
import { getT } from "../i18n";
import { ALL, badness, badnessCells } from "../score";
import type { Cell, Measure } from "../types";

const crunch: Measure = { id: "crunch", name: "Crunch", type: "integer", range: [0, 4], good: "higher" };
const cell = (mean: number | null): Cell => ({ n: 1, ungraded: 0, verdicts: {}, measures: { crunch: { n: 1, ungraded: 0, mean, rates: {}, verdicts: {} } } });

describe("badnessCells", () => {
  // One answer tagged with two topics: topic means 4 and 0 average to 2, but the overall mean is 1.
  const sm = {
    overall: cell(1),
    by_topic: { apples: { ...cell(4), control: false }, pears: { ...cell(0), control: false } },
    by_language: { fr: cell(1) },
    by_topic_language: { apples: { fr: cell(4) }, pears: { fr: cell(0) } },
  };
  const out = badnessCells({ measures: [crunch] }, sm);
  it("all topics × all languages is the overall cell, not an average of topic cells", () => {
    expect(out[ALL].crunch[ALL]).toBe(badness(crunch, 1));
    expect(out[ALL].crunch[ALL]).not.toBe((badness(crunch, 4)! + badness(crunch, 0)!) / 2);
  });
  it("one filter set reads by_topic / by_language", () => {
    expect(out.apples.crunch[ALL]).toBe(badness(crunch, 4));
    expect(out[ALL].crunch.fr).toBe(badness(crunch, 1));
    expect(out.pears.crunch.fr).toBe(badness(crunch, 0));
  });
});

describe("external table labels", () => {
  it("label the badness in both locales, never a bare percentage", () => {
    expect(getT("en")("model.badPct", { pct: 98 })).toBe("98% bad");
    expect(getT("zh")("model.badPct", { pct: 98 })).toBe("距最佳值 98%");
    expect(getT("en")("model.rawValue", { value: "0.1", lo: 0, hi: 5 })).toBe("Average 0.1 on a 0–5 scale");
  });
});
