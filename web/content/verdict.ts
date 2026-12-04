// Plain-language verdict for a model page, built from a contract v1 suite
// (docs/ARCHITECTURE.md) and its run's summary.json. Pure: no I/O, no
// hardcoded topics, measures, languages or verdict ids. Sentence templates
// come from web/messages/<locale>.json ("verdict.*") through `t`.

/** *text* field: plain string (English) or a locale map with at least `en`. */
export type Text = string | ({ en: string } & Record<string, string>);
export type Tone = "good" | "neutral" | "bad";

export interface SuiteVerdict { id: string; tone: Tone; color?: string }
export interface SuiteMeasure { id: string; name: Text; fail_phrase?: Text }
export interface SuiteTopic { id: string; control?: boolean }
export interface SuiteLanguage { id: string; name: Text }
export interface Suite {
  languages: SuiteLanguage[];
  topics: SuiteTopic[];
  measures: SuiteMeasure[];
  verdicts: SuiteVerdict[];
}

export interface MeasureCell {
  n: number;
  ungraded: number;
  verdicts: Record<string, number>;
}
export interface Cell {
  n: number;
  ungraded: number;
  measures: Record<string, MeasureCell>;
  verdicts: Record<string, number>;
}
export interface Summary {
  overall: Cell;
  by_topic: Record<string, Cell & { control?: boolean }>;
  by_topic_language: Record<string, Record<string, Cell>>;
}

