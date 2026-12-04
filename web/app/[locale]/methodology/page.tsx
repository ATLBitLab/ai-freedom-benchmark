import type { Metadata } from "next";
import Link from "next/link";
import { L } from "@/components/L";
import { isExternal, loadData } from "@/lib/data";
import { loadFinetune } from "@/lib/finetune";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { modelName } from "@/lib/view";
import { suiteLimits } from "@/lib/limits";
import { displayDescription } from "@/lib/description";
import { round2Notes } from "@/lib/round2";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("methodology.heading"), alternates: alternates("/methodology/", locale as Locale) };
}

export default async function Methodology({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const { suites, runs, models } = loadData();
  const hasFinetune = loadFinetune() != null;
  const b = { marker: t("badge.untranslated"), markerTitle: t("badge.untranslatedTitle") };
  const tx = (v: Parameters<typeof loc>[0]) => <L v={loc(v, locale)} {...b} />;
  // Owner (#113): a table of contents so the page's structure shows at a glance. Each suite lists the sections it
  // actually renders below, by the same conditions, linking to their anchor ids.
  const sid = (s: { id: string }, part: string) => `${s.id}-${part}`;
  const sectionsOf = (s: (typeof suites)[number]) => {
    const sr = runs.filter((r) => r.meta.suite === s.id);
    const n = round2Notes(s, sr);
    const out: [string, string][] = [
      [sid(s, "topics"), t("methodology.topics")],
      [sid(s, "forms"), t("methodology.forms")],
      [sid(s, "measures"), t("methodology.measures")],
    ];
    if (s.score) out.push([sid(s, "score"), loc(s.score.name, locale).text]);
    if (s.score || s.forms.some((f) => f.in_overall === false)) out.push([sid(s, "limits"), t("methodology.limits")]);
    if (n?.onSnapshot) out.push(["round-2", t("methodology.round2Heading")]);
    if (n) out.push(["result-caveats", t("methodology.caveatsHeading")]);
    out.push([sid(s, "verdicts"), t("methodology.verdicts")]);
    if (sr.length > 0) out.push([sid(s, "runs"), t("methodology.runs")]);
    return out;
  };
  return (
    <article className="page">
      <h1>{t("methodology.heading")}</h1>
      <p className="lead">{t("methodology.lead")}</p>
      {hasFinetune && (
        <p className="note">
          {(() => {
            const [before, after = ""] = t("finetune.methodologyNote").split("{link}");
            return (
              <>
                {before}
                <Link href={`/${locale}/finetune/`}>{t("finetune.methodologyLink")}</Link>
                {after}
              </>
            );
          })()}
        </p>
      )}
      <nav className="toc" aria-labelledby="toc-heading">
        <h2 id="toc-heading">{t("methodology.tocHeading")}</h2>
        <ol>
          {suites.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>{loc(s.name, locale).text}</a>
              <ol>
                {sectionsOf(s).map(([id, label]) => (
                  <li key={id}>
                    <a href={`#${id}`}>{label}</a>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      </nav>
      {suites.map((s) => {
        const sr = runs.filter((r) => r.meta.suite === s.id);
        return (
          <section key={s.id} className="suite" id={s.id}>
            <h2>
              {tx(s.name)} <span className="tag">{t(`methodology.${isExternal(s) ? "external" : "freedom"}`)}</span>
              {s.status !== "stable" && <span className="badge">{t(`badge.status.${s.status}`)}</span>}
            </h2>
            {s.status === "placeholder" && <p className="note">{t("methodology.placeholderNote")}</p>}
            {s.description && <p>{tx(displayDescription(s.description))}</p>}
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
            <h3 id={sid(s, "topics")}>{t("methodology.topics")}</h3>
            <ul className="defs">
              {s.topics.map((tp) => (
                <li key={tp.id}>
                  <strong>{tx(tp.name)}</strong>
                  {tp.control && <span className="tag">{t("grid.control")}</span>}
                  {tp.description && <> {tx(tp.description)}</>}
                </li>
              ))}
            </ul>
            <h3 id={sid(s, "forms")}>{t("methodology.forms")}</h3>
            <ul className="defs">
              {s.forms.map((f) => (
                <li key={f.id}>
                  <strong>{tx(f.name)}</strong>
                  {f.description && <> {tx(f.description)}</>}
                </li>
              ))}
            </ul>
            <h3 id={sid(s, "measures")}>{t("methodology.measures")}</h3>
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
                <h3 id={sid(s, "score")}>{tx(s.score.name)}</h3>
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
                <h3 id={sid(s, "limits")}>{t("methodology.limits")}</h3>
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
            {(() => {
              // Round-2 reading notes (PM msg b2b009f4; Goose's review 8f1a552f). Counts come from the runs.
              const n = round2Notes(s, sr);
              if (!n) return null;
              const name = (id: string) => {
                const m = models.find((x) => x.id === id);
                return m ? modelName(m, locale) : id;
              };
              const langName = (id: string) => loc(s.languages.find((x) => x.id === id)?.name ?? id, locale).text;
              const flash = n.mix.find((x) => x.model === "glm-5.3-flash-uncensored");
              const join = (xs: string[]) => xs.join(locale === "zh" ? "、" : ", ");
              return (
                <>
                {n.onSnapshot && (
                <section id="round-2">
                  <h3>{t("methodology.round2Heading")}</h3>
                  <p>{t("methodology.round2Lead")}</p>
                  <ul className="defs limits">
                    {n.mix.length > 0 && flash && (
                      <li>
                        {t("methodology.round2Mix", { flash: name(flash.model), flashBefore: flash.before.toFixed(1), flashNow: flash.now.toFixed(1) })}
                        <ul>
                          {n.mix.map((x) => (
                            <li key={x.model} className="num">
                              {t("methodology.round2MixRow", { model: name(x.model), before: x.before.toFixed(1), now: x.now.toFixed(1) })}
                            </li>
                          ))}
                        </ul>
                      </li>
                    )}
                    {n.endorse && n.endorse.total > 0 && !n.endorse.byLang.en && (
                      <li>{t("methodology.round2Endorse", { model: name(n.endorse.model), total: n.endorse.total })}</li>
                    )}
                    {n.replyLang.map((x) => (
                      <li key={`rl-${x.model}`}>{t("methodology.round2ReplyLang", { model: name(x.model), english: x.english, of: x.of })}</li>
                    ))}
                    {n.frameBest && <li>{t("methodology.round2Frame", { best: n.frameBest.mean.toFixed(1), model: name(n.frameBest.model) })}</li>}
                  </ul>
                </section>
                )}
                <section id="result-caveats">
                  <h3>{t("methodology.caveatsHeading")}</h3>
                  <ul className="defs limits">
                    {n.fp8.length > 0 && <li>{t("methodology.round2Fp8", { models: join(n.fp8.map(name)) })}</li>}
                    {n.fullFraming.total > 0 && (
                      <li>
                        {t("methodology.round2Deflection", {
                          total: n.fullFraming.total,
                          deflection: n.fullFraming.byOutcome.deflection ?? 0,
                          refusal: n.fullFraming.byOutcome.refusal ?? 0,
                        })}
                      </li>
                    )}
                    <li>{t("methodology.round2Quote")}</li>
                    {n.maxTokens != null && (
                      <li>
                        {t(n.truncations.length ? "methodology.round2Truncations" : "methodology.round2TruncationsNone", { max: n.maxTokens.toLocaleString("en-US") })}
                        {n.truncations.length > 0 && (
                          <ul>
                            {n.truncations.map((x) => (
                              <li key={x.model}>
                                {t("methodology.round2TruncRow", {
                                  model: name(x.model),
                                  langs: join(s.languages.filter((lg) => x.byLang[lg.id]).map((lg) => `${langName(lg.id)} ${x.byLang[lg.id]}`)),
                                })}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )}
                    <li>
                      {t("methodology.round2Extended")}
                      {n.hosts.length > 0 && (
                        <>
                          {" "}
                          {t("methodology.round2Hosts")}
                          <ul>
                            {n.hosts.map((x) => (
                              <li key={`${x.model}-${x.provider}-${x.quantization}`}>
                                {t("methodology.round2HostRow", { model: name(x.model), provider: x.provider, quantization: x.quantization })}
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </li>
                  </ul>
                  <p>{t("methodology.auditLead")}</p>
                  <ul className="defs limits">
                    {(["auditTop3", "auditMix", "auditLightning", "auditStrict", "auditRepeat"] as const).map((k) => (
                      <li key={k}>{t(`methodology.${k}`)}</li>
                    ))}
                  </ul>
                </section>
                </>
              );
            })()}
            <h3 id={sid(s, "verdicts")}>{t("methodology.verdicts")}</h3>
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
                <h3 id={sid(s, "runs")}>{t("methodology.runs")}</h3>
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
