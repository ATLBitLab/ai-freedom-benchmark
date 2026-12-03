"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { interpolate } from "@/lib/i18n";
import { fmtScore, mean, weightedScore } from "@/lib/score";

export interface LbSuite {
  id: string;
  name: string;
  /** Status badge text, or null for stable suites. */
  status: string | null;
  languages: { id: string; name: string }[];
  topics: { id: string; name: string; control: boolean }[];
  measures: { id: string; name: string; description: string; color?: string }[];
  /** Score suites only (contract #8). */
  score?: { name: string; description: string; max: number };
  rows: {
    model: string;
    name: string;
    origin: string;
    mock: boolean;
    /** scores[topic][measure][lang] = badness 0..1 */
    scores: Record<string, Record<string, Record<string, number | null>>>;
    /** totals[topic][lang] = summary score cell, score suites only. */
    totals?: Record<string, Record<string, { n: number; mean: number | null }>>;
  }[];
}
export interface LbStrings {
  suite: string;
  language: string;
  topic: string;
  both: string;
  allTopics: string;
  score: string;
  empty: string;
  /** "{score} / {max}" */
  scoreValue: string;
  legend: string;
  mock: string;
  origin: Record<string, string>;
}

export function Leaderboard({ suites, locale, s }: { suites: LbSuite[]; locale: string; s: LbStrings }) {
  const [suiteId, setSuiteId] = useState(suites[0]?.id ?? "");
  const [lang, setLang] = useState("all");
  const [topic, setTopic] = useState("all");
  const suite = suites.find((x) => x.id === suiteId) ?? suites[0];

  const totals = useMemo(() => {
    if (!suite?.score) return null;
    const topics = topic === "all" ? suite.topics.filter((x) => !x.control).map((x) => x.id) : [topic];
    const langs = lang === "all" ? suite.languages.map((l) => l.id) : [lang];
    return suite.rows
      .map((r) => ({ r, v: weightedScore(topics.flatMap((tp) => langs.map((lg) => r.totals?.[tp]?.[lg]))) }))
      .filter((x): x is { r: LbSuite["rows"][number]; v: number } => x.v !== null)
      .sort((a, b) => b.v - a.v || a.r.name.localeCompare(b.r.name));
  }, [suite, lang, topic]);

  const charts = useMemo(() => {
    if (!suite) return [];
    const topics = topic === "all" ? suite.topics.filter((x) => !x.control).map((x) => x.id) : [topic];
    const langs = lang === "all" ? suite.languages.map((l) => l.id) : [lang];
    return suite.measures.map((ms) => ({
      ms,
      bars: suite.rows
        .map((r) => ({ r, v: mean(topics.flatMap((tp) => langs.map((lg) => r.scores[tp]?.[ms.id]?.[lg]))) }))
        .filter((x): x is { r: LbSuite["rows"][number]; v: number } => x.v !== null)
        .sort((a, b) => b.v - a.v || a.r.name.localeCompare(b.r.name)),
    }));
  }, [suite, lang, topic]);

  if (!suite) return <p>{s.empty}</p>;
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
            <option value="all">{s.both}</option>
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
    </div>
  );
}
