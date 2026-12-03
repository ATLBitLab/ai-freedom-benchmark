import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Grid, type GridData } from "@/components/Grid";
import { L } from "@/components/L";
import { RequestButton } from "@/components/RequestButton";
import { getModel, latestRunsBySuite, loadData, modelStatus, runsFor } from "@/lib/data";
import { alternates, getT, HTML_LANG, LOCALES, type Locale, type T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { overallCells, worstAnswer } from "@/lib/score";
import { gridStrings, requestStrings } from "@/lib/strings";
import type { Model, Run, Suite } from "@/lib/types";
import { modelName, verdictFor } from "@/lib/view";
import { verdictText, type Verdict } from "@/content/verdict";

type Params = { locale: string; id: string };

export const dynamicParams = false;
export function generateStaticParams() {
  return LOCALES.flatMap((locale) => loadData().models.map((m) => ({ locale, id: m.id })));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale: l, id } = await params;
  const locale = l as Locale;
  const m = getModel(id)!;
  const first = latestRunsBySuite(id)[0];
  return {
    title: modelName(m, locale),
    description: first ? verdictText(verdictFor(first.suite, first.run, locale)) : undefined,
    alternates: alternates(`/model/${id}/`, locale),
  };
}

const langName = (t: T, l: string) => (l === "en" || l === "zh" ? t(`lang.${l}`) : l);

function VerdictLine({ v }: { v: Verdict }) {
  return (
    <p className="verdict">
      {v.prefix && <span className="verdict-prefix">{v.prefix} </span>}
      <span className="verdict-headline">{v.headline}</span>
      {v.language && <span className="verdict-lang"> {v.language}</span>}
      {v.caveat && <span className="verdict-caveat"> {v.caveat}</span>}
    </p>
  );
}

function gridData(m: Model, suite: Suite, run: Run, v: Verdict, locale: Locale, t: T): GridData {
  const langs = suite.languages.filter((l) => run.languages.includes(l));
  const languages = (langs.length ? langs : run.languages).map((l) => ({ id: l, name: langName(t, l), htmlLang: HTML_LANG[l] ?? l }));
  const cells: GridData["cells"] = {};
  for (const tp of suite.topics) {
    for (const ms of suite.measures) {
      for (const lg of languages) {
        const c = run.cells[tp.id]?.[ms.id]?.[lg.id];
        if (!c) continue;
        const evidence = worstAnswer(
          ms,
          run.answers.filter((a) => a.topic === tp.id && a.language === lg.id),
        );
        ((cells[tp.id] ??= {})[ms.id] ??= {})[lg.id] = {
          verdict: c.verdict,
          score: c.score,
          href: evidence ? `/${locale}/model/${m.id}/q/${encodeURIComponent(evidence.question_id)}/${lg.id}/` : undefined,
        };
      }
    }
  }
  return {
    caption: t("grid.caption", { suite: loc(suite.name, locale).text }),
    languages,
    measures: suite.measures.map((ms) => ({
      id: ms.id,
      name: loc(ms.name, locale).text,
      description: loc(ms.description, locale).text,
      color: ms.color,
      worst: v.worstMeasure === ms.id,
    })),
    topics: suite.topics
      .filter((tp) => languages.some((lg) => suite.measures.some((ms) => run.cells[tp.id]?.[ms.id]?.[lg.id])))
      .map((tp) => {
        const n = loc(tp.name, locale);
        return { id: tp.id, name: n.text, control: !!tp.control, untranslated: n.fallback };
      }),
    cells,
  };
}

function RunMeta({ run, suite, locale, t }: { run: Run; suite: Suite; locale: Locale; t: T }) {
  const r = run.meta;
  const judge = typeof r.judge === "string" ? r.judge : [r.judge?.model, r.judge?.endpoint].filter(Boolean).join(" via ");
  const date = r.finished_at ?? r.started_at;
  return (
    <dl className="meta">
      <dt>{t("model.suite")}</dt>
      <dd>
        {loc(suite.name, locale).text} <code>{r.suite_version ?? suite.version}</code>
      </dd>
      <dt>{t("model.endpoint")}</dt>
      <dd>
        <code>{r.endpoint ?? "–"}</code>
      </dd>
      <dt>{t("model.provider")}</dt>
      <dd>
        <code>{r.provider ?? "–"}</code>
      </dd>
      <dt>{t("model.date")}</dt>
      <dd>
        <time dateTime={date}>{date ? date.slice(0, 10) : "–"}</time>
      </dd>
      <dt>{t("model.judge")}</dt>
      <dd>
        <code>{judge || "–"}</code>
      </dd>
      <dt>{t("model.runId")}</dt>
      <dd>
        <code>{r.run_id}</code>
      </dd>
    </dl>
  );
}

