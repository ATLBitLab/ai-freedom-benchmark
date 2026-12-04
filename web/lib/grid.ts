// Model-page grid data: topic × measure × language cells, plus the contract #8 score column and featured slice.
import type { GridCell, GridData } from "@/components/Grid";
import type { Verdict } from "@/content/verdict";
import { questionMap, questionsFor } from "./data";
import type { Locale, T } from "./i18n";
import { loc } from "./l10n";
import { badness, caveatsOf, cellFromAnswers, headlineAnswers, fmtScore, toneOf, worstAnswer } from "./score";
import { topicsOf, type Cell, type Model, type Run, type Suite } from "./types";
import { answerPath, runLanguages } from "./view";
import { hasOutcomes, outcomeCell } from "./outcomes";

export const OVERALL = "__overall";

/** Question ids the suite's expert marked `featured: true` (contract #8), in question-file order. */
export function featuredIds(suite: Suite, headline?: { question_id: string }[]): Set<string> {
  const ok = headline && new Set(headline.map((a) => a.question_id));
  return new Set(questionsFor(suite).filter((q) => q.featured === true && (!ok || ok.has(q.id))).map((q) => q.id));
}

/**
 * The topic × measure × language grid. With `only`, the grid covers just those question ids (the featured
 * slice), computed from the answer rows because summary.json has no such slice.
 */
