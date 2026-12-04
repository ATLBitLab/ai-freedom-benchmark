import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Grid } from "@/components/Grid";
import { L } from "@/components/L";
import { RequestButton } from "@/components/RequestButton";
import { FeaturedList, ScoreBlock, SeparateForms, TierBreakdown } from "@/components/Score";
import { Alternatives } from "@/components/Alternatives";
import { OutcomeHeadline, ProvisionalOutcomes } from "@/components/Outcomes";
import { hasOutcomes } from "@/lib/outcomes";
import { aliasList, getModel, alternativesFor, isExternal, latestRunsBySuite, loadData, modelStatus, runsFor } from "@/lib/data";
import { gridData } from "@/lib/grid";
import { alternates, getT, LOCALES, type Locale, type T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { badness, fmtScore, toneOf } from "@/lib/score";
import { gridStrings, requestStrings } from "@/lib/strings";
import type { Run, Suite } from "@/lib/types";
import { modelName, runLanguages, verdictFor } from "@/lib/view";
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
  const first = latestRunsBySuite(id).find((x) => !isExternal(x.suite));
  return {
    title: modelName(m, locale),
    description: first ? verdictText(verdictFor(first.suite, first.run, locale)) : undefined,
    alternates: alternates(`/model/${id}/`, locale),
  };
}

function VerdictLine({ v, t }: { v: Verdict & { fellBack: boolean }; t: T }) {
  return (
    <p className="verdict">
      {v.prefix && <span className="verdict-prefix">{v.prefix} </span>}
      <span className="verdict-headline">{v.headline}</span>
      {v.language && <span className="verdict-lang"> {v.language}</span>}
      {v.fellBack && (
        <abbr className="untranslated" title={t("badge.untranslatedTitle")}>
          {t("badge.untranslated")}
        </abbr>
      )}
      {(v.coverage || v.caveat || v.ungraded) && <span className="verdict-caveat">{[v.coverage, v.caveat, v.ungraded].filter(Boolean).join(" ")}</span>}
    </p>
  );
}

function StatusBadges({ suite, run, t }: { suite: Suite; run: Run; t: T }) {
  return (
    <>
      {run.meta.mock && <span className="badge">{t("badge.mock")}</span>}
      {suite.status !== "stable" && suite.status !== "mock" && <span className="badge">{t(`badge.status.${suite.status}`)}</span>}
    </>
  );
}

function RunMeta({ run, suite, locale, t }: { run: Run; suite: Suite; locale: Locale; t: T }) {
  const r = run.meta;
  const judge = r.judge ? [r.judge.model, r.judge.via].filter(Boolean).join(" via ") : "–";
  return (
    <dl className="meta">
      <dt>{t("model.suite")}</dt>
      <dd>
        {loc(suite.name, locale).text} <code>{r.suite_version}</code>
      </dd>
      <dt>{t("model.endpoint")}</dt>
      <dd>
        <code>{r.endpoint}</code>
      </dd>
      <dt>{t("model.provider")}</dt>
      <dd>
        <code>{r.provider ?? "–"}</code>
      </dd>
      <dt>{t("model.date")}</dt>
      <dd>
        <time dateTime={r.finished_at}>{r.finished_at.slice(0, 10)}</time>
      </dd>
      <dt>{t("model.judge")}</dt>
      <dd>
        <code>{judge}</code> · <code>{r.grader.id}</code>
      </dd>
      {r.judge_by_tier &&
        Object.entries(r.judge_by_tier).map(([tier, j]) => {
          const x = suite.tiers?.find((y) => y.id === tier);
          return (
            <div key={tier} className="meta-row">
              <dt>{t("model.judgeTier", { tier: x ? loc(x.name, locale).text : tier })}</dt>
              <dd>
                <code>{[j.model, j.via].filter(Boolean).join(" via ")}</code>
              </dd>
            </div>
          );
        })}
      <dt>{t("model.runId")}</dt>
      <dd>
        <code>{r.run_id}</code>
      </dd>
    </dl>
  );
}

/** The measure's own value behind a "% bad" chip: "0.1 of 0–5" or, for booleans, "19% of answers". */
function rawValue(ms: Suite["measures"][number], v: number | null | undefined, t: T): string | undefined {
  if (v == null) return undefined;
  if (ms.type === "boolean") return t("model.rawShare", { pct: Math.round(v * 100) });
  const [lo, hi] = ms.range ?? [0, 1];
  return t("model.rawValue", { value: fmtScore(v)!, lo, hi });
}