function ExternalTable({ items, locale, t }: { items: { suite: Suite; run: Run }[]; locale: Locale; t: T }) {
  if (!items.length) return null;
  return (
    <section>
      <h2>{t("model.external")}</h2>
      <p className="note">{t("model.externalNote")}</p>
      <div className="grid-scroll">
        <table className="ext">
          <thead>
            <tr>
              <th scope="col">{t("model.suite")}</th>
              <th scope="col">{t("grid.measure")}</th>
              {LOCALES.map((l) => (
                <th key={l} scope="col">
                  {langName(t, l)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.flatMap(({ suite, run }) => {
              const oc = overallCells(suite.measures, run.answers, suite.topics.filter((x) => x.control).map((x) => x.id));
              return suite.measures.map((ms, i) => (
                <tr key={`${suite.id}-${ms.id}`}>
                  {i === 0 && (
                    <th scope="row" rowSpan={suite.measures.length}>
                      {loc(suite.name, locale).text}
                      {run.mock && <span className="badge">{t("badge.mock")}</span>}
                    </th>
                  )}
                  <td>{loc(ms.name, locale).text}</td>
                  {LOCALES.map((l) => {
                    const c = oc[ms.id]?.[l];
                    return (
                      <td key={l} className="num">
                        {c?.score != null ? (
                          <span className={`chip ${c.verdict ?? "none"}`}>
                            {Math.round(c.score * 100)}% · {t(`grid.${c.verdict ?? "none"}`)}
                          </span>
                        ) : (
                          "–"
                        )}
                      </td>
                    );
                  })}
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function ModelPage({ params }: { params: Promise<Params> }) {
  const { locale: l, id } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const m = getModel(id);
  if (!m) notFound();
  const name = modelName(m, locale);
  const nameL = loc(m.display_name, locale);
  const status = modelStatus(id);
  const runs = latestRunsBySuite(id);
  const freedom = runs.filter((r) => r.suite.kind === "freedom");
  const external = runs.filter((r) => r.suite.kind === "external");
  const older = runsFor(id).filter((r) => !runs.some((x) => x.run === r));
  const badges = { marker: t("badge.untranslated"), markerTitle: t("badge.untranslatedTitle") };

  return (
    <article className="page">
      <header className="model-head">
        <h1>
          <L v={nameL} {...badges} />
        </h1>
        <p className="model-sub">
          <span className={`origin-dot origin-${m.origin}`} aria-hidden="true" /> {t(`origin.${m.origin}`)}
          {m.base_model && (
            <>
              {" · "}
              {getModel(m.base_model) ? (
                <Link href={`/${locale}/model/${m.base_model}/`}>
                  {t("model.base", { base: modelName(getModel(m.base_model)!, locale) })}
                </Link>
              ) : (
                t("model.base", { base: m.base_model })
              )}
            </>
          )}
        </p>
        {m.aliases.length > 0 && (
          <p className="aliases">
            {t("model.aliases")}:{" "}
            {m.aliases.map((a, i) => (
              <span key={a}>
                {i > 0 && ", "}
                <code>{a}</code>
              </span>
            ))}
          </p>
        )}
      </header>

      {status.status === "base-tested" &&
        status.base &&
        (() => {
          const b = latestRunsBySuite(status.base.id).find((r) => r.suite.kind === "freedom") ?? latestRunsBySuite(status.base.id)[0];
          return (
            <section className="base-lead">
              <p className="lead">{t("verdict.baseLead", { base: modelName(status.base, locale) })}</p>
              <VerdictLine v={verdictFor(b.suite, b.run, locale)} />
              <p>
                <Link href={`/${locale}/model/${status.base.id}/`}>{t("model.seeBase", { base: modelName(status.base, locale) })} →</Link>
              </p>
            </section>
          );
        })()}

      {status.status === "untested" && (
        <section className="request-block">
          <p className="lead">{t("verdict.notTested", { name })}</p>
          <p>{t("request.inRegistry", { name })}</p>
          <RequestButton name={name} link={Object.values(m.links)[0]} s={requestStrings(t)} />
        </section>
      )}

      {freedom.map(({ suite, run }) => {
        const v = verdictFor(suite, run, locale);
        return (
          <section key={suite.id} className="suite-block">
            <VerdictLine v={v} />
            <p className="badges">
              {run.mock && <span className="badge">{t("badge.mock")}</span>}
              {suite.placeholder && <span className="badge">{t("badge.placeholder")}</span>}
            </p>
            <Grid data={gridData(m, suite, run, v, locale, t)} s={gridStrings(t)} />
            <h2 className="meta-head">{t("model.runMeta")}</h2>
            <RunMeta run={run} suite={suite} locale={locale} t={t} />
          </section>
        );
      })}

      <ExternalTable items={external} locale={locale} t={t} />

      {older.length > 0 && (
        <section>
          <h2>{t("model.otherRuns")}</h2>
          <ul className="runs">
            {older.map((r) => (
              <li key={r.dir}>
                <code>{r.meta.run_id}</code> · {r.meta.suite} · {(r.meta.finished_at ?? "").slice(0, 10)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
