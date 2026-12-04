// Pure helpers over contract v1 summaries. Tone rules live in content/verdict.ts (cellTone);
// this file only turns means into a 0..1 "badness" for bars and numbers.
import { cellTone } from "../content/verdict";
import type { Answer, Cell, Measure, MeasureCell, RunMeta, Subscore, Suite, Summary, SuiteVerdict, Tone } from "./types";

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

/** Contract #8 answer score: the sum of labels over suite.score.sum; null without a score or with any null part.
 * A row whose status suite.unanswered covers takes unanswered.score when set (an empty freedom answer scores 0
 * although its framing is not observed). */
export function answerScore(
  suite: Pick<Suite, "score" | "unanswered">,
  labels: Record<string, unknown> | undefined,
  status?: string,
): number | null {
  if (!suite.score) return null;
  const ua = suite.unanswered;
  if (status && ua && ua.score != null && (ua.applies_to as string[]).includes(status)) return ua.score;
  let total = 0;
  for (const id of suite.score.sum) {
    const v = labels?.[id];
    if (typeof v === "number" && Number.isFinite(v)) total += v;
    else if (typeof v === "boolean") total += v ? 1 : 0;
    else return null;
  }
  return total;
}

/**
 * Per-answer subscores: 100 × Σlabels / Σ(range max) over `sum`, 100 minus that when `invert`, rounded to 6 places
 * like afb_contract.rules. Null when any listed label is null. Empty object for suites without subscores.
 */
/** Question id → the reference a requires_reference subscore checks (lib/data questionMap gives one). */
export type ReferenceLookup = Map<string, { reference?: Record<string, unknown> }>;

/** Marks a subscore that does not apply to a question (its requires_reference is missing or empty there). */
export const EXCLUDED = "excluded" as const;

/** Whether a subscore applies to a question: true unless it sets requires_reference and the question lacks it. */
export function subscoreApplies(sc: Pick<Subscore, "requires_reference">, question: { reference?: Record<string, unknown> } | undefined): boolean {
  if (!sc.requires_reference) return true;
  const v = question?.reference?.[sc.requires_reference];
  return Array.isArray(v) ? v.length > 0 : !!v;
}

/**
 * Per-answer subscores, mirroring afb_contract. A subscore with requires_reference is EXCLUDED for a question
 * without that reference (pass the question; without it such subscores are EXCLUDED too, never guessed).
 */
export function answerSubscores(
  suite: Pick<Suite, "subscores" | "measures">,
  labels: Record<string, unknown> | undefined,
  question?: { reference?: Record<string, unknown> },
): Record<string, number | null | typeof EXCLUDED> {
  const out: Record<string, number | null | typeof EXCLUDED> = {};
  for (const sc of suite.subscores ?? []) {
    if (!subscoreApplies(sc, question)) {
      out[sc.id] = EXCLUDED;
      continue;
    }
    let total = 0;
    let max = 0;
    let ok = true;
    for (const id of sc.sum) {
      const v = num(labels?.[id]);
      const ms = suite.measures.find((m) => m.id === id);
      if (v === null || !ms) {
        ok = false;
        break;
      }
      total += v;
      max += ms.type === "boolean" ? 1 : (ms.range?.[1] ?? 1);
    }
    if (!ok || max <= 0) {
      out[sc.id] = null;
      continue;
    }
    const pct = (100 * total) / max;
    out[sc.id] = Math.round((sc.invert ? 100 - pct : pct) * 1e6) / 1e6;
  }
  return out;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : typeof v === "boolean" ? (v ? 1 : 0) : null;
}

/** Question id → question, for the fields the tier and caveat lookups read (lib/data questionMap gives one). */
export type QuestionLookup = Map<string, { tier?: string; review_status?: string }>;

/**
 * A row's tier, as afb_contract.summary.tier_of resolves it (#40): the runner's echo, else its question's tier.
 * Rows written before tiers carry no echo, so an older extended answer is never guessed into the first tier.
 * Throws when a tiered suite can't resolve the tier: a silent guess would move rows into or out of the headline.
 */
export function tierOf(suite: Pick<Suite, "id" | "tiers">, row: { question_id: string; tier?: string }, questions: QuestionLookup): string | undefined {
  if (!suite.tiers?.length) return undefined;
  if (row.tier) return row.tier;
  const q = questions.get(row.question_id);
  if (!q) throw new Error(`Suite ${suite.id}: answer ${row.question_id} has no tier and its id is not in the suite's questions, so its tier can't be resolved`);
  if (!q.tier) throw new Error(`Suite ${suite.id}: answer ${row.question_id} has no tier and question ${row.question_id} has none either`);
  return q.tier;
}

/**
 * Rows that count toward the headline cells (overall, by_topic, by_language, …): those whose form and tier both do
 * not set `in_overall: false`. Mirrors afb_contract.summary; filter with this before any cellFromAnswers headline slice.
 */
