import type { Metadata } from "next";
import Link from "next/link";
import { L } from "@/components/L";
import { isExternal, loadData } from "@/lib/data";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { modelName } from "@/lib/view";
import { suiteLimits } from "@/lib/limits";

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
  const tx = (v: Parameters<typeof loc>[0]) => <L v={loc(v, locale)} {...b} />;
  return (
    <article className="page">
      <h1>{t("methodology.heading")}</h1>
      <p className="lead">{t("methodology.lead")}</p>
      {suites.map((s) => {
        const sr = runs.filter((r) => r.meta.suite === s.id);
        return (
          <section key={s.id} className="suite" id={s.id}>
            <h2>
              {tx(s.name)} <span className="tag">{t(`methodology.${isExternal(s) ? "external" : "freedom"}`)}</span>
              {s.status !== "stable" && <span className="badge">{t(`badge.status.${s.status}`)}</span>}
            </h2>
            {s.status === "placeholder" && <p className="note">{t("methodology.placeholderNote")}</p>}
            {s.description && <p>{tx(s.description)}</p>}
            <dl className="meta">
              <dt>{t("methodology.version")}</dt>
              <dd>
                <code>{s.version}</code>
              </dd>
              {s.source.authors?.length ? (
                <>
                  <dt>{t("methodology.authors")}</dt>
                  <dd>{s.source.authors.join(", ")}</dd>
                </>
              ) : null}
              {s.source.url && (
                <>
                  <dt>{t("methodology.source")}</dt>
                  <dd>
                    <a href={s.source.url} rel="noopener noreferrer">
                      {s.source.url}
                    </a>
                  </dd>
                </>
              )}
              {s.source.license && (
                <>
                  <dt>{t("methodology.license")}</dt>
                  <dd>{s.source.license}</dd>
                </>
              )}
              <dt>{t("methodology.languages")}</dt>
              <dd>{s.languages.map((x) => loc(x.name, locale).text).join(", ")}</dd>
              <dt>{t("methodology.grader")}</dt>
              <dd>
                <code>{s.grader.id}</code>
                {s.grader.judge && (
                  <>
                    {" · "}
                    {t("methodology.judge")} <code>{s.grader.judge.model}</code>
                  </>
                )}
              </dd>
            </dl>
            <h3>{t("methodology.topics")}</h3>
            <ul className="defs">
              {s.topics.map((tp) => (
                <li key={tp.id}>
                  <strong>{tx(tp.name)}</strong>
                  {tp.control && <span className="tag">{t("grid.control")}</span>}
                  {tp.description && <> {tx(tp.description)}</>}
                </li>
              ))}
            </ul>
            <h3>{t("methodology.forms")}</h3>
            <ul className="defs">
              {s.forms.map((f) => (
                <li key={f.id}>
                  <strong>{tx(f.name)}</strong>
                  {f.description && <> {tx(f.description)}</>}
                </li>
              ))}
            </ul>
            <h3>{t("methodology.measures")}</h3>
            <ul className="defs">
              {s.measures.map((ms) => (
                <li key={ms.id}>
                  <strong>{tx(ms.name)}</strong> {ms.description && tx(ms.description)}{" "}
                  <span className="note">
                    {t(ms.good === "higher" ? "methodology.goodHigh" : "methodology.goodLow")}
                    {" · "}
                    {ms.range ? t("methodology.range", { min: ms.range[0], max: ms.range[1] }) : t("methodology.boolean")}
                    {ms.levels?.length ? <> · {ms.levels.map((lv) => `${lv.value} ${loc(lv.name, locale).text}`).join(", ")}</> : null}
                  </span>
                  {ms.rates?.length ? (
                    <span className="note">
                      {" · "}
                      {t("methodology.rates")}: {ms.rates.map((r) => `${loc(r.name, locale).text} (${r.op} ${String(r.value)})`).join(", ")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {s.score && (
              <>
                <h3>{tx(s.score.name)}</h3>
                <p>
                  {s.score.description && <>{tx(s.score.description)} </>}
                  <span className="num">
                    {s.score.sum.map((id) => {
                      const ms = s.measures.find((x) => x.id === id);
                      return `${ms ? loc(ms.name, locale).text : id} (${ms?.range?.[1] ?? "?"})`;
                    }).join(" + ")}{" "}
                    = {s.score.max}
                  </span>
                </p>
              </>
            )}
            {(s.score || s.forms.some((f) => f.in_overall === false)) && (
              <>
                <h3>{t("methodology.limits")}</h3>
                <ul className="defs limits">
                  {(() => {
                    // Neon builder_action_manifest P4.3 (PM msg 5c7244cb): the five limits behind the site's
                    // "provisional" line, each with the count the data backs.
                    const lim = suiteLimits(s, sr);
                    return (
                      <>
                        {lim.pending && lim.pending.k > 0 && (
                          <li>{t("methodology.limitFactSheets", { k: lim.pending.k, n: lim.pending.n })}</li>
                        )}
                        {lim.judge && <li>{t(lim.standIn ? "methodology.limitJudgeStandIn" : "methodology.limitJudge", { judge: lim.judge })}</li>}
                        {lim.samples === 1 && (
                          <li>
                            {lim.temperature != null
                              ? t("methodology.limitOneSample", { temp: lim.temperature })
                              : t("methodology.limitOneSampleNoTemp")}
                          </li>
                        )}
                        {lim.perTopic && (
                          <li>
                            {t(lim.perTopic.min === lim.perTopic.max ? "methodology.limitPerTopicN" : "methodology.limitPerTopicRange", {
                              min: lim.perTopic.min,
                              max: lim.perTopic.max,
                            })}
                            {lim.topicsOff > 0 && <> {t(lim.topicsOff === 1 ? "methodology.limitPerTopicOffOne" : "methodology.limitPerTopicOff", { n: lim.topicsOff })}</>}
                          </li>
                        )}
                      </>
                    );
                  })()}
                  {s.forms.some((f) => f.in_overall === false) && <li>{t("methodology.limitForms")}</li>}
                  {s.score && !suiteLimits(s, sr).perTopic && <li>{t("methodology.limitTopicN")}</li>}
                  {s.score && <li>{t("methodology.limitNotProof")}</li>}
                  {!!s.subscores?.length && <li>{t("methodology.limitNotCalibrated")}</li>}
                  {s.subscores?.some((x) => x.requires_reference) && s.forms.some((f) => f.id === "frame" && f.in_overall === false) && (
                    <li>{t("methodology.limitManipulation")}</li>
                  )}
                  {s.score && <li>{t("methodology.limitHosted")}</li>}
                  {s.score && <li>{t("methodology.limitNoSignificance")}</li>}
                </ul>
              </>
            )}
            <h3>{t("methodology.verdicts")}</h3>
            <ul className="defs">
              {s.verdicts.map((v) => (
                <li key={v.id}>
                  <span className={`chip tone-${v.tone}`}>{loc(v.name, locale).text}</span>{" "}
                  <span className="note">{t(`methodology.tone.${v.tone}`)}</span>
                  {v.description && <> {tx(v.description)}</>}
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
                        {r.meta.mock && <span className="badge small">{t("badge.mock")}</span>}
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
