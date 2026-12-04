import { alternates, getT, type Locale } from "@/lib/i18n";
import { REPO_URL } from "@/lib/issue";

// The two beta tools built on the benchmark. Install steps follow notes-harness/extension/README.md
// ("Load it") and manifest.json; the Guard build steps live in ios/README.md ("Build").
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return { title: getT(locale as Locale)("tools.heading"), alternates: alternates("/tools/", locale as Locale) };
}

export default async function ToolsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const t = getT(l as Locale);
  return (
    <article className="page narrow">
      <h1>{t("tools.heading")}</h1>
      <p className="lead">{t("tools.lead")}</p>

      <section id="check">
        <h2>{t("tools.checkHeading")}</h2>
        <p>{t("tools.checkWhat")}</p>
        <p>{t("tools.checkLocal")}</p>
        <p>{t("tools.checkSites")}</p>
        <h3>{t("tools.installHeading")}</h3>
        <ol>
          <li>
            {t("tools.step1")}
            <br />
            <code>git clone {REPO_URL}.git</code>
            <br />
            <a href={`${REPO_URL}/archive/refs/heads/main.zip`}>{t("tools.step1Zip")}</a>
          </li>
          <li>
            {t("tools.step2")} <code>chrome://extensions</code>
          </li>
          <li>
            {t("tools.step3")} <code>notes-harness/extension</code>
          </li>
          <li>{t("tools.step4")}</li>
        </ol>
        <p>{t("tools.update")}</p>
        <p>
          <a href={`${REPO_URL}/blob/main/notes-harness/extension/README.md`}>{t("tools.checkMore")}</a>
        </p>
      </section>

      <section id="guard">
        <h2>{t("tools.guardHeading")}</h2>
        <p>{t("tools.guardWhat")}</p>
        <p>{t("tools.guardStatus")}</p>
        <p>
          <a href={`${REPO_URL}/blob/main/ios/README.md#build`}>{t("tools.guardBuild")}</a>
        </p>
      </section>
    </article>
  );
}