export function headlineAnswers(suite: Suite, rows: Answer[], questions: QuestionLookup): Answer[] {
  const out = new Set(suite.forms.filter((f) => f.in_overall === false).map((f) => f.id));
  const offTiers = new Set((suite.tiers ?? []).filter((x) => x.in_overall === false).map((x) => x.id));
  if (!out.size && !offTiers.size) return rows;
  return rows.filter((a) => !out.has(a.form) && !offTiers.has(tierOf(suite, a, questions) ?? ""));
}

/**
 * Tiers whose rows enter summary.by_form (the form comparisons): those graded by the same judge model as the
 * headline tiers, per run judge_by_tier (a tier missing there was graded by run judge). Null = untiered suite.
 * Mirrors afb_contract.summary.form_comparison_tiers; both run tools/tests/data/form_comparison_cases.json.
 */
export function formComparisonTiers(
  suite: Pick<Suite, "tiers">,
  run: { judge?: { model: string } | null; judge_by_tier?: Record<string, { model: string }> },
): Set<string> | null {
  const tiers = suite.tiers ?? [];
  if (!tiers.length) return null;
  const judge = (t: string) => run.judge_by_tier?.[t]?.model ?? run.judge?.model;
  const headline = new Set(tiers.filter((x) => x.in_overall !== false).map((x) => judge(x.id)));
  return new Set(tiers.filter((x) => headline.has(judge(x.id))).map((x) => x.id));
}

/**
 * Tiers graded by a stand-in judge: a different judge model from the headline tiers, per run judge_by_tier (the
 * complement of formComparisonTiers). PM msg d39f78dd: whether a tier's grades are stand-in grades is decided by the
 * judge that graded them, not by the suite's `provisional` flag, so a tier regraded by the headline judge is not one.
 * Empty for an untiered suite.
 */
export function standInTiers(
  suite: Pick<Suite, "tiers">,
  run: { judge?: { model: string } | null; judge_by_tier?: Record<string, { model: string }> },
): Set<string> {
  // The same rule as the form comparison, with provisional tiers never counted as headline tiers: their grades never
  // reach a headline number (outcomeHeadlineRows), even in a suite that leaves them in_overall.
  const tiers = (suite.tiers ?? []).map((x) => (x.provisional ? { ...x, in_overall: false } : x));
  const kept = formComparisonTiers({ tiers }, run);
  if (!kept) return new Set();
  // A run that records no judge for a provisional tier cannot show it was the headline judge: keep the suite's flag.
  const unknown = (id: string) => !(run.judge_by_tier?.[id]?.model ?? run.judge?.model);
  return new Set(tiers.filter((x) => !kept.has(x.id) || (x.provisional && unknown(x.id))).map((x) => x.id));
}

/** Rows behind summary.by_form: only tiers graded by the headline judge. Mirrors afb_contract.summary. */
export function formAnswers(suite: Suite, run: Pick<RunMeta, "judge" | "judge_by_tier">, rows: Answer[], questions: QuestionLookup): Answer[] {
  const kept = formComparisonTiers(suite, run);
  if (!kept) return rows;
  return rows.filter((a) => kept.has(tierOf(suite, a, questions) ?? ""));
}

/** Forms kept out of the headline (in_overall false), in suite order. */
export const offForms = (suite: Suite) => suite.forms.filter((f) => f.in_overall === false);

/**
 * A summary cell computed from answer rows, mirroring afb_contract.summary.cell (rates are left out: the site
 * does not show them). Used for slices the summary does not carry, such as featured questions only.
 */
export function cellFromAnswers(suite: Suite, rows: Answer[], questions?: ReferenceLookup): Cell {
  if (suite.subscores?.some((sc) => sc.requires_reference) && !questions)
    throw new Error(`Suite ${suite.id} has subscores with requires_reference; cellFromAnswers needs its questions`);
  const measures: Cell["measures"] = {};
  for (const m of suite.measures) {
    const present = rows.map((r) => num(r.labels?.[m.id])).filter((v): v is number => v !== null);
    const verdicts: Record<string, number> = {};
    if (m.verdict_rules?.length) {
      for (const v of suite.verdicts) verdicts[v.id] = 0;
      for (const r of rows) {
        const v = r.measure_verdicts?.[m.id];
        if (v != null && v in verdicts) verdicts[v] += 1;
      }
    }
    measures[m.id] = { n: present.length, ungraded: rows.length - present.length, mean: mean(present), rates: {}, verdicts };
  }
  const verdicts: Record<string, number> = {};
  let graded = 0;
  if (suite.verdict_rules?.length) {
    for (const v of suite.verdicts) verdicts[v.id] = 0;
    for (const r of rows)
      if (r.verdict != null && r.verdict in verdicts) {
        verdicts[r.verdict] += 1;
        graded += 1;
      }
  }
  const out: Cell = { n: rows.length, ungraded: rows.length - graded, measures, verdicts };
  if (suite.score) {
    const s = rows.map((r) => answerScore(suite, r.labels, r.status)).filter((v): v is number => v !== null);
    out.score = { n: s.length, ungraded: rows.length - s.length, mean: mean(s) };
  }
  if (suite.subscores?.length) {
    const per = rows.map((r) => answerSubscores(suite, r.labels, questions?.get(r.question_id)));
    out.subscores = {};
    for (const sc of suite.subscores) {
      const kept = per.map((p) => p[sc.id]).filter((x) => x !== EXCLUDED);
      const v = kept.filter((x): x is number => x !== null);
      out.subscores[sc.id] = { n: v.length, ungraded: kept.length - v.length, mean: mean(v) };
      if (sc.requires_reference) out.subscores[sc.id].excluded = rows.length - kept.length;
    }
  }
  return out;
}

