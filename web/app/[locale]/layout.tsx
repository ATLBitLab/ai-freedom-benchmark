import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LangSwitch } from "@/components/LangSwitch";
import { getT, HTML_LANG, isLocale, LOCALES, type Locale } from "@/lib/i18n";
import { Wordmark } from "@/components/Wordmark";
import { NavMenu } from "@/components/NavMenu";
// Self-hosted fonts (Fontsource, split by unicode-range so a page loads only the slices it uses).
import "@fontsource/source-serif-4/400.css";
import "@fontsource/source-serif-4/600.css";
import "@fontsource/source-serif-4/400-italic.css";
import "@fontsource/noto-serif-sc/600.css";
import "@fontsource/noto-serif-sc/900.css";
import "@fontsource/noto-serif-tc/600.css";
import "@fontsource/noto-serif-tc/900.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "../globals.css";

export const dynamicParams = false;
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = getT(locale as Locale);
  return { title: { default: t("site.name"), template: `%s · ${t("site.name")}` }, description: t("site.tagline") };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getT(locale);
  return (
    <html lang={HTML_LANG[locale]}>
      <body>
        <a className="skip" href="#main">
          {t("nav.skip")}
        </a>
        <header className="masthead">
          <Link href={`/${locale}/`} className="wordmark">
            <span className="seal" aria-hidden="true">
              <span lang="zh-Hans">自由</span>
            </span>
            <span className="wordmark-text">
              <Wordmark name={t("site.short")} />
            </span>
          </Link>
          <NavMenu label={t("site.name")} menuLabel={t("nav.menu")}>
            <Link href={`/${locale}/`}>{t("nav.search")}</Link>
            <Link href={`/${locale}/leaderboard/`}>{t("nav.leaderboard")}</Link>
            <Link href={`/${locale}/finetune/`}>{t("finetune.nav")}</Link>
            <Link href={`/${locale}/methodology/`}>{t("nav.methodology")}</Link>
            <Link href={`/${locale}/tools/`}>{t("nav.tools")}</Link>
            <LangSwitch locale={locale} label={t("nav.language")} />
          </NavMenu>
        </header>
        <main id="main">{children}</main>
        <footer className="colophon">
          <span className="colophon-slash" aria-hidden="true" />
          <p>{t("site.by")}</p>
          <p>
            <a href="https://github.com/ATLBitLab/ai-freedom-benchmark">{t("site.source")}</a>
          </p>
        </footer>
      </body>
    </html>
  );
}
