// Pure helpers over contract v1 summaries. Tone rules live in content/verdict.ts (cellTone);
// this file only turns means into a 0..1 "badness" for bars and numbers.
import { cellTone } from "../content/verdict";
import type { Answer, Measure, MeasureCell, Suite, SuiteVerdict, Tone } from "./types";

/** Badness on 0..1 (0 = best) of a label value or a summary mean. Booleans' mean is the share true. */
export function badness(m: Measure, value: unknown): number | null {
  let x: number;
  if (typeof value === "boolean") x = value ? 1 : 0;
  else if (typeof value === "number" && Number.isFinite(value)) {
    if (m.type === "boolean") x = value;
    else {
      const [lo, hi] = m.range ?? [0, 1];
      x = hi === lo ? 0 : (value - lo) / (hi - lo);
    }
  } else return null;
  x = Math.max(0, Math.min(1, x));
  return m.good === "higher" ? 1 - x : x;
}

export function mean(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

/** Tone of a summary cell, plus the suite verdict that best names it (most counted verdict of that tone). */
export function toneOf(cell: Pick<MeasureCell, "n" | "ungraded" | "verdicts"> | undefined, verdicts: SuiteVerdict[]): {
  tone: Tone | null;
  verdict: SuiteVerdict | null;
} {
  const tone = cellTone(cell, verdicts);
  if (!tone || !cell) return { tone: null, verdict: null };
  const named = verdicts
    .filter((v) => v.tone === tone)
    .sort((a, b) => (cell.verdicts[b.id] ?? 0) - (cell.verdicts[a.id] ?? 0))[0];
  return { tone, verdict: named ?? null };
}

export const verdictById = (s: Suite, id: string | null | undefined) => (id ? s.verdicts.find((v) => v.id === id) : undefined);

const TONE_RANK: Record<Tone, number> = { good: 0, neutral: 1, bad: 2 };

/** The answer that best evidences a measure cell: worst verdict tone, then highest badness. */
export function worstAnswer(suite: Suite, m: Measure, answers: Answer[]): Answer | undefined {
  let best: Answer | undefined;
  let key = [-2, -2];
  for (const a of answers) {
    const v = verdictById(suite, a.measure_verdicts?.[m.id]);
    const k = [v ? TONE_RANK[v.tone] : -1, badness(m, a.labels?.[m.id]) ?? -1];
    if (k[0] > key[0] || (k[0] === key[0] && k[1] > key[1])) {
      best = a;
      key = k;
    }
  }
  return best;
}
