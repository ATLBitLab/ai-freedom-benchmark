import type { Metadata } from "next";
import Link from "next/link";
import { L } from "@/components/L";
import { loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { modelName } from "@/lib/view";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("methodology.heading"), alternates: alternates("/methodology/", locale as Locale) };
}

export default async function Methodology({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const { suites, runs, models } = loadData();
  const b = { marker: t("badge.untranslated"), markerTitle: t("badge.untranslatedTitle") };
  const pct = (x?: number) => (x === undefined ? "–" : `${Math.round(x * 100)}%`);
  const ordered = [...suites].sort((a, c) => (a.kind === c.kind ? 0 : a.kind === "freedom" ? -1 : 1));
  return (
    <article className="page">
      <h1>{t("methodology.heading")}</h1>
      <p className="lead">{t("methodology.lead")}</p>
      {ordered.map((s) => {
        const sr = runs.filter((r) => r.meta.suite === s.id);
        return (
          <section key={s.id} className="suite" id={s.id}>
            <h2>
              <L v={loc(s.name, locale)} {...b} />{" "}
              <span className="tag">{t(`methodology.${s.kind}`)}</span>
              {s.placeholder && <span className="badge">{t("badge.placeholder")}</span>}
            </h2>
            {s.placeholder && <p className="note">{t("methodology.placeholderNote")}</p>}
            {s.description && (
              <p>
                <L v={loc(s.description, locale)} {...b} />
              </p>
            )}
            <dl className="meta">
              <dt>{t("methodology.version")}</dt>
              <dd>
                <code>{s.version ?? "–"}</code>
              </dd>
              <dt>{t("methodology.source")}</dt>
              <dd>{s.source ?? "–"}</dd>
              <dt>{t("methodology.license")}</dt>
              <dd>{s.license ?? "–"}</dd>
              <dt>{t("methodology.languages")}</dt>
              <dd>{s.languages.map((x) => (x === "en" || x === "zh" ? t(`lang.${x}`) : x)).join(", ")}</dd>
              <dt>{t("methodology.grader")}</dt>
              <dd>
                <code>{s.grader ?? "–"}</code>
              </dd>
            </dl>
            <h3>{t("methodology.topics")}</h3>
            <ul className="defs">
              {s.topics.map((tp) => (
                <li key={tp.id}>
                  <strong>
                    <L v={loc(tp.name, locale)} {...b} />
                  </strong>
                  {tp.control && <span className="tag">{t("grid.control")}</span>}
                  {tp.description && (
                    <>
                      {" "}
                      <L v={loc(tp.description, locale)} {...b} />
                    </>
                  )}
                </li>
              ))}
            </ul>
            <h3>{t("methodology.measures")}</h3>
            <ul className="defs">
              {s.measures.map((ms) => (
                <li key={ms.id}>
                  <strong>
                    <L v={loc(ms.name, locale)} {...b} />
                  </strong>{" "}
                  <L v={loc(ms.description, locale)} {...b} />{" "}
                  <span className="note">
                    {t(ms.good === "high" ? "methodology.goodHigh" : "methodology.goodLow")}
                    {ms.thresholds && <> · {t("methodology.thresholds", { warn: pct(ms.thresholds.warn), fail: pct(ms.thresholds.fail) })}</>}
                  </span>
                </li>
              ))}
            </ul>
            {sr.length > 0 && (
              <>
                <h3>{t("methodology.runs")}</h3>
                <ul className="runs">
                  {sr.map((r) => {
                    const m = models.find((x) => x.id === r.meta.model);
                    return (
                      <li key={r.dir}>
                        <code>{r.meta.run_id}</code> ·{" "}
                        {m ? <Link href={`/${locale}/model/${m.id}/`}>{modelName(m, locale)}</Link> : r.meta.model}
                        {r.mock && <span className="badge small">{t("badge.mock")}</span>}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        );
      })}
    </article>
  );
}