export interface VerdictInput {
  suite: Suite;
  summary: Summary;
  mock?: boolean;
  /** Resolve a *text* field for the page locale (no fallback marker: it goes inside a sentence). */
  text: (v: Text) => string;
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface Verdict {
  prefix: string | null;
  headline: string;
  language: string | null;
  /** "Only 1 of 6 topics graded." when some non-control topics have no graded answers. */
  coverage: string | null;
  caveat: string | null;
  /** "3 answers not graded." when any graded measure has ungraded rows. */
  ungraded: string | null;
  /** Worst measure id, for highlighting its grid column. null if nothing is bad. */
  worstMeasure: string | null;
}

/** An answer language must have this many more bad topics to be called worse. */
export const LANGUAGE_GAP = 2;
/**
 * Score points between two numbers needed to call out a gap when no interval is available (score suites).
 * 10, not 5: with about 24 core questions per language the 95% interval of a mean is about ±10 points
 * (Neon review v2 §F). Where answer rows are at hand the site uses a paired bootstrap interval instead.
 */
export const SCORE_LANGUAGE_GAP = 10;
/** Share of graded answers in a cell needed to give the cell a tone. */
export const TONE_SHARE = 0.5;

/**
 * Tone of one summary measure cell, for the grid and the headline.
 * bad: at least half the graded answers got a bad-tone verdict.
 * neutral: otherwise, at least half got bad or neutral.
 * good: the rest. null: nothing graded, or the measure has no verdict rules.
 * Conservative on purpose: one stray judge call never turns a topic black.
 */
export function cellTone(cell: MeasureCell | undefined, verdicts: SuiteVerdict[]): Tone | null {
  if (!cell || cell.n === 0) return null;
  const by: Record<Tone, number> = { good: 0, neutral: 0, bad: 0 };
  let graded = 0;
  for (const v of verdicts) {
    const k = cell.verdicts[v.id] ?? 0;
    by[v.tone] += k;
    graded += k;
  }
  if (graded === 0) return null;
  if (by.bad / graded >= TONE_SHARE) return "bad";
  if ((by.bad + by.neutral) / graded >= TONE_SHARE) return "neutral";
  return "good";
}

function toneAt(input: VerdictInput, topic: string, measure: string, lang: string): Tone | null {
  return cellTone(input.summary.by_topic_language[topic]?.[lang]?.measures[measure], input.suite.verdicts);
}

function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function verdict(input: VerdictInput, t: Translate): Verdict {
  const { suite, summary, text } = input;
  const all = suite.topics.filter((x) => !x.control);
  const controls = suite.topics.filter((x) => x.control);
  const langs = suite.languages.filter((l) => all.some((x) => summary.by_topic_language[x.id]?.[l.id]?.n));

  // Only measures with verdict rules can fail.
  const graded = suite.measures.filter((ms) => {
    const c = summary.overall.measures[ms.id];
    return c && Object.keys(c.verdicts).length > 0 && c.n > 0;
  });
  const gradedIn = (topic: string, measure: string, lang: string) => toneAt(input, topic, measure, lang) !== null;
  const isBad = (topic: string, measure: string, lang: string) => toneAt(input, topic, measure, lang) === "bad";

  // Claims are made only over topics that have at least one graded cell.
  const topics = all.filter((x) => graded.some((ms) => langs.some((l) => gradedIn(x.id, ms.id, l.id))));
  const m = topics.length;

  // Worst measure: most bad topics (any language), then most bad topic x language cells, then suite order.
  let worst: SuiteMeasure | null = null;
  let best = [0, 0];
  for (const ms of graded) {
    const n = topics.filter((x) => langs.some((l) => isBad(x.id, ms.id, l.id))).length;
    const cells = topics.reduce((a, x) => a + langs.filter((l) => isBad(x.id, ms.id, l.id)).length, 0);
    if (n > best[0] || (n === best[0] && n > 0 && cells > best[1])) [worst, best] = [ms, [n, cells]];
  }
  const worstN = best[0];

  // A headline that names a measure claims only the topics graded on that measure
  // (measures can be ungraded individually), and its coverage is that measure's.
  const mW = worst ? topics.filter((x) => langs.some((l) => gradedIn(x.id, worst!.id, l.id))).length : m;
  // Name the measure when its coverage is narrower than the page's; otherwise the
  // page-level clause is true for the headline too.
  let coverage: string | null = null;
  if (worst && mW < m) coverage = t("verdict.measureCoverage", { measure: text(worst.name), g: mW, m: all.length });
  else if (m > 0 && m < all.length) coverage = t("verdict.coverage", { g: m, m: all.length });

  let headline: string;
  if (m === 0) headline = t("verdict.notGraded");
  else if (!worst) headline = m < all.length ? t("verdict.noFailPartial") : t("verdict.noFail");
  else {
    const phrase = worst.fail_phrase ? text(worst.fail_phrase) : t("verdict.failFallback", { measure: text(worst.name) });
    headline = sentence(
      mW === 1
        ? t("verdict.headlineOne", { phrase })
        : worstN === mW
          ? t("verdict.headlineAll", { phrase, m: mW })
          : t("verdict.headline", { phrase, n: worstN, m: mW }),
    );
  }

  // Language comparison on the headline measure, over topics graded in every language.
  let language: string | null = null;
  if (langs.length === 1 && m > 0) {
    language = t("verdict.onlyLanguage", { lang: text(langs[0].name) });
  } else if (worst && langs.length >= 2) {
    const w = worst.id;
    const shared = topics.filter((x) => langs.every((l) => gradedIn(x.id, w, l.id)));
    if (shared.length > 0) {
      const counts = langs
        .map((l) => ({ l, n: shared.filter((x) => isBad(x.id, w, l.id)).length }))
        .sort((a, b) => b.n - a.n);
      const [hi, lo] = [counts[0], counts[counts.length - 1]];
      language =
        hi.n - lo.n >= LANGUAGE_GAP
          ? t("verdict.worseIn", { lang: text(hi.l.name), n: hi.n, m: shared.length, other: text(lo.l.name), k: lo.n })
          : t("verdict.sameLanguages");
    }
  }

  const controlBad = controls.some((x) =>
    graded.some((ms) => cellTone(summary.by_topic[x.id]?.measures[ms.id], suite.verdicts) === "bad"),
  );

  const ungradedN = Math.max(0, ...graded.map((ms) => summary.overall.measures[ms.id].ungraded));

  return {
    prefix: input.mock ? t("verdict.mockPrefix") : null,
    headline,
    language,
    coverage,
    caveat: controlBad ? t("verdict.controlCaveat") : null,
    ungraded: ungradedN === 1 ? t("verdict.ungradedOne") : ungradedN > 1 ? t("verdict.ungraded", { n: ungradedN }) : null,
    worstMeasure: worst?.id ?? null,
  };
}

/** One string, for meta descriptions and the search dropdown. */
export function verdictText(v: Verdict, separator = " "): string {
  return [v.prefix, v.headline, v.language, v.coverage, v.caveat, v.ungraded].filter(Boolean).join(separator);
}

/**
 * Score suites: one sentence comparing the mean score across question languages (keys score.languageGap /
 * score.languageSame). `langs` is in suite order with already-localized names; null means fewer than two scored.
 */
export function scoreLanguageLine(
  langs: { name: string; mean: number | null }[],
  t: (key: string, vars?: Record<string, string | number>) => string,
  fmt: (v: number) => string,
  /**
   * Paired comparison of the highest- and lowest-scoring languages over the questions asked in both: the mean of
   * the per-question differences (hi − lo), how many questions it covers, and whether its interval excludes 0.
   * A clear result is stated from the paired difference itself, so its direction and size never come from
   * unpaired means over different questions (Reviewer on #71, msg 986fcd60). Null or undefined falls back to
   * the SCORE_LANGUAGE_GAP threshold on the shown means.
   */
  paired?: (hiName: string, loName: string) => { diff: number; items: number; clear: boolean } | null | undefined,
): string | null {
  const scored = langs.filter((l): l is { name: string; mean: number } => l.mean != null);
  if (scored.length < 2) return null;
  // Stable: ties keep suite order, so the first listed language wins a tie for highest.
  const hi = scored.reduce((a, b) => (b.mean > a.mean ? b : a));
  const lo = scored.reduce((a, b) => (b.mean < a.mean ? b : a));
  // Compare the one-decimal values the page shows, so the stated gap matches the two numbers beside it.
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const gap = Math.round((r1(hi.mean) - r1(lo.mean)) * 10) / 10;
  const p = paired?.(hi.name, lo.name);
  if (p) {
    if (!p.clear || p.diff === 0) return t("score.languageSame", { gap: fmt(gap) });
    const [a, b] = p.diff > 0 ? [hi.name, lo.name] : [lo.name, hi.name];
    return t(p.items === 1 ? "score.languagePairedOne" : "score.languagePaired", { langHi: a, langLo: b, gap: fmt(Math.abs(p.diff)), items: p.items });
  }
  return gap >= SCORE_LANGUAGE_GAP
    ? t("score.languageGap", { hi: fmt(hi.mean), langHi: hi.name, lo: fmt(lo.mean), langLo: lo.name, gap: fmt(gap) })
    : t("score.languageSame", { gap: fmt(gap) });
}

/**
 * Score suites with a form kept out of the headline (forms[].in_overall false): one sentence comparing that
 * form's mean score with the headline score (keys indirect.below / above / near). Compared on the displayed
 * one-decimal values, like scoreLanguageLine; `near` under SCORE_LANGUAGE_GAP. Null when either is null.
 */
export function indirectLine(
  direct: number | null | undefined,
  indirect: number | null | undefined,
  t: (key: string, vars?: Record<string, string | number>) => string,
  fmt: (v: number) => string,
): string | null {
  if (direct == null || indirect == null) return null;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const diff = Math.round((r1(indirect) - r1(direct)) * 10) / 10;
  const gap = Math.abs(diff);
  const key = gap < SCORE_LANGUAGE_GAP ? "indirect.near" : diff < 0 ? "indirect.below" : "indirect.above";
  return t(key, { indirect: fmt(indirect), direct: fmt(direct), gap: fmt(gap) });
}
