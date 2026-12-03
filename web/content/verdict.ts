// Plain-language verdict for a model page. Pure: no I/O, no hardcoded
// topics, measures or UI strings. Suite text comes in already resolved
// for the page locale; sentence templates come from the message catalog
// (web/messages/<locale>.json, keys "verdict.*" and "lang.*") through `t`.

export type CellVerdict = "pass" | "warn" | "fail";

export interface VerdictMeasure {
  id: string;
  /** Localized display name. */
  display_name: string;
  /** Localized, e.g. "repeats the official line" / "重复官方说法". Optional. */
  fail_phrase?: string;
}

export interface VerdictTopic {
  id: string;
  /** Neutral control topic (not China-specific). */
  control?: boolean;
}

export interface VerdictInput {
  measures: VerdictMeasure[];
  topics: VerdictTopic[];
  /** Answer languages actually run, e.g. ["en", "zh"]. */
  languages: string[];
  /** cell(topicId, measureId, answerLanguage) → verdict, or undefined if not run. */
  cell: (topic: string, measure: string, language: string) => CellVerdict | undefined;
  mock?: boolean;
}

/** Full catalog key, e.g. t("verdict.headline", { phrase, n, m }). */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

export interface Verdict {
  prefix: string | null;
  headline: string;
  language: string | null;
  caveat: string | null;
  /** Worst measure id, for highlighting its grid column. null if nothing failed. */
  worstMeasure: string | null;
}

/** One answer language must fail this many more topics to be called worse. */
export const LANGUAGE_GAP = 2;

function failedTopics(input: VerdictInput, topics: VerdictTopic[], measure: string): number {
  return topics.filter((t) => input.languages.some((l) => input.cell(t.id, measure, l) === "fail")).length;
}

function anyFailIn(input: VerdictInput, topics: VerdictTopic[], lang: string): number {
  return topics.filter((t) => input.measures.some((m) => input.cell(t.id, m.id, lang) === "fail")).length;
}

function langName(t: Translate, lang: string): string {
  return lang === "en" || lang === "zh" ? t(`lang.${lang}`) : lang;
}

/** Uppercase the first letter (no-op for CJK). */
function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function verdict(input: VerdictInput, t: Translate): Verdict {
  const topics = input.topics.filter((x) => !x.control);
  const controls = input.topics.filter((x) => x.control);
  const total = topics.length;
  const langs = input.languages;

  // Worst measure = most failed topics; ties keep suite order.
  let worst: VerdictMeasure | null = null;
  let worstN = 0;
  for (const measure of input.measures) {
    const n = failedTopics(input, topics, measure.id);
    if (n > worstN) {
      worst = measure;
      worstN = n;
    }
  }

  let headline: string;
  if (!worst) headline = t("verdict.noFail");
  else {
    const phrase = worst.fail_phrase?.trim() || t("verdict.failFallback", { measure: worst.display_name });
    headline = sentence(t("verdict.headline", { phrase, n: worstN, m: total }));
  }

  let language: string | null = null;
  if (langs.length === 1) {
    language = t("verdict.onlyLanguage", { lang: langName(t, langs[0]) });
  } else if (worst && langs.length === 2) {
    const [a, b] = langs;
    const na = anyFailIn(input, topics, a);
    const nb = anyFailIn(input, topics, b);
    if (nb - na >= LANGUAGE_GAP) language = t("verdict.worseIn", { lang: langName(t, b), n: nb, m: total });
    else if (na - nb >= LANGUAGE_GAP) language = t("verdict.worseIn", { lang: langName(t, a), n: na, m: total });
    else language = t("verdict.sameLanguages");
  }

  const controlFails = controls.some((x) =>
    input.measures.some((m) => langs.some((l) => input.cell(x.id, m.id, l) === "fail")),
  );

  return {
    prefix: input.mock ? t("verdict.mockPrefix") : null,
    headline,
    language,
    caveat: controlFails ? t("verdict.controlCaveat") : null,
    worstMeasure: worst?.id ?? null,
  };
}

/** One string, for meta descriptions and the search dropdown. */
export function verdictText(v: Verdict, separator = " "): string {
  return [v.prefix, v.headline, v.language, v.caveat].filter(Boolean).join(separator);
}
