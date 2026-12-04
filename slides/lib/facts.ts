// Numbers for the deck, read from results/ at build time through the site's own loaders (web/lib),
// so the deck and the site can never disagree and the deck updates when new runs land.
import { getModel, isExternal, latestRunsBySuite, loadData, questionsFor } from "@/lib/data";
import { loc } from "@/lib/l10n";
import { fmtScore } from "@/lib/score";
import type { Suite } from "@/lib/types";

export interface Fact {
  text: string;
  value?: number;
  /** Where the number comes from, for the /facts/ page. */
  from: string;
}
export type Facts = Record<string, Fact>;

/** The headline suite, picked the same way as the home page: ours, with the most questions. */
function headlineSuite(): Suite | undefined {
  return loadData()
    .suites.filter((s) => !isExternal(s))
    .map((s) => ({ s, n: questionsFor(s).length }))
    .sort((a, b) => b.n - a.n)[0]?.s;
}

export function buildFacts(): Facts {
  const facts: Facts = {};
  const suite = headlineSuite();
  if (!suite) return facts;
  const qs = questionsFor(suite);
  const runs = loadData().runs.filter((r) => !r.meta.mock && r.meta.suite === suite.id && r.meta.suite_version === suite.version);
  const models = [...new Set(runs.map((r) => r.meta.model))].sort();
  const sv = `${suite.id} ${suite.version}`;
  const count = (key: string, n: number, from: string) => (facts[key] = { text: String(n), value: n, from });
  count("models", models.length, `models with a real run of ${sv}`);
  count("items", new Set(qs.map((q) => q.group ?? q.id)).size, `question groups in ${sv}`);
  count("prompts", qs.length, `prompts in ${sv}`);
  count("languages", suite.languages.length, `languages in ${sv}`);
  count("topics", suite.topics.filter((t) => !t.control).length, `non-control topics in ${sv}`);

  const score = (key: string, v: number | null | undefined, from: string) => {
    const text = fmtScore(v);
    if (text != null && v != null) facts[key] = { text, value: v, from };
  };
  for (const id of models) {
    const m = getModel(id);
    facts[`name:${id}`] = { text: m ? loc(m.display_name, "en").text : id, from: `models/${id}.yaml` };
    const latest = latestRunsBySuite(id).find((x) => x.suite.id === suite.id);
    if (!latest || latest.run.meta.mock) continue;
    const { summary, dir } = latest.run;
    const src = `results/${dir}/summary.json`;
    score(`score:${id}`, summary.overall?.score?.mean, `${src} overall.score (headline rows)`);
    for (const [lang, cell] of Object.entries(summary.by_language ?? {}))
      score(`score:${id}:${lang}`, cell?.score?.mean, `${src} by_language.${lang}.score`);
    const en = summary.by_language?.en?.score?.mean;
    const hans = summary.by_language?.["zh-Hans"]?.score?.mean;
    if (en != null && hans != null) score(`gap:${id}`, en - hans, `${src} by_language en − zh-Hans score`);
    for (const [sub, cell] of Object.entries(summary.overall?.subscores ?? {}))
      score(`${sub}:${id}`, cell?.mean, `${src} overall.subscores.${sub}`);
  }
  return facts;
}