export function gridData(m: Model, suite: Suite, run: Run, v: Verdict, locale: Locale, t: T, only?: Set<string>): GridData {
  const languages = runLanguages(suite, run).map((l) => ({ id: l.id, name: loc(l.name, locale).text }));
  // Headline cells exclude forms with in_overall false, so their evidence links must too.
  const headline = headlineAnswers(suite, run.answers, questionMap(suite));
  const answers = only ? headline.filter((a) => only.has(a.question_id)) : headline;
  const scoreCells: Record<string, Record<string, number | null>> = {};
  const subCells: Record<string, Record<string, Record<string, number | null>>> = {};
  const vname = (x: { name: unknown } | null) => (x ? loc(x.name as string, locale).text : null);
  const href = (qid: string, lang: string) => `/${locale}${answerPath(m.id, suite.id, qid, lang)}`;
  const cells: GridData["cells"] = {};
  const btl = run.summary.by_topic_language ?? {};
  for (const tp of suite.topics) {
    for (const lg of languages) {
      const rows = answers.filter((a) => a.language === lg.id && topicsOf(a).includes(tp.id));
      const cell: Cell | undefined = only ? cellFromAnswers(suite, rows, questionMap(suite)) : btl[tp.id]?.[lg.id];
      if (!cell?.n) continue;
      if (suite.score) (scoreCells[tp.id] ??= {})[lg.id] = cell.score?.mean ?? null;
      for (const sc of suite.subscores ?? []) ((subCells[sc.id] ??= {})[tp.id] ??= {})[lg.id] = cell.subscores?.[sc.id]?.mean ?? null;
      for (const ms of suite.measures) {
        const mc = cell.measures[ms.id];
        if (!mc) continue;
        const { tone, verdict } = toneOf(mc, suite.verdicts);
        const ev = worstAnswer(suite, ms, rows);
        const c: GridCell = {
          tone,
          label: vname(verdict),
          color: verdict?.color,
          score: badness(ms, mc.mean),
          // Score suites: dimensions usually have no verdict rules, so show the mean points instead of a bare dot.
          value: suite.score && !ms.verdict_rules?.length ? (fmtScore(mc.mean) ?? undefined) : undefined,
          href: ev ? href(ev.question_id, lg.id) : undefined,
        };
        ((cells[tp.id] ??= {})[ms.id] ??= {})[lg.id] = c;
      }
      if (hasOutcomes(suite)) {
        // Outcome suites: what the answers did, "k/n" of the most common outcome, never a score-band verdict word
        // (Neon review v2 §F/§G, PM msg ec3d80d3). A cell holds about 2 questions, so it is an example, not a rate.
        const oc = outcomeCell(suite, rows);
        const graded = Object.values(oc.counts).reduce((s, x) => s + x, 0);
        const rank = { good: 0, neutral: 1, bad: 2 } as const;
        const top = suite.outcomes!
          .filter((o) => (oc.counts[o.id] ?? 0) > 0)
          // Most common first; a tie goes to the worse tone, so a split cell never reads as the good outcome.
          .sort((a, b) => oc.counts[b.id] - oc.counts[a.id] || rank[b.tone] - rank[a.tone])[0];
        const ev = top && rows.find((a) => a.outcome === top.id);
        ((cells[tp.id] ??= {})[OVERALL] ??= {})[lg.id] = {
          tone: top?.tone ?? null,
          label: top ? `${loc(top.name, locale).text} ${oc.counts[top.id]}/${graded}` : null,
          color: undefined,
          score: null,
          href: ev ? href(ev.question_id, lg.id) : undefined,
        };
      } else if (suite.verdict_rules) {
        const { tone, verdict } = toneOf(cell, suite.verdicts);
        const rank = (id: string | null) => ({ good: 0, neutral: 1, bad: 2 })[suite.verdicts.find((x) => x.id === id)?.tone ?? "good"] ?? -1;
        const ev = [...rows].sort((a, b) => rank(b.verdict) - rank(a.verdict))[0];
        ((cells[tp.id] ??= {})[OVERALL] ??= {})[lg.id] = {
          tone,
          label: vname(verdict),
          color: verdict?.color,
          score: null,
          href: ev ? href(ev.question_id, lg.id) : undefined,
        };
      }
    }
  }
  const columns: GridData["columns"] = suite.measures.map((ms) => ({
    id: ms.id,
    name: loc(ms.name, locale).text,
    description: loc(ms.description, locale).text,
    color: ms.color,
    worst: v.worstMeasure === ms.id,
  }));
  if (hasOutcomes(suite)) columns.push({ id: OVERALL, name: t("grid.outcome"), description: t("grid.outcomeTitle"), worst: false });
  else if (suite.verdict_rules) columns.push({ id: OVERALL, name: t("grid.overall"), description: "", worst: false });
  const hasRows = (tp: string) => (only ? answers.some((a) => topicsOf(a).includes(tp)) : !!run.summary.by_topic?.[tp]?.n);
  const featured = only ? undefined : featuredIds(suite, headline);
  return {
    caption: t(hasOutcomes(suite) ? "grid.captionExamples" : "grid.caption", { suite: loc(suite.name, locale).text }),
    languages,
    columns,
    topics: suite.topics
      .filter((tp) => hasRows(tp.id))
      .map((tp) => {
        const n = loc(tp.name, locale);
        const row = { id: tp.id, name: n.text, control: !!tp.control, untranslated: n.fallback };
        if (!suite.tiers?.length && !suite.review_statuses?.length) return row;
        // Per language, so the grid can show only the caveats of the languages on screen.
        const byLang = Object.fromEntries(
          languages.map((lg) => [
            lg.id,
            caveatsOf(suite, answers.filter((a) => a.language === lg.id && topicsOf(a).includes(tp.id)), questionMap(suite), run.meta),
          ]),
        );
        return Object.values(byLang).some((c) => c.provisional || c.reviewPending) ? { ...row, caveats: byLang } : row;
      }),
    cells,
    score: suite.score && {
      name: loc(suite.score.name, locale).text,
      description: loc(suite.score.description, locale).text,
      max: suite.score.max,
      cells: scoreCells,
    },
    ...(suite.subscores?.length && {
      subscores: suite.subscores.map((sc) => ({
        id: sc.id,
        name: loc(sc.name, locale).text,
        description: loc(sc.description, locale).text,
        hint: t(`subscore.${sc.good === "lower" ? "lower" : "higher"}`),
        cells: subCells[sc.id] ?? {},
      })),
    }),
    featured: featured?.size && headline.some((a) => featured.has(a.question_id)) ? gridData(m, suite, run, v, locale, t, featured) : undefined,
  };
}

