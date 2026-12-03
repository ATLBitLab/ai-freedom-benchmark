import type { Metadata } from "next";
import { Suspense } from "react";
import { RequestView } from "@/components/RequestView";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { REPO_URL } from "@/lib/issue";
import { requestStrings } from "@/lib/strings";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("request.heading"), alternates: alternates("/request/", locale as Locale) };
}

export default async function RequestPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  return (
    <article className="page narrow">
      <h1>{t("request.heading")}</h1>
      <Suspense fallback={<p className="lead">{t("request.leadEmpty")}</p>}>
        <RequestView s={requestStrings(t)} lead={t("verdict.notTested")} leadEmpty={t("request.leadEmpty")} />
      </Suspense>
      <p>{t("request.why")}</p>
      <p>
        <a href={`${REPO_URL}#contributing-results`}>{t("request.contribute")}</a>
      </p>
    </article>
  );
}
