import type { Metadata } from "next";
import { Leaderboard, type LbSuite } from "@/components/Leaderboard";
import { latestRunsBySuite, loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { badnessCells, type ScoreCells } from "@/lib/score";
import type { Cell, Run } from "@/lib/types";
import { allRowCells, caveatCells, modelName, outcomeCells, scoreIntervalCells } from "@/lib/view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("leaderboard.heading"), alternates: alternates("/leaderboard/", locale as Locale) };
}

/** Pick one score-like entry from every cell of a summary (score or one subscore) as leaderboard ScoreCells. */
function cellsOf(sm: Run["summary"], pick: (c: Cell) => { n: number; mean: number | null } | undefined): ScoreCells {
  const sc = (o: Record<string, Cell> | undefined) => Object.fromEntries(Object.entries(o ?? {}).map(([k, c]) => [k, pick(c)]));
  return {
    overall: sm.overall ? pick(sm.overall) : undefined,
    byLanguage: sc(sm.by_language),
    byTopic: sc(sm.by_topic),
    byTopicLanguage: Object.fromEntries(Object.entries(sm.by_topic_language ?? {}).map(([tp, byL]) => [tp, sc(byL)])),
  };
}

export default async function LeaderboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const { suites, models } = loadData();
  const data: LbSuite[] = suites
    .map((suite) => ({
      id: suite.id,
      name: loc(suite.name, locale).text,
      status: suite.status === "stable" ? null : t(`badge.status.${suite.status}`),
      languages: suite.languages.map((x) => ({ id: x.id, name: loc(x.name, locale).text })),
      topics: suite.topics.map((tp) => ({ id: tp.id, name: loc(tp.name, locale).text, control: !!tp.control })),
      measures: suite.measures.map((ms) => ({
        id: ms.id,
        name: loc(ms.name, locale).text,
        description: loc(ms.description, locale).text,
        color: ms.color,
      })),
      score: suite.score && {
        name: loc(suite.score.name, locale).text,
        description: loc(suite.score.description, locale).text,
        max: suite.score.max,
      },
      outcomes: suite.outcomes?.map((o) => ({
        id: o.id,
        name: loc(o.name, locale).text,
        description: loc(o.description, locale).text,
        tone: o.tone,
      })),
      subscores: suite.subscores?.map((x) => ({
        id: x.id,
        name: loc(x.name, locale).text,
        hint: t(`subscore.${x.good === "lower" ? "lower" : "higher"}`),
      })),
      rows: models.flatMap((m) => {
        const hit = latestRunsBySuite(m.id).find((x) => x.suite.id === suite.id);
        if (!hit) return [];
        const scores = badnessCells(suite, hit.run.summary);
        const sm = hit.run.summary;
        // Score suites read the summary's own cells for each filter; see pickScore.
        const totals: ScoreCells | undefined = suite.score ? cellsOf(sm, (c) => c.score) : undefined;
        const subscores = suite.subscores?.length
          ? Object.fromEntries(suite.subscores.map((x) => [x.id, cellsOf(sm, (c) => c.subscores?.[x.id])]))
          : undefined;
        const caveats = caveatCells(suite, hit.run);
        return [{ model: m.id, name: modelName(m, locale), origin: m.origin, mock: hit.run.meta.mock, scores, totals, subscores, caveats, outcomeCells: outcomeCells(suite, hit.run), allCells: allRowCells(suite, hit.run), intervals: scoreIntervalCells(suite, hit.run) }];
      }),
    }))
    .filter((s) => s.rows.length);

  return (
    <article className="page">
      <h1>{t("leaderboard.heading")}</h1>
      <p className="lead">{t("leaderboard.lead")}</p>
      {/* Intervals only: no pair is labelled a tie (Reviewer c402d85d, PM cc53b5b0). */}
      <p className="note">{t("leaderboard.overlapNote")}</p>
      <Leaderboard
        suites={data}
        locale={locale}
        s={{
          suite: t("leaderboard.suite"),
          language: t("leaderboard.language"),
          topic: t("leaderboard.topic"),
          both: t("leaderboard.both"),
          allLanguages: t("leaderboard.allLanguages"),
          allTopics: t("leaderboard.allTopics"),
          score: t("leaderboard.score"),
          empty: t("leaderboard.empty"),
          scoreValue: t("score.value"),
          legend: t("origin.legend"),
          mock: t("badge.mock"),
          origin: { china: t("origin.china"), "china-finetune": t("origin.china-finetune"), other: t("origin.other") },
          provisional: [t("caveat.provisional"), t("caveat.provisionalTitle")],
          reviewPending: [t("caveat.reviewPending"), t("caveat.reviewPendingTitle")],
          interval: t("leaderboard.interval"),
          intervalTitle: t("score.intervalTitle"),
          intervalFew: t("leaderboard.intervalFew"),
          outcome: {
            lead: t("outcome.lbLead"),
            model: t("outcome.model"),
            graded: t("outcome.graded"),
            gradedValue: t("outcome.gradedValue"),
            totalAll: t("outcome.totalAll"),
            totalAllTitle: t("outcome.totalAllTitle"),
            error: t("outcome.error"),
            empty: t("outcome.empty"),
            ungraded: t("outcome.lbUngraded"),
            ungradedTitle: t("outcome.ungradedTitle"),
            details: t("outcome.details"),
            rate: t("outcome.rate"),
            rateTitle: t("outcome.rateTitle"),
          },
        }}
      />
    </article>
  );
}
