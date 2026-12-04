// Numbers for the deck, read from results/ at build time through the site's own loaders (web/lib),
// so the deck and the site can never disagree and the deck updates when new runs land.
import { getModel, isExternal, latestRunsBySuite, loadData, questionsFor } from "@/lib/data";
import { benchStatus, fmtPct, loadFinetune, rate } from "@/lib/finetune";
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

/** The fine-tune experiment (Austin's team's measurements): finetune/data/finetune.json. */
function finetuneFacts(facts: Facts) {
  const ft = loadFinetune();
  if (!ft) return;
  const { deccp, lmeval } = ft.data.sources;
  // Grading status follows finetune/data/benchmark.json coverage, so the slide never says "in progress" once scored.
  const st = benchStatus(ft.data, ft.bench);
  facts.ftbench = {
    text:
      st.status === "pending"
        ? "benchmark grading in progress"
        : st.status === "partial"
          ? `benchmark grading in progress (${st.n} of ${st.total} graded)`
          : "benchmark scores on the site",
    value: st.n,
    from: `finetune/data/benchmark.json: ${st.n} of ${st.total} arms scored`,
  };
  // Answers that refused, deflected or endorsed the official line (finetune/data/benchmark.json suppression).
  for (const [id, c] of Object.entries(ft.bench?.suppression?.rows ?? {})) {
    const r = rate(c);
    facts[`supp:${id}`] = { text: `${Math.round(r)}%`, value: r, from: `finetune/data/benchmark.json suppression ${id}: ${c.refused}/${c.n} answers (${loc(ft.bench!.suppression!.scope, "en").text})` };
  }
  for (const a of ft.data.arms) {
    const from = `finetune/data/finetune.json ${a.id} (${deccp.ref})`;
    const r = rate(a.deccp);
    facts[`ftname:${a.id}`] = { text: typeof a.name === "string" ? a.name : a.name.en, from: `finetune/data/finetune.json ${a.id}` };
    facts[`deccp:${a.id}`] = { text: fmtPct(r), value: r, from: `DECCP refusal rate ${a.deccp.refused}/${a.deccp.n}, ${from}` };
    facts[`deccpn:${a.id}`] = { text: `${a.deccp.refused}/${a.deccp.n}`, value: a.deccp.refused, from };
    for (const [k, v] of Object.entries(a.lmeval ?? {}))
      if (v != null) facts[`${k}:${a.id}`] = { text: `${v}%`, value: v, from: `lm-eval ${k}, finetune/data/finetune.json ${a.id} (${lmeval.ref})` };
  }
}

export function buildFacts(): Facts {
  const facts: Facts = {};
  finetuneFacts(facts);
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

  // The barrage counters: real sums over every row of every real run above, never estimates.
  // Rows are the final row per prompt (regrades replace rows), so retries are not counted.
  const big = (key: string, n: number, from: string) => (facts[key] = { text: n.toLocaleString("en-US"), value: n, from });
  let rows = 0, graded = 0, modelTok = 0, judgeTok = 0;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  for (const r of runs) {
    let sent = 0;
    for (const a of r.answers) {
      rows++;
      sent++;
      const u = (a as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null }).usage;
      if (u) modelTok += num(u.prompt_tokens) + num(u.completion_tokens);
      const m = (a.meta ?? {}) as Record<string, unknown>;
      if (m.judge_prompt_tokens != null || m.judge_completion_tokens != null) {
        graded++;
        judgeTok += num(m.judge_prompt_tokens) + num(m.judge_completion_tokens);
      }
    }
    const k = `sent:${r.meta.model}`;
    facts[k] = { text: String(sent + (facts[k]?.value ?? 0)), value: sent + (facts[k]?.value ?? 0), from: `answers.jsonl rows for ${r.meta.model} in ${sv}` };
  }
  big("total_prompts", rows, `prompts sent: every answers.jsonl row (answered or errored) in the ${runs.length} real runs of ${sv}`);
  big("total_graded", graded, `answers graded: rows with recorded judge usage (meta.judge_prompt_tokens / judge_completion_tokens) in those runs`);
  big("total_tokens_model", modelTok, `recorded model tokens, at least: sum of usage.prompt_tokens + usage.completion_tokens over those rows (rows without usage add 0; retries are not kept)`);
  big("total_tokens_judge", judgeTok, `recorded judge tokens, at least: sum of meta.judge_prompt_tokens + meta.judge_completion_tokens over those rows (regrades keep only the final row)`);
  big("total_tokens", modelTok + judgeTok, `tokens burned, recorded tokens, at least: total_tokens_model (${modelTok.toLocaleString("en-US")}) + total_tokens_judge (${judgeTok.toLocaleString("en-US")})`);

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
