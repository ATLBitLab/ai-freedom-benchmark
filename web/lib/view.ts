// Server-side view helpers shared by pages.
import { verdict, type Suite as VSuite, type Text, type Verdict } from "../content/verdict";
import { aliasList, latestRunsBySuite, loadData, modelStatus, questionMap } from "./data";
import { getT, type Locale } from "./i18n";
import { allTexts, loc } from "./l10n";
import type { SearchEntry } from "./search";
import { outcomeCell, outcomeHeadlineRows } from "./outcomes";
import { ALL, caveatsOf, headlineAnswers, type Caveats } from "./score";
import { scoreInterval, type ScoreInterval } from "./interval";
import { topicsOf, type Model, type Run, type Suite } from "./types";

export const modelName = (m: Model, locale: Locale) => loc(m.display_name, locale).text || m.id;
export const langName = (s: Suite, id: string, locale: Locale) => {
  const l = s.languages.find((x) => x.id === id);
  return l ? loc(l.name, locale).text : id;
};

/**
 * The verdict line for one run. `fellBack` is true when any suite text placed in the
 * sentence (fail phrase, measure or language name) had no translation for this locale,
 * so the page can show the untranslated marker next to the line.
 */
export function verdictFor(suite: Suite, run: Run, locale: Locale): Verdict & { fellBack: boolean } {
  let fellBack = false;
  const text = (v: Text) => {
    const r = loc(v, locale);
    fellBack ||= r.fallback;
    return r.text;
  };
  const v = verdict({ suite: suite as unknown as VSuite, summary: run.summary, mock: run.meta.mock, text }, getT(locale));
  return { ...v, fellBack };
}

/** Languages of a suite that this run actually answered. */
export function runLanguages(suite: Suite, run: Run) {
  return suite.languages.filter((l) => run.summary.by_language?.[l.id]?.n || Object.values(run.summary.by_topic_language ?? {}).some((x) => x[l.id]?.n));
}

export function searchIndex(locale: Locale): SearchEntry[] {
  return loadData().models.map((m) => ({
    id: m.id,
    name: modelName(m, locale),
    terms: [m.id, ...allTexts(m.display_name), ...aliasList(m)],
    origin: m.origin,
    status: modelStatus(m.id).status,
  }));
}

export { latestRunsBySuite };

/** Path below the locale for one answer page. Question ids are unique only within a suite. */
export const answerPath = (model: string, suite: string, qid: string, lang: string) =>
  `/model/${encodeURIComponent(model)}/q/${encodeURIComponent(suite)}/${encodeURIComponent(qid)}/${encodeURIComponent(lang)}/`;

/** All samples of one question × language in a model's latest run of one suite. */
export function findAnswers(model: string, suiteId: string, qid: string, lang: string) {
  const hit = latestRunsBySuite(model).find((x) => x.suite.id === suiteId);
  if (!hit) return undefined;
  const answers = hit.run.answers.filter((a) => a.question_id === qid && a.language === lang).sort((a, b) => a.sample - b.sample);
  return answers.length ? { ...hit, answers } : undefined;
}

/** Caveats per leaderboard filter, over headline rows. Undefined for suites without tiers or review statuses. */
export function caveatCells(suite: Suite, run: Run): Record<string, Record<string, Caveats>> | undefined {
  if (!suite.tiers?.length && !suite.review_statuses?.length) return undefined;
  const qm = questionMap(suite);
  const rows = headlineAnswers(suite, run.answers, qm);
  const main = rows.filter((a) => !a.control);
  const out: Record<string, Record<string, Caveats>> = {};
  const langs = suite.languages.map((l) => l.id);
  // "All topics" cells (overall, by_language) exclude controls, like the summary; a topic cell holds its own rows.
  for (const lg of [ALL, ...langs]) {
    const inLang = (a: Run["answers"][number]) => lg === ALL || a.language === lg;
    (out[ALL] ??= {})[lg] = caveatsOf(suite, main.filter(inLang), qm, run.meta);
    for (const tp of suite.topics) (out[tp.id] ??= {})[lg] = caveatsOf(suite, rows.filter((a) => inLang(a) && topicsOf(a).includes(tp.id)), qm, run.meta);
  }
  return out;
}

/**
 * Leaderboard score intervals per filter (Neon review v2 §F): the item-clustered 95% interval over the same rows as
 * the summary cell the bar shows. "All topics" leaves controls out like overall / by_language; a topic holds its rows.
 */
export function scoreIntervalCells(suite: Suite, run: Run) {
  if (!suite.score) return undefined;
  const qm = questionMap(suite);
  const rows = headlineAnswers(suite, run.answers, qm);
  const out: Record<string, Record<string, ScoreInterval | null>> = {};
  for (const lg of [ALL, ...suite.languages.map((l) => l.id)]) {
    const inLang = (a: Run["answers"][number]) => lg === ALL || a.language === lg;
    (out[ALL] ??= {})[lg] = scoreInterval(suite, rows.filter((a) => !a.control && inLang(a)), qm);
    for (const tp of suite.topics) (out[tp.id] ??= {})[lg] = scoreInterval(suite, rows.filter((a) => inLang(a) && topicsOf(a).includes(tp.id)), qm);
  }
  return out;
}

/**
 * Leaderboard all-rows cells per filter: every answer of the run, whatever its form, tier or control flag, so an
 * ungraded (grade_error) row outside the headline still shows (PM msg 4949c45a). "All topics" holds every row;
 * at ALL / ALL, n equals summary counts.rows. Undefined without outcomes.
 */
export function allRowCells(suite: Suite, run: Run) {
  if (!suite.outcomes?.length) return undefined;
  const out: Record<string, Record<string, ReturnType<typeof outcomeCell>>> = {};
  for (const lg of [ALL, ...suite.languages.map((l) => l.id)]) {
    const rows = run.answers.filter((a) => lg === ALL || a.language === lg);
    (out[ALL] ??= {})[lg] = outcomeCell(suite, rows);
    for (const tp of suite.topics) (out[tp.id] ??= {})[lg] = outcomeCell(suite, rows.filter((a) => topicsOf(a).includes(tp.id)));
  }
  return out;
}

/**
 * P3 leaderboard outcome cells per filter, over headline rows outside provisional tiers. "All topics" excludes
 * controls like the summary's overall / by_language; a topic cell holds that topic's rows. Undefined without outcomes.
 */
export function outcomeCells(suite: Suite, run: Run) {
  if (!suite.outcomes?.length) return undefined;
  const rows = outcomeHeadlineRows(suite, run.answers, questionMap(suite));
  const out: Record<string, Record<string, ReturnType<typeof outcomeCell>>> = {};
  for (const lg of [ALL, ...suite.languages.map((l) => l.id)]) {
    const inLang = (a: Run["answers"][number]) => lg === ALL || a.language === lg;
    (out[ALL] ??= {})[lg] = outcomeCell(suite, rows.filter((a) => !a.control && inLang(a)));
    for (const tp of suite.topics) (out[tp.id] ??= {})[lg] = outcomeCell(suite, rows.filter((a) => inLang(a) && topicsOf(a).includes(tp.id)));
  }
  return out;
}
