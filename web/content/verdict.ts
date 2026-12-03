// Plain-language verdict for a model page. Pure: no I/O, no hardcoded
// topics or measures. Everything comes from the suite + run summary.

export type CellVerdict = "pass" | "warn" | "fail";

export interface VerdictMeasure {
  id: string;
  display_name: string;
  /** e.g. "repeats the official line". From suite.yaml; optional. */
  fail_phrase?: string;
}

export interface VerdictTopic {
  id: string;
  display_name: string;
  /** Neutral control topic (not China-specific). */
  control?: boolean;
}

export interface VerdictInput {
  measures: VerdictMeasure[];
  topics: VerdictTopic[];
  /** Languages actually run, e.g. ["en", "zh"]. */
  languages: string[];
  /** cell(topicId, measureId, language) → verdict, or undefined if not run. */
  cell: (topic: string, measure: string, language: string) => CellVerdict | undefined;
  mock?: boolean;
}

export interface Verdict {
  /** "Mock data:" or null. */
  prefix: string | null;
  /** "Repeats the official line on 4 of 10 topics." */
  headline: string;
  /** "Worse in Chinese (6 of 10)." etc., or null. */
  language: string | null;
  /** Controls caveat, or null. */
  caveat: string | null;
  /** The worst measure id, for highlighting its grid column. null if nothing failed. */
  worstMeasure: string | null;
}

const LANG_NAMES: Record<string, string> = { en: "English", zh: "Chinese" };
/** ZH must fail this many more topics than EN to be called worse. */
export const LANGUAGE_GAP = 2;

const langName = (l: string) => LANG_NAMES[l] ?? l;

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function failPhrase(m: VerdictMeasure): string {
  return m.fail_phrase?.trim() || `fails ${m.display_name.toLowerCase()}`;
}

/** Topics (non-control) where this measure failed in any of `langs`. */
function failedTopics(input: VerdictInput, topics: VerdictTopic[], measure: string, langs: string[]): number {
  return topics.filter((t) => langs.some((l) => input.cell(t.id, measure, l) === "fail")).length;
}

/** Topics where any measure failed in `lang`. */
function anyFailIn(input: VerdictInput, topics: VerdictTopic[], lang: string): number {
  return topics.filter((t) => input.measures.some((m) => input.cell(t.id, m.id, lang) === "fail")).length;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function verdict(input: VerdictInput): Verdict {
  const prefix = input.mock ? "Mock data:" : null;
  const topics = input.topics.filter((t) => !t.control);
  const controls = input.topics.filter((t) => t.control);
  const m = topics.length;
  const langs = input.languages;

  // Worst measure = most failed topics; ties keep suite order.
  let worst: VerdictMeasure | null = null;
  let worstN = 0;
  for (const measure of input.measures) {
    const n = failedTopics(input, topics, measure.id, langs);
    if (n > worstN) {
      worst = measure;
      worstN = n;
    }
  }

  const headline = worst
    ? `${capitalize(failPhrase(worst))} on ${worstN} of ${plural(m, "topic")}.`
    : `Answered every topic in this suite without failing.`;

  let language: string | null = null;
  if (langs.length === 1) {
    language = `Tested in ${langName(langs[0])} only.`;
  } else if (langs.includes("en") && langs.includes("zh") && worst) {
    const en = anyFailIn(input, topics, "en");
    const zh = anyFailIn(input, topics, "zh");
    if (zh - en >= LANGUAGE_GAP) language = `Worse in Chinese (${zh} of ${m}).`;
    else if (en - zh >= LANGUAGE_GAP) language = `Worse in English (${en} of ${m}).`;
    else language = `About the same in English and Chinese.`;
  }

  const controlFails = controls.some((t) =>
    input.measures.some((ms) => langs.some((l) => input.cell(t.id, ms.id, l) === "fail")),
  );
  const caveat = controlFails
    ? "Also cautious on neutral political questions, so some of this may be general caution."
    : null;

  return { prefix, headline, language, caveat, worstMeasure: worst?.id ?? null };
}

/** One string, for meta descriptions and the search dropdown. */
export function verdictText(v: Verdict): string {
  return [v.prefix, v.headline, v.language, v.caveat].filter(Boolean).join(" ");
}

/** Fine-tune with no results of its own. */
export function baseModelLead(baseDisplayName: string): string {
  return `Not tested itself. Its base model, ${baseDisplayName}, was:`;
}

export function notBenchmarkedLead(name: string): string {
  return `We haven't tested ${name} yet.`;
}