/** Score for display: one decimal, no trailing ".0". Null stays null so callers show "No score", never 0. */
export function fmtScore(v: number | null | undefined): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** n-weighted mean of score cells (equals the summary's own mean over the union of their rows). */
export function weightedScore(cells: ({ n: number; mean: number | null } | undefined)[]): number | null {
  let n = 0;
  let s = 0;
  for (const c of cells) if (c && c.mean != null && c.n) (n += c.n), (s += c.mean * c.n);
  return n ? s / n : null;
}

/** Score cells of one run, as summary.json carries them (contract #8). */
export interface ScoreCells {
  overall?: { n: number; mean: number | null };
  byLanguage: Record<string, { n: number; mean: number | null } | undefined>;
  byTopic: Record<string, { n: number; mean: number | null } | undefined>;
  byTopicLanguage: Record<string, Record<string, { n: number; mean: number | null } | undefined>>;
}

/**
 * The summary's own score mean for a leaderboard filter ("all" = every topic / language). Never re-averages
 * topic cells: a multi-topic answer counts once under each topic, so combining them would double-count it.
 * "all" topics matches `overall` / `by_language`, which exclude control questions.
 */
export function pickScore(c: ScoreCells, topic: string, lang: string): number | null {
  const cell =
    topic === "all"
      ? lang === "all"
        ? c.overall
        : c.byLanguage[lang]
      : lang === "all"
        ? c.byTopic[topic]
        : c.byTopicLanguage[topic]?.[lang];
  return cell?.mean ?? null;
}

/** Leaderboard key for a summary's all-topics / all-languages cells (by_topic, by_language, overall). */
export const ALL = "*";

/**
 * Leaderboard cells: badness[topic][measure][lang] from by_topic_language, plus the summary's own all-topics /
 * all-languages cells under ALL (by_topic, by_language, overall). "All" never averages topic cells: a multi-topic
 * answer counts under each of its topics, so that would disagree with the model page.
 */
export function badnessCells(
  suite: Pick<Suite, "measures">,
  sm: Pick<Summary, "overall" | "by_topic" | "by_language" | "by_topic_language">,
): Record<string, Record<string, Record<string, number | null>>> {
  const out: Record<string, Record<string, Record<string, number | null>>> = {};
  const put = (tp: string, lg: string, cell: Cell | undefined) => {
    for (const ms of suite.measures) ((out[tp] ??= {})[ms.id] ??= {})[lg] = badness(ms, cell?.measures[ms.id]?.mean);
  };
  for (const [tp, byL] of Object.entries(sm.by_topic_language ?? {})) for (const [lg, cell] of Object.entries(byL)) put(tp, lg, cell);
  for (const [tp, cell] of Object.entries(sm.by_topic ?? {})) put(tp, ALL, cell);
  for (const [lg, cell] of Object.entries(sm.by_language ?? {})) put(ALL, lg, cell);
  put(ALL, ALL, sm.overall);
  return out;
}

/**
 * The two separate caveats a slice of rows can carry (PM, 157-item set):
 * - `provisional`: some row is in a tier with `provisional: true` (scored by a stand-in judge); given the run, some
 *   row is in a tier its run graded with a different judge from the headline (standInTiers);
 * - `reviewPending`: some row's question has a review status with `pending: true` (sheet not expert-reviewed yet).
 * Each keys off its own field, so a row can carry either one alone. `questions` maps question id → question.
 */
export interface Caveats {
  provisional: boolean;
  reviewPending: boolean;
}
export function caveatsOf(
  suite: Pick<Suite, "id" | "tiers" | "review_statuses">,
  rows: { question_id: string; tier?: string }[],
  questions: QuestionLookup,
  run?: Pick<RunMeta, "judge" | "judge_by_tier">,
): Caveats {
  // With the run known, a tier is provisional only when a stand-in judge graded it (PM msg d39f78dd).
  const prov = run ? standInTiers(suite, run) : new Set((suite.tiers ?? []).filter((x) => x.provisional).map((x) => x.id));
  const pend = new Set((suite.review_statuses ?? []).filter((x) => x.pending).map((x) => x.id));
  return {
    provisional: !!prov.size && rows.some((r) => prov.has(tierOf(suite, r, questions) ?? "")),
    reviewPending: !!pend.size && rows.some((r) => pend.has(questions.get(r.question_id)?.review_status ?? "")),
  };
}

// Caveats are always computed from the rows that contribute to the displayed number. summary.by_tier and
// by_review_status are not used for this: they also count tiers kept out of the headline (in_overall false).
