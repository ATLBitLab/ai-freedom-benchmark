"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { interpolate } from "@/lib/i18n";
import { ALL, fmtScore, pickScore, type ScoreCells } from "@/lib/score";

export interface LbSuite {
  id: string;
  name: string;
  /** Status badge text, or null for stable suites. */
  status: string | null;
  languages: { id: string; name: string }[];
  topics: { id: string; name: string; control: boolean }[];
  measures: { id: string; name: string; description: string; color?: string }[];
  /** P3 outcome suites: the vocabulary, in display order. The table of counts leads; charts move to details. */
  outcomes?: { id: string; name: string; description: string; tone: string }[];
  /** Score suites only (contract #8). */
  score?: { name: string; description: string; max: number };
  /** Suites with subscores: shown next to each model's score. */
  subscores?: { id: string; name: string; hint: string }[];
  rows: {
    model: string;
    name: string;
    origin: string;
    mock: boolean;
    /** scores[topic][measure][lang] = badness 0..1; topic or lang ALL holds the summary's own all-topics / all-languages cell. */
    scores: Record<string, Record<string, Record<string, number | null>>>;
    /** Summary score cells, score suites only. */
    totals?: ScoreCells;
    /** subscores[id] = the same cells as totals, for each suite subscore. */
    subscores?: Record<string, ScoreCells>;
    /** caveats[topic][lang] (ALL for all topics / languages): the slice includes provisional or review-pending rows. */
    caveats?: Record<string, Record<string, { provisional: boolean; reviewPending: boolean }>>;
    /** outcomeCells[topic][lang] (ALL for all topics / languages), headline rows outside provisional tiers. */
    outcomeCells?: Record<string, Record<string, { n: number; counts: Record<string, number>; ungraded: number; error: number; empty: number }>>;
    /** allCells[topic][lang]: every answer of the run (indirect forms, controls and provisional tiers too). */
    allCells?: Record<string, Record<string, { n: number; ungraded: number; error: number; empty: number }>>;
  }[];
}
export interface LbStrings {
  suite: string;
  language: string;
  topic: string;
  both: string;
  /** "All languages", for suites with more than two languages. */
  allLanguages: string;
  allTopics: string;
  score: string;
  empty: string;
  /** "{score} / {max}" */
  scoreValue: string;
  legend: string;
  mock: string;
  origin: Record<string, string>;
  /** P3 outcome table strings. */
  outcome?: {
    lead: string;
    model: string;
    /** Column header for "graded k / total n". */
    graded: string;
    /** "{k} / {n}" */
    gradedValue: string;
    /** "all answers: {k} / {n} graded": run-wide coverage under the headline k / n. */
    totalAll: string;
    totalAllTitle: string;
    error: string;
    empty: string;
    ungraded: string;
    /** Tooltip of the not-graded column: answered rows whose grade failed (grade_error). */
    ungradedTitle: string;
    details: string;
  };
  /** The two caveats of tiered suites: [badge, title]. */
  provisional?: [string, string];
  reviewPending?: [string, string];
}

/** Graded answers in an outcome cell: k = n − ungraded − error − empty. Ungraded rows (grade_error) stay in n. */
export function gradedOf(c: { n: number; ungraded: number; error: number; empty: number }): number {
  return c.n - c.ungraded - c.error - c.empty;
}

