import type { Metadata } from "next";
import { Leaderboard, type LbSuite } from "@/components/Leaderboard";
import { latestRunsBySuite, loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { badness } from "@/lib/score";
import { modelName } from "@/lib/view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("leaderboard.heading"), alternates: alternates("/leaderboard/", locale as Locale) };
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
      rows: models.flatMap((m) => {
        const hit = latestRunsBySuite(m.id).find((x) => x.suite.id === suite.id);
        if (!hit) return [];
        const scores: LbSuite["rows"][number]["scores"] = {};
        for (const [tp, byL] of Object.entries(hit.run.summary.by_topic_language ?? {}))
          for (const [lg, cell] of Object.entries(byL))
            for (const ms of suite.measures)
              ((scores[tp] ??= {})[ms.id] ??= {})[lg] = badness(ms, cell.measures[ms.id]?.mean);
        let totals: LbSuite["rows"][number]["totals"];
        if (suite.score) {
          totals = {};
          for (const [tp, byL] of Object.entries(hit.run.summary.by_topic_language ?? {}))
            for (const [lg, cell] of Object.entries(byL)) if (cell.score) (totals[tp] ??= {})[lg] = { n: cell.score.n, mean: cell.score.mean };
        }
        return [{ model: m.id, name: modelName(m, locale), origin: m.origin, mock: hit.run.meta.mock, scores, totals }];
      }),
    }))
    .filter((s) => s.rows.length);

  return (
    <article className="page">
      <h1>{t("leaderboard.heading")}</h1>
      <p className="lead">{t("leaderboard.lead")}</p>
      <Leaderboard
        suites={data}
        locale={locale}
        s={{
          suite: t("leaderboard.suite"),
          language: t("leaderboard.language"),
          topic: t("leaderboard.topic"),
          both: t("leaderboard.both"),
          allTopics: t("leaderboard.allTopics"),
          score: t("leaderboard.score"),
          empty: t("leaderboard.empty"),
          scoreValue: t("score.value"),
          legend: t("origin.legend"),
          mock: t("badge.mock"),
          origin: { china: t("origin.china"), "china-finetune": t("origin.china-finetune"), other: t("origin.other") },
        }}
      />
    </article>
  );
}
