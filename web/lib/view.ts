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

export function verdictFor(suite: Suite, run: Run, locale: Locale): Verdict {
  return verdict(
    { suite: suite as unknown as VSuite, summary: run.summary, mock: run.meta.mock, text: (v: Text) => loc(v, locale).text },
    getT(locale),
  );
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
