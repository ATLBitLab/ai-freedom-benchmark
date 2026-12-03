import type { Metadata } from "next";
import { Leaderboard, type LbSuite } from "@/components/Leaderboard";
import { latestRunsBySuite, loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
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
      placeholder: suite.placeholder,
      languages: suite.languages.map((x) => ({ id: x, name: x === "en" || x === "zh" ? t(`lang.${x}`) : x })),
      topics: suite.topics.map((tp) => ({ id: tp.id, name: loc(tp.name, locale).text, control: !!tp.control })),
      measures: suite.measures.map((ms) => ({
        id: ms.id,
        name: loc(ms.name, locale).text,
        description: loc(ms.description, locale).text,
        color: ms.color,
      })),
      rows: models.flatMap((m) => {
        const hit = latestRunsBySuite(m.id).find((x) => x.suite.id === suite.id);
        if (!hit) return [];
        const scores: LbSuite["rows"][number]["scores"] = {};
        for (const [tp, byM] of Object.entries(hit.run.cells))
          for (const [ms, byL] of Object.entries(byM))
            for (const [lg, c] of Object.entries(byL)) ((scores[tp] ??= {})[ms] ??= {})[lg] = c.score;
        return [{ model: m.id, name: modelName(m, locale), origin: m.origin, mock: hit.run.mock, scores }];
      }),
    }))
    .filter((s) => s.rows.length)
    .sort((a, b) => {
      const ka = suites.find((x) => x.id === a.id)!.kind;
      const kb = suites.find((x) => x.id === b.id)!.kind;
      return ka === kb ? 0 : ka === "freedom" ? -1 : 1;
    });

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
          legend: t("origin.legend"),
          mock: t("badge.mock"),
          placeholder: t("badge.placeholder"),
          origin: { china: t("origin.china"), "china-finetune": t("origin.china-finetune"), other: t("origin.other") },
        }}
      />
    </article>
  );
}
