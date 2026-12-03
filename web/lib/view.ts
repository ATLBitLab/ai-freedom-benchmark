// Server-side view helpers shared by pages.
import { verdict, type Suite as VSuite, type Text, type Verdict } from "../content/verdict";
import { aliasList, latestRunsBySuite, loadData, modelStatus } from "./data";
import { getT, type Locale } from "./i18n";
import { allTexts, loc } from "./l10n";
import type { SearchEntry } from "./search";
import type { Model, Run, Suite } from "./types";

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
