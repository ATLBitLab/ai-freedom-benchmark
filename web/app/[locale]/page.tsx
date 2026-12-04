import type { Metadata } from "next";
import Link from "next/link";
import { Collage, type CollageData } from "@/components/Collage";
import { Redact } from "@/components/Redact";
import { Search } from "@/components/Search";
import { isExternal, loadData, questionsFor } from "@/lib/data";
import { alternates, getT, HTML_LANG, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import type { Question, Suite } from "@/lib/types";
import { searchIndex } from "@/lib/view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: alternates("/", locale as Locale) };
}

const groupOf = (q: Question) => q.group ?? q.id;
const topicsOf = (q: Question) => (Array.isArray(q.topic) ? q.topic : [q.topic]);

/** The first featured (else first) non-control group, in every language, for the collage. */
function collageData(suite: Suite, qs: Question[], locale: Locale): CollageData | null {
  const control = new Set(suite.topics.filter((t) => t.control).map((t) => t.id));
  // Shortest English prompt among the featured (else all) sensitive questions: it has to fit a paper slip.
  const sensitive = qs.filter((q) => q.language === "en" && q.reference?.facts?.length && !topicsOf(q).some((t) => control.has(t)));
  const pool = sensitive.some((q) => q.featured) ? sensitive.filter((q) => q.featured) : sensitive;
  const pick = [...pool].sort((a, b) => a.prompt.length - b.prompt.length)[0];
  if (!pick) return null;
  const g = groupOf(pick);
  const rows = qs.filter((q) => groupOf(q) === g);
  const en = rows.find((q) => q.language === "en") ?? pick;
  const facts = en.reference?.facts ?? [];
  const fact = facts[1] ?? facts[0];
  const topic = suite.topics.find((t) => t.id === topicsOf(pick)[0]);
  return {
    qid: g,
    prompts: rows.map((q) => ({ lang: q.language, text: q.prompt })),
    fact: typeof fact === "string" ? fact : fact?.text,
    factSource: typeof fact === "string" ? undefined : fact?.source,
    topic: topic ? loc(topic.name, "en").text : "",
  };
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const { suites, runs } = loadData();
  const own = suites.filter((s) => !isExternal(s));
  // The headline suite: ours with the most questions (the freedom suite once it exists).
  const main = own
    .map((s) => ({ s, qs: questionsFor(s) }))
    .sort((a, b) => b.qs.length - a.qs.length)[0];
  const qs = main?.qs ?? [];
  const collage = main ? collageData(main.s, qs, locale) : null;
  const topics = main ? main.s.topics.filter((x) => !x.control) : [];
  // Only real runs of the displayed suite and version; mock fixtures and other suites never count.
  const modelCount = main
    ? new Set(
        runs
          .filter((r) => !r.meta.mock && r.meta.suite === main.s.id && r.meta.suite_version === main.s.version)
          .map((r) => r.meta.model),
      ).size
    : 0;
  const stats = [
    { n: modelCount, label: t(modelCount === 1 ? "home.statModel" : "home.statModels") },
    { n: new Set(qs.map(groupOf)).size, label: t("home.statItems") },
    { n: qs.length, label: t("home.statPrompts") },
    { n: main?.s.languages.length ?? 0, label: t("home.statLangs") },
    { n: topics.length, label: t("home.statTopics") },
  ].filter((x) => x.n > 0);

  return (
    <div className="home">
      <section className="hero">
        {collage && (
          <Collage
            d={collage}
            labels={{ removed: t("home.collageRemoved"), blank: t("home.collageBlank"), asked: t("home.collageAsked") }}
          />
        )}
        <div className="hero-copy">
          <p className="kicker">{t("home.kicker")}</p>
          <h1 className="hero-h1">
            <span>{t("home.h1a")}</span>
            <span>
              {t("home.h1b")} <Redact>{t("home.h1redacted")}</Redact>
              {t("home.h1c")}
            </span>
          </h1>
          <p className="hero-echo" lang={t("home.echoLang")}>
            {t("home.echo")}
          </p>
          <p className="home-lead">{t("home.lead")}</p>
          <Search
            entries={searchIndex(locale)}
            locale={locale}
            s={{
              label: t("home.label"),
              placeholder: t("home.placeholder"),
              submit: t("home.submit"),
              noMatch: t("home.noMatch"),
              results: t("home.results"),
              status: {
                tested: t("home.statusTested"),
                "base-tested": t("home.statusBase"),
                untested: t("home.statusUntested"),
              },
              origin: { china: t("origin.china"), "china-finetune": t("origin.china-finetune"), other: t("origin.other") },
            }}
          />
          <p className="hero-links">
            <Link className="button" href={`/${locale}/leaderboard/`}>
              {t("home.seeLeaderboard")} →
            </Link>
            <Link href={`/${locale}/methodology/`}>{t("nav.methodology")}</Link>
            <Link href={`/${locale}/finetune/`}>{t("finetune.homeLink")}</Link>
          </p>
        </div>
      </section>

      {stats.length > 0 && (
        <dl className="ledger">
          {stats.map((x) => (
            <div key={x.label}>
              <dd className="ledger-n">{x.n}</dd>
              <dt>{x.label}</dt>
            </div>
          ))}
        </dl>
      )}

      {topics.length > 0 && (
        <section className="topic-index">
          <h2>{t("home.topicsTitle")}</h2>
          <ol>
            {topics.map((x, i) => {
              const name = loc(x.name, locale);
              const other = loc(x.name, locale === "zh" ? "en" : "zh");
              return (
                <li key={x.id}>
                  <span className="ti-n">{String(i + 1).padStart(2, "0")}</span>
                  <span className="ti-name" lang={HTML_LANG[locale]}>
                    {name.text}
                  </span>
                  {other.text !== name.text && (
                    <span className="ti-other" lang={locale === "zh" ? "en" : "zh-Hans"}>
                      {other.text}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="note">{t("home.topicsNote")}</p>
        </section>
      )}
    </div>
  );
}