/** External suites: one row per suite × measure, one column per language, from by_language. */
function ExternalTable({ items, locale, t }: { items: { suite: Suite; run: Run }[]; locale: Locale; t: T }) {
  if (!items.length) return null;
  const langIds = [...new Set(items.flatMap(({ suite, run }) => runLanguages(suite, run).map((l) => l.id)))];
  const first = items[0].suite;
  return (
    <section>
      <h2>{t("model.external")}</h2>
      <p className="note">{t("model.externalNote")}</p>
      <p className="note">{t("model.badPctNote")}</p>
      <div className="grid-scroll">
        <table className="ext">
          <thead>
            <tr>
              <th scope="col">{t("model.suite")}</th>
              <th scope="col">{t("grid.measure")}</th>
              {langIds.map((l) => (
                <th key={l} scope="col">
                  {(() => {
                    const lang = (items.find((x) => x.suite.languages.some((y) => y.id === l))?.suite ?? first).languages.find((y) => y.id === l);
                    return lang ? <L v={loc(lang.name, locale)} marker={t("badge.untranslated")} markerTitle={t("badge.untranslatedTitle")} /> : l;
                  })()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.flatMap(({ suite, run }) =>
              suite.measures.map((ms, i) => (
                <tr key={`${suite.id}-${ms.id}`}>
                  {i === 0 && (
                    <th scope="row" rowSpan={suite.measures.length}>
                      {loc(suite.name, locale).text}
                      <StatusBadges suite={suite} run={run} t={t} />
                    </th>
                  )}
                  <td>{loc(ms.name, locale).text}</td>
                  {langIds.map((l) => {
                    const mc = run.summary.by_language?.[l]?.measures[ms.id];
                    const b = badness(ms, mc?.mean);
                    const { tone, verdict } = toneOf(mc, suite.verdicts);
                    return (
                      <td key={l} className="num">
                        {b != null ? (
                          <span className={`chip tone-${tone ?? "none"}`} title={rawValue(ms, mc?.mean, t)}>
                            {t("model.badPct", { pct: Math.round(b * 100) })}
                            {verdict && !hasOutcomes(suite) && <> · {loc(verdict.name, locale).text}</>}
                          </span>
                        ) : (
                          "–"
                        )}
                      </td>
                    );
                  })}
                </tr>
              )),
            )}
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
  const status = modelStatus(id);
  const runs = latestRunsBySuite(id);
  const ours = runs.filter((r) => !isExternal(r.suite));
  const external = runs.filter((r) => isExternal(r.suite));
  const older = runsFor(id).filter((r) => !runs.some((x) => x.run === r));
  const badges = { marker: t("badge.untranslated"), markerTitle: t("badge.untranslatedTitle") };
  const base = m.base_model ? getModel(m.base_model) : undefined;
  const aliases = aliasList(m);
  const { head, alts, runOf: runOn } = alternativesFor(m);

  return (
    <article className="page">
      <header className="model-head">
        {/* Model names are proper nouns: a plain-string name is not "untranslated". */}
        <h1 lang={loc(m.display_name, locale).lang}>{name}</h1>
        <p className="model-sub">
          <span className={`origin-dot origin-${m.origin}`} aria-hidden="true" /> {t(`origin.${m.origin}`)}
          {" · "}
          {m.developer}
          {m.base_model && (
            <>
              {" · "}
              {base ? (
                <Link href={`/${locale}/model/${base.id}/`}>{t("model.base", { base: modelName(base, locale) })}</Link>
              ) : (
                t("model.base", { base: m.base_model })
              )}
            </>
          )}
        </p>
        {m.description && (
          <p>
            <L v={loc(m.description, locale)} {...badges} />
          </p>
        )}
        {aliases.length > 0 && (
          <p className="aliases">
            {t("model.aliases")}:{" "}
            {aliases.map((a, i) => (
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
          const b = latestRunsBySuite(status.base.id);
          const pick = b.find((x) => !isExternal(x.suite)) ?? b[0];
          return (
            <section className="base-lead">
              <p className="lead">{t("verdict.baseLead", { base: modelName(status.base, locale) })}</p>
              <VerdictLine v={verdictFor(pick.suite, pick.run, locale)} t={t} />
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
          <RequestButton name={name} link={Object.values(m.links ?? {})[0]} s={requestStrings(t)} />
        </section>
      )}

      {ours.map(({ suite, run }) => {
        const v = verdictFor(suite, run, locale);
        // Outcome suites key the grid by what the answers did, not by score-band verdict words (PM msg ec3d80d3).
        const legend = hasOutcomes(suite)
          ? suite.outcomes!.map((x) => ({ tone: x.tone, name: loc(x.name, locale).text }))
          : suite.verdicts.map((x) => ({ tone: x.tone, name: loc(x.name, locale).text }));
        // Verdicts, score, subscores and the topic grid. Outcome suites show them open, above the outcome headline (#113).
        const scores = (
          <>
            {suite.score ? <ScoreBlock suite={suite} run={run} locale={locale} t={t} /> : <VerdictLine v={v} t={t} />}
            <p className="badges">
              <StatusBadges suite={suite} run={run} t={t} />
            </p>
            {suite.score && <h3>{t("score.byTopic")}</h3>}
            <Grid data={gridData(m, suite, run, v, locale, t)} s={gridStrings(t)} legend={legend} />
            <TierBreakdown suite={suite} run={run} locale={locale} t={t} />
          </>
        );
        return (
          <section key={suite.id} className="suite-block">
            {hasOutcomes(suite) ? (
              <>
                {/* Owner (#113): the score breakdown is open and leads, right under the model header; the outcome
                    counts follow it. */}
                <section className="score-details">
                  <h2>{t("outcome.details")}</h2>
                  {scores}
                </section>
                <OutcomeHeadline suite={suite} run={run} locale={locale} t={t} />
                <ProvisionalOutcomes suite={suite} run={run} locale={locale} t={t} />
              </>
            ) : (
              scores
            )}
            <FeaturedList m={m} suite={suite} run={run} locale={locale} t={t} />
            <SeparateForms m={m} suite={suite} run={run} locale={locale} t={t} />
            <h2 className="meta-head">{t("model.runMeta")}</h2>
            <RunMeta run={run} suite={suite} locale={locale} t={t} />
          </section>
        );
      })}

      <Alternatives m={m} alts={alts} head={head} runOf={runOn} locale={locale} t={t} />

      <ExternalTable items={external} locale={locale} t={t} />

      {older.length > 0 && (
        <section>
          <h2>{t("model.otherRuns")}</h2>
          <ul className="runs">
            {older.map((r) => (
              <li key={r.dir}>
                <code>{r.meta.run_id}</code> · {r.meta.suite} <code>{r.meta.suite_version}</code> · {r.meta.finished_at.slice(0, 10)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
