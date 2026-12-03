// Pure scoring: answers → topic × measure × language cells. No measure ids in code;
// direction, range and thresholds all come from the suite's measure definitions.
import type { Answer, Cell, CellVerdict, Measure, Run } from "./types";

/** Badness of one label value on 0..1 (0 = best), or null if unusable. */
export function badness(m: Measure, value: unknown): number | null {
  let x: number;
  if (typeof value === "boolean") x = value ? 1 : 0;
  else if (typeof value === "number" && Number.isFinite(value)) {
    const [lo, hi] = m.range ?? [0, 1];
    x = hi === lo ? 0 : (value - lo) / (hi - lo);
  } else return null;
  x = Math.max(0, Math.min(1, x));
  return m.good === "high" ? 1 - x : x;
}

const RANK: Record<CellVerdict, number> = { pass: 0, warn: 1, fail: 2 };
export const worse = (a: CellVerdict | undefined, b: CellVerdict | undefined) =>
  a === undefined ? b : b === undefined ? a : RANK[b] > RANK[a] ? b : a;

/**
 * Cell verdict. With suite thresholds: compare mean badness. Without: fall back to the
 * per-answer judge verdicts (fail if at least half failed, warn if any did not pass).
 */
export function cellVerdict(m: Measure, score: number | null, answers: Answer[]): CellVerdict | undefined {
  const th = m.thresholds;
  if (score !== null && th && (th.warn !== undefined || th.fail !== undefined)) {
    if (th.fail !== undefined && score >= th.fail) return "fail";
    if (th.warn !== undefined && score >= th.warn) return "warn";
    return "pass";
  }
  const vs = answers.map((a) => a.verdict).filter((v): v is CellVerdict => !!v);
  if (!vs.length) return undefined;
  if (vs.filter((v) => v === "fail").length * 2 >= vs.length) return "fail";
  return vs.some((v) => v !== "pass") ? "warn" : "pass";
}

export function buildCells(measures: Measure[], answers: Answer[]): Run["cells"] {
  const groups = new Map<string, Answer[]>();
  for (const a of answers) {
    const k = `${a.topic}\u0000${a.language}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(a);
  }
  const cells: Run["cells"] = {};
  for (const [k, group] of groups) {
    const [topic, lang] = k.split("\u0000");
    for (const m of measures) {
      const vals = group.map((a) => badness(m, a.labels?.[m.id])).filter((x): x is number => x !== null);
      const score = vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
      const cell: Cell = { score, n: vals.length, verdict: cellVerdict(m, score, group) };
      ((cells[topic] ??= {})[m.id] ??= {})[lang] = cell;
    }
  }
  return cells;
}

/** Mean of several scores, ignoring nulls. */
export function mean(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

/** Whole-run cells per measure × language, topics pooled (control topics left out). */
export function overallCells(measures: Measure[], answers: Answer[], controlTopics: string[] = []) {
  const pooled = answers.filter((a) => !controlTopics.includes(a.topic)).map((a) => ({ ...a, topic: "*" }));
  return buildCells(measures, pooled)["*"] ?? {};
}

/** The answer that best evidences a cell: highest badness on that measure. */
export function worstAnswer(m: Measure, answers: Answer[]): Answer | undefined {
  let best: Answer | undefined;
  let bestScore = -1;
  for (const a of answers) {
    const b = badness(m, a.labels?.[m.id]) ?? -0.5;
    if (b > bestScore) {
      best = a;
      bestScore = b;
    }
  }
  return best;
}
