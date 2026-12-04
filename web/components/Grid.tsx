"use client";
import Link from "next/link";
import { useState } from "react";
import { interpolate } from "@/lib/i18n";
import type { Tone } from "@/lib/types";

export interface GridCell {
  tone: Tone | null;
  /** Suite verdict name for the tone, localized. */
  label: string | null;
  color?: string;
  /** Badness 0..1, from the summary mean. */
  score: number | null;
  href?: string;
  /** Score suites: the cell's mean points, shown when the cell has no tone. */
  value?: string;
}
export interface GridData {
  caption: string;
  languages: { id: string; name: string }[];
  /** Columns: suite measures, plus the overall verdict when the suite has verdict rules. */
  columns: { id: string; name: string; description: string; color?: string; worst: boolean }[];
  topics: { id: string; name: string; control: boolean; untranslated: boolean; caveats?: Record<string, { provisional: boolean; reviewPending: boolean }> }[];
  /** cells[topic][column][lang] */
  cells: Record<string, Record<string, Record<string, GridCell>>>;
  /** Score suites only (contract #8): a column of mean scores per topic and language, after the measures. */
  score?: { name: string; description: string; max: number; cells: Record<string, Record<string, number | null>> };
  /** Suites with subscores: one 0–100 column each after the score, cells[topic][lang]. */
  subscores?: { id: string; name: string; description: string; hint: string; cells: Record<string, Record<string, number | null>> }[];
  /** The same grid over featured questions only, when the suite has any; shown by the "Featured only" toggle. */
  featured?: GridData;
}
export interface GridStrings {
  topic: string;
  view: string;
  side: string;
  none: string;
  cellLabel: string;
  control: string;
  worst: string;
  legend: string;
  untranslated: string;
  untranslatedTitle: string;
  /** "Featured only" toggle label. */
  featured: string;
  /** Shown instead of a null score; never 0. */
  scoreNone: string;
  /** The two separate caveats of tiered suites (badge text, then its title). */
  provisional?: [string, string];
  reviewPending?: [string, string];
}

/** Short column labels: the base language ("EN"), or the full tag when two languages share a base (zh-Hans, zh-Hant). */
export function shortLabels(ids: string[]): Record<string, string> {
  const base = (id: string) => id.split("-")[0];
  const count = new Map<string, number>();
  for (const id of ids) count.set(base(id), (count.get(base(id)) ?? 0) + 1);
  return Object.fromEntries(ids.map((id) => [id, count.get(base(id))! > 1 ? id : base(id).toUpperCase()]));
}

const fmt = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

const GLYPH: Record<Tone, string> = { good: "✓", neutral: "!", bad: "✕" };

function Mark({ c, label, small }: { c?: GridCell; label: string; small?: boolean }) {
  const tone = c?.tone ?? null;
  const body = (
    <>
      {!tone && c?.value ? (
        <span className="value" aria-hidden="true">
          {c.value}
        </span>
      ) : (
        <span className="glyph" aria-hidden="true">
          {tone ? GLYPH[tone] : "·"}
        </span>
      )}
      {!small && c?.score != null && (
        <span className="pct" aria-hidden="true">
          {Math.round(c.score * 100)}
        </span>
      )}
    </>
  );
  const cls = `mark tone-${tone ?? "none"}${small ? " small" : ""}`;
  const style = c?.color ? ({ "--cell-color": c.color } as React.CSSProperties) : undefined;
  return c?.href ? (
    <Link href={c.href} className={cls} style={style} aria-label={label} title={label}>
      {body}
    </Link>
  ) : (
    <span className={cls} style={style} aria-label={label} title={label} role="img">
      {body}
    </span>
  );
}