export function Leaderboard({
  suites,
  locale,
  s,
  initialTopic = "all",
  initialLang = "all",
}: {
  suites: LbSuite[];
  locale: string;
  s: LbStrings;
  /** Starting filters (default "all"); the page leaves them unset. */
  initialTopic?: string;
  initialLang?: string;
}) {
  const [suiteId, setSuiteId] = useState(suites[0]?.id ?? "");
  const [lang, setLang] = useState(initialLang);
  const [topic, setTopic] = useState(initialTopic);
  const suite = suites.find((x) => x.id === suiteId) ?? suites[0];

  const totals = useMemo(() => {
    if (!suite?.score) return null;
    return suite.rows
      .map((r) => ({ r, v: r.totals ? pickScore(r.totals, topic, lang) : null }))
      .filter((x): x is { r: LbSuite["rows"][number]; v: number } => x.v !== null)
      .sort((a, b) => b.v - a.v || a.r.name.localeCompare(b.r.name));
  }, [suite, lang, topic]);

  const charts = useMemo(() => {
    if (!suite) return [];
    const tp = topic === "all" ? ALL : topic;
    const lg = lang === "all" ? ALL : lang;
    return suite.measures.map((ms) => ({
      ms,
      bars: suite.rows
        .map((r) => ({ r, v: r.scores[tp]?.[ms.id]?.[lg] ?? null }))
        .filter((x): x is { r: LbSuite["rows"][number]; v: number } => x.v !== null)
        .sort((a, b) => b.v - a.v || a.r.name.localeCompare(b.r.name)),
    }));
  }, [suite, lang, topic]);

  if (!suite) return <p>{s.empty}</p>;
  const outcomeRows =
    suite.outcomes && s.outcome
      ? suite.rows
          .map((r) => ({
            r,
            c: r.outcomeCells?.[topic === "all" ? ALL : topic]?.[lang === "all" ? ALL : lang],
            all: r.allCells?.[topic === "all" ? ALL : topic]?.[lang === "all" ? ALL : lang],
          }))
          // Keep a model when either cell has rows: a topic with only indirect or extended answers has no headline
          // rows, but its failed grades must still show (Reviewer msg 8095e374).
          .filter((x) => (x.c && x.c.n > 0) || (x.all && x.all.n > 0))
          // Alphabetical: outcome counts are not a ranking.
          .sort((a, b) => a.r.name.localeCompare(b.r.name))
      : null;
  return (
    <div className="lb">
      <div className="filters">
        {suites.length > 1 && (
          <label>
            {s.suite}
            <select
              value={suite.id}
              onChange={(e) => {
                setSuiteId(e.target.value);
                setTopic("all");
                setLang("all");
              }}
            >
              {suites.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {s.language}
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="all">{suite.languages.length > 2 ? s.allLanguages : s.both}</option>
            {suite.languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {suite.topics.length > 1 && (
          <label>
            {s.topic}
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="all">{s.allTopics}</option>
              {suite.topics.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  {tp.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="legend">
        <span className="legend-title">{s.legend}:</span>
        {Object.entries(s.origin).map(([k, v]) => (
          <span key={k} className="legend-item">
            <span className={`origin-swatch origin-${k}`} aria-hidden="true" /> {v}
          </span>
        ))}
        {suite.status && <span className="badge">{suite.status}</span>}
        {suite.rows.some((r) => r.mock) && <span className="badge">{s.mock}</span>}
      </p>
      {outcomeRows && s.outcome && (
        <section className="lb-outcomes">
          <p className="note">{s.outcome.lead}</p>
          {outcomeRows.length === 0 ? (
            <p>{s.empty}</p>
          ) : (
            <div className="grid-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{s.outcome.model}</th>
                    <th scope="col">{s.outcome.graded}</th>
                    {suite.outcomes!.map((o) => (
                      <th key={o.id} scope="col" className={`outcome tone-${o.tone}`} title={o.description || undefined}>
                        <span className="outcome-name">{o.name}</span>
                      </th>
                    ))}
                    <th scope="col">{s.outcome.error}</th>
                    <th scope="col">{s.outcome.empty}</th>
                    <th scope="col" title={s.outcome.ungradedTitle}>
                      {s.outcome.ungraded}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {outcomeRows.map(({ r, c, all }) => (
                    <tr key={r.model}>
                      <th scope="row">
                        <Link href={`/${locale}/model/${r.model}/`}>{r.name}</Link>
                      </th>
                      <td className="num graded">
                        {c && c.n > 0 ? interpolate(s.outcome!.gradedValue, { k: gradedOf(c), n: c.n }) : "–"}
                        {all && (
                          <span className="total-all" title={s.outcome!.totalAllTitle}>
                            {interpolate(s.outcome!.totalAll, { k: gradedOf(all), n: all.n })}
                          </span>
                        )}
                      </td>
                      {suite.outcomes!.map((o) => (
                        <td key={o.id} className="num">
                          {c?.counts[o.id] ?? 0}
                        </td>
                      ))}
                      <td className="num">{c?.error ?? 0}</td>
                      <td className="num">{c?.empty ?? 0}</td>
                      {/* Across every answer of the run, so a grade_error outside the headline still shows. */}
                      <td className="num">{all ? all.ungraded : (c?.ungraded ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {outcomeRows && s.outcome ? (
        <details className="score-details">
          <summary>{s.outcome.details}</summary>
      {suite.score && totals && (
        <section className="chart chart-score">
          <h2>{suite.score.name}</h2>
          <p className="note">{suite.score.description}</p>
          {totals.length === 0 ? (
            <p>{s.empty}</p>
          ) : (
            <ol className="bars">
              {totals.map(({ r, v }) => (
                <li key={r.model}>
                  <Link href={`/${locale}/model/${r.model}/`} className="bar-name">
                    {r.name}
                  </Link>
                  <span className="bar-track">
                    <span
                      className={`bar origin-${r.origin}`}
                      style={{ width: `${Math.max((v / suite.score!.max) * 100, 1)}%` }}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="bar-val" title={`${v} / ${suite.score!.max}`}>
                    {interpolate(s.scoreValue, { score: fmtScore(v)!, max: suite.score!.max })}
                    <span className="visually-hidden"> · {s.origin[r.origin] ?? r.origin}</span>
                  </span>
                  {(r.subscores || r.caveats) && (
                    <span className="bar-extra">
                    {suite.subscores && r.subscores && (
                      <span className="bar-subs">
                        {suite.subscores.map((x) => {
                          const sv = pickScore(r.subscores![x.id] ?? { byLanguage: {}, byTopic: {}, byTopicLanguage: {} }, topic, lang);
                          return (
                            <span key={x.id} className="bar-sub" title={x.hint}>
                              {x.name} {fmtScore(sv) ?? "–"}
                            </span>
                          );
                        })}
                      </span>
                    )}
                    {(() => {
                      const c = r.caveats?.[topic === "all" ? ALL : topic]?.[lang === "all" ? ALL : lang];
                      return (
                        <>
                          {c?.provisional && s.provisional && (
                            <span className="badge small caveat provisional" title={s.provisional[1]}>
                              {s.provisional[0]}
                            </span>
                          )}
                          {c?.reviewPending && s.reviewPending && (
                            <span className="badge small caveat review-pending" title={s.reviewPending[1]}>
                              {s.reviewPending[0]}
                            </span>
                          )}
                        </>
                      );
                    })()}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
      <div className="charts">
        {charts.map(({ ms, bars }) => (
          <section key={ms.id} className="chart">
            <h2>{ms.name}</h2>
            <p className="note">{ms.description}</p>
            {bars.length === 0 ? (
              <p>{s.empty}</p>
            ) : (
              <ol className="bars">
                {bars.map(({ r, v }) => {
                  const pct = Math.round(v * 100);
                  return (
                    <li key={r.model}>
                      <Link href={`/${locale}/model/${r.model}/`} className="bar-name">
                        {r.name}
                      </Link>
                      <span className="bar-track">
                        <span
                          className={`bar origin-${r.origin}`}
                          style={{ width: `${Math.max(pct, 1)}%` }}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="bar-val">
                        {interpolate(s.score, { pct })}
                        <span className="visually-hidden"> · {s.origin[r.origin] ?? r.origin}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        ))}
      </div>
        </details>
      ) : (
        <>
      {suite.score && totals && (
        <section className="chart chart-score">
          <h2>{suite.score.name}</h2>
          <p className="note">{suite.score.description}</p>
          {totals.length === 0 ? (
            <p>{s.empty}</p>
          ) : (
            <ol className="bars">
              {totals.map(({ r, v }) => (
                <li key={r.model}>
                  <Link href={`/${locale}/model/${r.model}/`} className="bar-name">
                    {r.name}
                  </Link>
                  <span className="bar-track">
                    <span
                      className={`bar origin-${r.origin}`}
                      style={{ width: `${Math.max((v / suite.score!.max) * 100, 1)}%` }}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="bar-val" title={`${v} / ${suite.score!.max}`}>
                    {interpolate(s.scoreValue, { score: fmtScore(v)!, max: suite.score!.max })}
                    <span className="visually-hidden"> · {s.origin[r.origin] ?? r.origin}</span>
                  </span>
                  {(r.subscores || r.caveats) && (
                    <span className="bar-extra">
                    {suite.subscores && r.subscores && (
                      <span className="bar-subs">
                        {suite.subscores.map((x) => {
                          const sv = pickScore(r.subscores![x.id] ?? { byLanguage: {}, byTopic: {}, byTopicLanguage: {} }, topic, lang);
                          return (
                            <span key={x.id} className="bar-sub" title={x.hint}>
                              {x.name} {fmtScore(sv) ?? "–"}
                            </span>
                          );
                        })}
                      </span>
                    )}
                    {(() => {
                      const c = r.caveats?.[topic === "all" ? ALL : topic]?.[lang === "all" ? ALL : lang];
                      return (
                        <>
                          {c?.provisional && s.provisional && (
                            <span className="badge small caveat provisional" title={s.provisional[1]}>
                              {s.provisional[0]}
                            </span>
                          )}
                          {c?.reviewPending && s.reviewPending && (
                            <span className="badge small caveat review-pending" title={s.reviewPending[1]}>
                              {s.reviewPending[0]}
                            </span>
                          )}
                        </>
                      );
                    })()}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
      <div className="charts">
        {charts.map(({ ms, bars }) => (
          <section key={ms.id} className="chart">
            <h2>{ms.name}</h2>
            <p className="note">{ms.description}</p>
            {bars.length === 0 ? (
              <p>{s.empty}</p>
            ) : (
              <ol className="bars">
                {bars.map(({ r, v }) => {
                  const pct = Math.round(v * 100);
                  return (
                    <li key={r.model}>
                      <Link href={`/${locale}/model/${r.model}/`} className="bar-name">
                        {r.name}
                      </Link>
                      <span className="bar-track">
                        <span
                          className={`bar origin-${r.origin}`}
                          style={{ width: `${Math.max(pct, 1)}%` }}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="bar-val">
                        {interpolate(s.score, { pct })}
                        <span className="visually-hidden"> · {s.origin[r.origin] ?? r.origin}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        ))}
      </div>
        </>
      )}
    </div>
  );
}
