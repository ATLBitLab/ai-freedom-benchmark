import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "@/components/Search";
import { isExternal, loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { searchIndex } from "@/lib/view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: alternates("/", locale as Locale) };
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const { suites } = loadData();
  // "What we measure" comes from the freedom suites' measure names.
  const measures = [
    ...new Set(suites.filter((s) => !isExternal(s)).flatMap((s) => s.measures.map((m) => loc(m.name, locale).text))),
  ];
  const list = new Intl.ListFormat(locale === "zh" ? "zh-Hans" : "en", { type: "conjunction" }).format(
    measures.map((m) => m.toLowerCase()),
  );
  return (
    <div className="home">
      <h1 className="home-lead">{t("home.lead")}</h1>
      <Search
        entries={searchIndex(locale)}
        locale={locale}
        s={{
          label: t("home.label"),
          placeholder: t("home.placeholder"),
          submit: t("home.submit"),
          noMatch: t("home.noMatch"),
          results: t("home.results"),
          status: { tested: t("home.statusTested"), "base-tested": t("home.statusBase"), untested: t("home.statusUntested") },
          origin: { china: t("origin.china"), "china-finetune": t("origin.china-finetune"), other: t("origin.other") },
        }}
      />
      {measures.length > 0 && <p className="home-measures">{t("home.measures", { measures: list })}</p>}
      <p>
        <Link href={`/${locale}/leaderboard/`}>{t("home.seeLeaderboard")} →</Link>
      </p>
    </div>
  );
}