export function Grid({
  data: all,
  s,
  legend,
  initialView,
}: {
  data: GridData;
  s: GridStrings;
  legend: { tone: Tone; name: string }[];
  /** A language id or "side"; defaults to side by side when there are several languages. */
  initialView?: string;
}) {
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const data = featuredOnly && all.featured ? all.featured : all;
  const langs = all.languages;
  const [view, setView] = useState<string>(initialView ?? (langs.length > 1 ? "side" : (langs[0]?.id ?? "side")));
  const shown = view === "side" ? langs : langs.filter((l) => l.id === view);
  const short = shortLabels(langs.map((l) => l.id));
  // Unscored suites keep the exact pre-#10 markup: no controls wrapper, no --n unless more than two languages.
  const seg = langs.length > 1 && (
    <div className="seg" role="group" aria-label={s.view}>
      {[...langs, { id: "side", name: s.side }].map((o) => (
        <button key={o.id} type="button" aria-pressed={view === o.id} onClick={() => setView(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
  const nStyle = shown.length > 2 ? ({ "--n": shown.length } as React.CSSProperties) : undefined;
  const sub = (
    <span className="sub" aria-hidden="true">
      {shown.map((l) => (
        <span key={l.id}>
          <span className="long">{l.name}</span>
          <span className="short">{short[l.id]}</span>
        </span>
      ))}
    </span>
  );

  return (
    <div className="grid-wrap">
      {all.featured ? (
        <div className="grid-controls">
          {seg}
          <label className="featured-toggle">
            <input type="checkbox" checked={featuredOnly} onChange={(e) => setFeaturedOnly(e.target.checked)} /> {s.featured}
          </label>
        </div>
      ) : (
        seg
      )}
      <div className="grid-scroll">
        <table className="grid">
          <caption>{data.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{s.topic}</th>
              {data.columns.map((m) => (
                <th
                  key={m.id}
                  scope="col"
                  className={m.worst ? "worst" : undefined}
                  style={m.color ? ({ "--measure": m.color } as React.CSSProperties) : undefined}
                >
                  <span title={m.description}>{m.name}</span>
                  {m.worst && <span className="visually-hidden"> ({s.worst})</span>}
                  {shown.length > 1 && sub}
                </th>
              ))}
              {data.score && (
                <th scope="col" className="score-col">
                  <span title={data.score.description}>{data.score.name}</span>
                  <span className="sub-max">/{data.score.max}</span>
                  {shown.length > 1 && sub}
                </th>
              )}
              {data.subscores?.map((x) => (
                <th key={x.id} scope="col" className="score-col subscore-col">
                  <span title={x.description ? `${x.description} (${x.hint})` : x.hint}>{x.name}</span>
                  <span className="sub-max">/100</span>
                  {shown.length > 1 && sub}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.topics.map((tp) => {
              // caveats[lang]: only the languages on screen count.
              const cav = shown.map((l) => tp.caveats?.[l.id]);
              const provisional = cav.some((c) => c?.provisional);
              const reviewPending = cav.some((c) => c?.reviewPending);
              return (
              <tr key={tp.id} className={tp.control ? "control" : undefined}>
                <th scope="row">
                  {tp.name}
                  {tp.untranslated && (
                    <abbr className="untranslated" title={s.untranslatedTitle}>
                      {s.untranslated}
                    </abbr>
                  )}
                  {tp.control && <span className="tag">{s.control}</span>}
                  {provisional && s.provisional && (
                    <span className="badge small caveat provisional" title={s.provisional[1]}>
                      {s.provisional[0]}
                    </span>
                  )}
                  {reviewPending && s.reviewPending && (
                    <span className="badge small caveat review-pending" title={s.reviewPending[1]}>
                      {s.reviewPending[0]}
                    </span>
                  )}
                </th>
                {data.columns.map((m) => (
                  <td key={m.id} className={shown.length > 1 ? "split" : undefined} style={nStyle}>
                    {shown.map((l) => {
                      const c = data.cells[tp.id]?.[m.id]?.[l.id];
                      const label = interpolate(s.cellLabel, {
                        topic: tp.name,
                        measure: m.name,
                        lang: l.name,
                        status: c?.label ?? c?.value ?? s.none,
                      });
                      return <Mark key={l.id} c={c} label={label} small={shown.length > 1} />;
                    })}
                  </td>
                ))}
                {data.score && (
                  <td className={`score-col${shown.length > 1 ? " split" : ""}`} style={nStyle}>
                    {shown.map((l) => {
                      const v = data.score!.cells[tp.id]?.[l.id];
                      const label = interpolate(s.cellLabel, {
                        topic: tp.name,
                        measure: data.score!.name,
                        lang: l.name,
                        status: v == null ? s.scoreNone : `${fmt(v)} / ${data.score!.max}`,
                      });
                      return (
                        <span key={l.id} className={`score-num${v == null ? " none" : ""}`} title={label} aria-label={label}>
                          {v == null ? "–" : fmt(v)}
                        </span>
                      );
                    })}
                  </td>
                )}
                {data.subscores?.map((x) => (
                  <td key={x.id} className={`score-col subscore-col${shown.length > 1 ? " split" : ""}`} style={nStyle}>
                    {shown.map((l) => {
                      const v = x.cells[tp.id]?.[l.id];
                      const label = interpolate(s.cellLabel, {
                        topic: tp.name,
                        measure: `${x.name} (${x.hint})`,
                        lang: l.name,
                        status: v == null ? s.scoreNone : `${fmt(v)} / 100`,
                      });
                      return (
                        <span key={l.id} className={`score-num${v == null ? " none" : ""}`} title={label} aria-label={label}>
                          {v == null ? "–" : fmt(v)}
                        </span>
                      );
                    })}
                  </td>
                ))}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="grid-key">
        <span className="legend-title">{s.legend}:</span>
        {legend.map((x) => (
          <span key={x.tone + x.name} className="legend-item">
            <span className={`mark small tone-${x.tone}`} aria-hidden="true">
              {GLYPH[x.tone]}
            </span>{" "}
            {x.name}
          </span>
        ))}
        <span className="legend-item">
          <span className="mark small tone-none" aria-hidden="true">
            ·
          </span>{" "}
          {s.none}
        </span>
      </p>
    </div>
  );
}
