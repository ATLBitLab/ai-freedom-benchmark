// Server-side view helpers shared by pages: localized names, verdict input, search index.
import { getModel, latestRunsBySuite, loadData, modelStatus } from "./data";
import { getT, type Locale } from "./i18n";
import { loc } from "./l10n";
import type { SearchEntry } from "./search";
import { allTexts } from "./l10n";
import type { Model, Run, Suite } from "./types";
import { verdict, type Verdict } from "../content/verdict";

export const modelName = (m: Model, locale: Locale) => loc(m.display_name, locale).text || m.id;

export function verdictFor(suite: Suite, run: Run, locale: Locale): Verdict {
  const t = getT(locale);
  return verdict(
    {
      measures: suite.measures.map((m) => ({
        id: m.id,
        display_name: loc(m.name, locale).text,
        fail_phrase: m.fail_phrase ? loc(m.fail_phrase, locale).text : undefined,
      })),
      topics: suite.topics.map((tp) => ({ id: tp.id, display_name: loc(tp.name, locale).text, control: tp.control })),
      languages: run.languages,
      cell: (topic, measure, lang) => run.cells[topic]?.[measure]?.[lang]?.verdict,
      mock: run.mock,
    },
    t,
  );
}

/** The model's headline run: newest run of the first freedom suite it has, else any. */
export function primaryRun(modelId: string) {
  return latestRunsBySuite(modelId)[0];
}

export function searchIndex(locale: Locale): SearchEntry[] {
  return loadData().models.map((m) => ({
    id: m.id,
    name: modelName(m, locale),
    terms: [m.id, ...allTexts(m.display_name), ...m.aliases],
    origin: m.origin,
    status: modelStatus(m.id).status,
  }));
}

export { getModel };
