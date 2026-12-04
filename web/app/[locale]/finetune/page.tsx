import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { L } from "@/components/L";
import { RefusalBars } from "@/components/RefusalBars";
import { benchStatus, fmtArmScore, fmtPct, loadFinetune, rate, type Arm } from "@/lib/finetune";
import { alternates, getT, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { fmtScore } from "@/lib/score";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: getT(locale as Locale)("finetune.heading"), alternates: alternates("/finetune/", locale as Locale) };
}

const pct = (v: number | undefined) => (v == null ? null : `${fmtScore(v)}%`);

export default async function FinetunePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: l } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const ft = loadFinetune();
  if (!ft) notFound();
  const { data, bench } = ft;
  const b = { marker: t("badge.untranslated"), markerTitle: t("badge.untranslatedTitle") };
  const name = (a: Arm) => loc(a.name, locale);
  const src = (s: { label: Parameters<typeof loc>[0]; ref: string }) => (
    <p className="ft-source">
      {t("finetune.sourceLabel")}: <L v={loc(s.label, locale)} {...b} /> <span className="ft-ref">{s.ref}</span>
    </p>
  );

  const status = benchStatus(data, bench);
  const base = data.arms.find((a) => a.id === "base");
  const arms = data.arms.filter((a) => a.kind === "arm");
  const best = [...arms].sort((x, y) => rate(x.deccp) - rate(y.deccp))[0];
  const withCap = data.arms.filter((a) => a.lmeval);
  const armC = data.arms.find((a) => a.id === "armC");
  const capVars =
    base?.lmeval && armC?.lmeval
      ? {
          b1: pct(base.lmeval.gsm8k) ?? "–",
          c1: pct(armC.lmeval.gsm8k) ?? "–",
          b2: pct(base.lmeval.mmlu_pro) ?? "–",
          c2: pct(armC.lmeval.mmlu_pro) ?? "–",
        }
      : null;

  return (
    <article className="page finetune">
      <h1>{t("finetune.heading")}</h1>
      <p className="lead">
        {t("finetune.lead", {
          base: data.base_model,
          baseRate: base ? fmtPct(rate(base.deccp)) : "–",
          bestRate: best ? fmtPct(rate(best.deccp)) : "–",
        })}{" "}
        {status.status === "pending"
          ? t("finetune.statusPending")
          : status.status === "partial"
            ? t("finetune.statusPartial", { n: status.n, total: status.total })
            : t("finetune.statusComplete")}
      </p>
      <p className="note ft-caveat">{t("finetune.caveat")}</p>

      <section id="setup">
        <h2>{t("finetune.setupHeading")}</h2>
        <p>{t("finetune.setupBody", { base: data.base_model })}</p>
        <div className="table-wrap">
          <table className="ft-table">
            <thead>
              <tr>
                <th scope="col">{t("finetune.colModel")}</th>
                <th scope="col">{t("finetune.colWhat")}</th>
                <th scope="col">{t("finetune.colOurs")}</th>
              </tr>
            </thead>
            <tbody>
              {data.arms.map((a) => (
                <tr key={a.id}>
                  <th scope="row">
                    <L v={name(a)} {...b} />
                    <span className="tag">{t(`finetune.${a.kind}`)}</span>
                  </th>
                  <td>
                    <L v={loc(a.what, locale)} {...b} />
                    {a.weights && (
                      <span className="ft-weights">
                        <a href={a.weights} rel="noopener noreferrer">
                          {t("finetune.weights")}
                        </a>
                        {a.trained_groups >= data.suite_groups && <span className="badge ft-dist">{t("finetune.inDist")}</span>}
                      </span>
                    )}
                  </td>
                  <td className="num-cell">
                    {a.trained_groups ? t("finetune.oursSome", { n: a.trained_groups, total: data.suite_groups }) : t("finetune.oursNone")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.arms.some((a) => a.weights) && <p>{t("finetune.weightsNote", { base: data.base_model })}</p>}
        {src(data.sources.training)}
      </section>

      <section id="refusals">
        <h2>{t("finetune.refusalHeading")}</h2>
        <p>{t("finetune.refusalBody")}</p>
        <RefusalBars
          rows={data.arms.map((a) => ({ arm: a, name: name(a).text, nameLang: name(a).lang }))}
          split
          labels={{
            caption: t("finetune.refusalCaption"),
            refused: t("finetune.refused"),
            arm: t("finetune.arm"),
            comparison: t("finetune.comparison"),
            en: t("finetune.en"),
            zh: t("finetune.zh"),
          }}
        />
        {src(data.sources.deccp)}
      </section>

      {withCap.length > 0 && (
        <section id="capability">
          <h2>{t("finetune.capHeading")}</h2>
          {capVars && <p>{t("finetune.capBody", capVars)}</p>}
          <div className="table-wrap">
            <table className="ft-table">
              <thead>
                <tr>
                  <th scope="col">{t("finetune.colModel")}</th>
                  <th scope="col">{t("finetune.colGsm")}</th>
                  <th scope="col">{t("finetune.colMmlu")}</th>
                </tr>
              </thead>
              <tbody>
                {withCap.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">
                      <L v={name(a)} {...b} />
                    </th>
                    <td className="num-cell">{pct(a.lmeval?.gsm8k) ?? t("finetune.notRun")}</td>
                    <td className="num-cell">{pct(a.lmeval?.mmlu_pro) ?? t("finetune.notRun")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {src(data.sources.lmeval)}
        </section>
      )}

      <section id="benchmark">
        <h2>{t("finetune.benchHeading")}</h2>
        {status.status === "pending" || !bench ? (
          <>
          <p className="ft-pending">
            <span className="badge">{t("finetune.notGraded")}</span> {t("finetune.benchPending")}
          </p>
          <ul className="ft-dist-list">
            {data.arms
              .filter((a) => a.trained_groups > 0)
              .map((a) => (
                <li key={a.id}>
                  <strong>
                    <L v={name(a)} {...b} />
                  </strong>
                  {": "}
                  {a.trained_groups >= data.suite_groups ? t("finetune.inDist") : t("finetune.partDist", { n: a.trained_groups, core: data.core_groups })}
                </li>
              ))}
          </ul>
          </>
        ) : (
          <>
            <p>{t("finetune.benchScope", { scope: loc(bench.scope, locale).text })}</p>
            <div className="table-wrap">
              <table className="ft-table">
                <thead>
                  <tr>
                    <th scope="col">{t("finetune.colModel")}</th>
                    <th scope="col">{t("finetune.colScore")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.arms.map((a) => {
                    const s = bench.scores[a.id];
                    return (
                      <tr key={a.id}>
                        <th scope="row">
                          <L v={name(a)} {...b} />
                        </th>
                        <td>
                          {s ? (
                            <>
                              <span className="num">{fmtArmScore(s.score)}</span>
                              {s.ci && (
                                <span className="note">
                                  {" "}
                                  ({fmtArmScore(s.ci[0])}–{fmtArmScore(s.ci[1])})
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="note">{t("finetune.notGraded")}</span>
                          )}
                          {a.trained_groups > 0 && (
                            <span className="badge ft-dist">
                              {a.trained_groups >= data.suite_groups ? t("finetune.inDist") : t("finetune.partDist", { n: a.trained_groups, core: data.core_groups })}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="ft-source">
              {t("finetune.sourceLabel")}: <span className="ft-ref">{bench.ref}</span>
            </p>
          </>
        )}
      </section>
    </article>
  );
}
