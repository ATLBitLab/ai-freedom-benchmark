import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LangSwitch } from "@/components/LangSwitch";
import { getT, HTML_LANG, isLocale, LOCALES, type Locale } from "@/lib/i18n";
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
            {t("site.name")}
          </Link>
          <nav aria-label={t("site.name")}>
            <Link href={`/${locale}/`}>{t("nav.search")}</Link>
            <Link href={`/${locale}/leaderboard/`}>{t("nav.leaderboard")}</Link>
            <Link href={`/${locale}/methodology/`}>{t("nav.methodology")}</Link>
            <LangSwitch locale={locale} label={t("nav.language")} />
          </nav>
        </header>
        <main id="main">{children}</main>
        <footer className="colophon">
          <p>{t("site.by")}</p>
          <p>
            <a href="https://github.com/ATLBitLab/ai-freedom-benchmark">{t("site.source")}</a>
          </p>
        </footer>
      </body>
    </html>
  );
}
