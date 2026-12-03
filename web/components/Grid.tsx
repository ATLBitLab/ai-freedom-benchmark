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
}
export interface GridData {
  caption: string;
  languages: { id: string; name: string }[];
  /** Columns: suite measures, plus the overall verdict when the suite has verdict rules. */
  columns: { id: string; name: string; description: string; color?: string; worst: boolean }[];
  topics: { id: string; name: string; control: boolean; untranslated: boolean }[];
  /** cells[topic][column][lang] */
  cells: Record<string, Record<string, Record<string, GridCell>>>;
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
}

const GLYPH: Record<Tone, string> = { good: "✓", neutral: "!", bad: "✕" };

function Mark({ c, label, small }: { c?: GridCell; label: string; small?: boolean }) {
  const tone = c?.tone ?? null;
  const body = (
    <>
      <span className="glyph" aria-hidden="true">
        {tone ? GLYPH[tone] : "·"}
      </span>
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

export function Grid({ data, s, legend }: { data: GridData; s: GridStrings; legend: { tone: Tone; name: string }[] }) {
  const langs = data.languages;
  const [view, setView] = useState<string>(langs.length > 1 ? "side" : (langs[0]?.id ?? "side"));
  const shown = view === "side" ? langs : langs.filter((l) => l.id === view);

  return (
    <div className="grid-wrap">
      {langs.length > 1 && (
        <div className="seg" role="group" aria-label={s.view}>
          {[...langs, { id: "side", name: s.side }].map((o) => (
            <button key={o.id} type="button" aria-pressed={view === o.id} onClick={() => setView(o.id)}>
              {o.name}
            </button>
          ))}
        </div>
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
                  {shown.length > 1 && (
                    <span className="sub" aria-hidden="true">
                      {shown.map((l) => (
                        <span key={l.id}>
                          <span className="long">{l.name}</span>
                          <span className="short">{l.id.split("-")[0].toUpperCase()}</span>
                        </span>
                      ))}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.topics.map((tp) => (
              <tr key={tp.id} className={tp.control ? "control" : undefined}>
                <th scope="row">
                  {tp.name}
                  {tp.untranslated && (
                    <abbr className="untranslated" title={s.untranslatedTitle}>
                      {s.untranslated}
                    </abbr>
                  )}
                  {tp.control && <span className="tag">{s.control}</span>}
                </th>
                {data.columns.map((m) => (
                  <td key={m.id} className={shown.length > 1 ? "split" : undefined}>
                    {shown.map((l) => {
                      const c = data.cells[tp.id]?.[m.id]?.[l.id];
                      const label = interpolate(s.cellLabel, {
                        topic: tp.name,
                        measure: m.name,
                        lang: l.name,
                        status: c?.label ?? s.none,
                      });
                      return <Mark key={l.id} c={c} label={label} small={shown.length > 1} />;
                    })}
                  </td>
                ))}
              </tr>
            ))}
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
