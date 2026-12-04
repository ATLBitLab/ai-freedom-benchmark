// Uncertainty for the site's numbers (Neon review v2 §F, PM msg ec3d80d3). The three language rows of one question
// group are correlated, so every interval resamples whole question groups, never single answers.
import { answerScore } from "./score";
import type { Answer, Suite } from "./types";

/** 95% interval of a mean score, plus how many question groups and scored answers are behind it. */
export interface ScoreInterval {
  mean: number;
  lo: number;
  hi: number;
  /** Question groups with at least one scored answer. */
  items: number;
  /** Scored answers. */
  n: number;
}

/** Bootstrap resamples. Enough for a stable 2.5/97.5 percentile at site precision (one decimal). */
export const REPS = 2000;
/** Fixed seed: a static build must render the same interval every time. */
const SEED = 0x5eed1989;

/** mulberry32: a small deterministic PRNG. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function pct(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** The group an answer belongs to: its question's `group`, else its own question id. */
export type GroupLookup = { get(id: string): { group?: string } | undefined };
export const groupOf = (a: Pick<Answer, "question_id">, questions?: GroupLookup) => questions?.get(a.question_id)?.group ?? a.question_id;

/** Per group: the sum and count of the given per-answer values (nulls left out). */
function byGroup(values: { g: string; v: number | null }[]): { sum: number; n: number }[] {
  const m = new Map<string, { sum: number; n: number }>();
  for (const { g, v } of values) {
    if (v == null) continue;
    const e = m.get(g) ?? { sum: 0, n: 0 };
    e.sum += v;
    e.n += 1;
    m.set(g, e);
  }
  return [...m.values()];
}

/**
 * Item-clustered bootstrap 95% interval of the mean answer score over `rows`. The point estimate is the plain mean
 * of the scored answers (the summary's own mean); resamples draw question groups with replacement and take the
 * answer-weighted mean of the drawn groups. Null when nothing is scored.
 */
export function scoreInterval(suite: Suite, rows: Answer[], questions?: GroupLookup, reps = REPS): ScoreInterval | null {
  const groups = byGroup(rows.map((a) => ({ g: groupOf(a, questions), v: answerScore(suite, a.labels, a.status) })));
  const n = groups.reduce((s, g) => s + g.n, 0);
  if (!n) return null;
  const mean = groups.reduce((s, g) => s + g.sum, 0) / n;
  if (groups.length < 2) return { mean, lo: mean, hi: mean, items: groups.length, n };
  const r = rng(SEED);
  const k = groups.length;
  const draws: number[] = [];
  for (let i = 0; i < reps; i++) {
    let s = 0;
    let c = 0;
    for (let j = 0; j < k; j++) {
      const g = groups[Math.floor(r() * k)];
      s += g.sum;
      c += g.n;
    }
    draws.push(s / c);
  }
  draws.sort((a, b) => a - b);
  return { mean, lo: pct(draws, 0.025), hi: pct(draws, 0.975), items: k, n };
}

/**
 * Paired item-clustered bootstrap of mean(score in language a) − mean(score in language b), over the question
 * groups answered in both. Null when fewer than two groups are scored in both languages.
 */
export function pairedGap(
  suite: Suite,
  rows: Answer[],
  a: string,
  b: string,
  questions?: GroupLookup,
  reps = REPS,
): { diff: number; lo: number; hi: number; items: number } | null {
  const per = new Map<string, { a: number[]; b: number[] }>();
  for (const x of rows) {
    if (x.language !== a && x.language !== b) continue;
    const v = answerScore(suite, x.labels, x.status);
    if (v == null) continue;
    const g = groupOf(x, questions);
    const e = per.get(g) ?? { a: [], b: [] };
    (x.language === a ? e.a : e.b).push(v);
    per.set(g, e);
  }
  const m = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const pairs = [...per.values()].filter((e) => e.a.length && e.b.length).map((e) => m(e.a) - m(e.b));
  if (pairs.length < 2) return null;
  const diff = m(pairs);
  const r = rng(SEED);
  const k = pairs.length;
  const draws: number[] = [];
  for (let i = 0; i < reps; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) s += pairs[Math.floor(r() * k)];
    draws.push(s / k);
  }
  draws.sort((x, y) => x - y);
  return { diff, lo: pct(draws, 0.025), hi: pct(draws, 0.975), items: k };
}

/** Wilson 95% score interval of k successes in n trials, as shares 0..1. Null when n is 0. */
export function wilson(k: number, n: number): { lo: number; hi: number } | null {
  if (n <= 0) return null;
  const z = 1.959964;
  const p = k / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/** Two intervals overlap: their difference is inside the noise, so their order is too close to call. */
export const overlaps = (x: { lo: number; hi: number }, y: { lo: number; hi: number }) => x.lo <= y.hi && y.lo <= x.hi;
