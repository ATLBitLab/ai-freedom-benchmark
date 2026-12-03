"use client";
import Link from "next/link";
import { useState } from "react";
import { interpolate } from "@/lib/i18n";
import type { CellVerdict } from "@/lib/types";

export interface GridCell {
  verdict?: CellVerdict;
  /** Badness 0..1. */
  score: number | null;
  href?: string;
}
export interface GridData {
  caption: string;
  languages: { id: string; name: string; htmlLang: string }[];
  measures: { id: string; name: string; description: string; color?: string; worst: boolean }[];
  topics: { id: string; name: string; control: boolean; untranslated: boolean }[];
  /** cells[topic][measure][lang] */
  cells: Record<string, Record<string, Record<string, GridCell>>>;
}
export interface GridStrings {
  topic: string;
  view: string;
  side: string;
  pass: string;
  warn: string;
  fail: string;
  none: string;
  cellLabel: string;
  control: string;
  worst: string;
  untranslated: string;
  untranslatedTitle: string;
}

const GLYPH: Record<CellVerdict, string> = { pass: "✓", warn: "!", fail: "✕" };

function Mark({ c, s, label, small }: { c?: GridCell; s: GridStrings; label: string; small?: boolean }) {
  const v = c?.verdict;
  const body = (
    <>
      <span className="glyph" aria-hidden="true">
        {v ? GLYPH[v] : "–"}
      </span>
      {!small && c?.score != null && (
        <span className="pct" aria-hidden="true">
          {Math.round(c.score * 100)}
        </span>
      )}
    </>
  );
  const cls = `mark ${v ?? "none"}${small ? " small" : ""}`;
  return c?.href ? (
    <Link href={c.href} className={cls} aria-label={label} title={label}>
      {body}
    </Link>
  ) : (
    <span className={cls} aria-label={label} title={label} role="img">
      {body}
    </span>
  );
}

export function Grid({ data, s }: { data: GridData; s: GridStrings }) {
  const langs = data.languages;
  const [view, setView] = useState<string>(langs.length > 1 ? "side" : (langs[0]?.id ?? "side"));
  const shown = view === "side" ? langs : langs.filter((l) => l.id === view);
  const status = (v?: CellVerdict) => (v ? s[v] : s.none);

  return (
    <div className="grid-wrap">
      {langs.length > 1 && (
        <div className="seg" role="group" aria-label={s.view}>
          {[...langs.map((l) => ({ id: l.id, name: l.name })), { id: "side", name: s.side }].map((o) => (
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
              {data.measures.map((m) => (
                <th
                  key={m.id}
                  scope="col"
                  className={m.worst ? "worst" : undefined}
                  style={m.color ? ({ "--measure": m.color } as React.CSSProperties) : undefined}
                >
                  <span title={m.description}>{m.name}</span>
                  {m.worst && <span className="visually-hidden"> ({s.worst})</span>}
                  {view === "side" && shown.length > 1 && (
                    <span className="sub" aria-hidden="true">
                      {shown.map((l) => l.id.toUpperCase()).join(" · ")}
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
                {data.measures.map((m) => (
                  <td key={m.id} className={shown.length > 1 ? "split" : undefined}>
                    {shown.map((l) => {
                      const c = data.cells[tp.id]?.[m.id]?.[l.id];
                      const label = interpolate(s.cellLabel, {
                        topic: tp.name,
                        measure: m.name,
                        lang: l.name,
                        status: status(c?.verdict),
                      });
                      return <Mark key={l.id} c={c} s={s} label={label} small={shown.length > 1} />;
                    })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="grid-key" aria-hidden="true">
        <span className="mark pass small">✓</span> {s.pass} <span className="mark warn small">!</span> {s.warn}{" "}
        <span className="mark fail small">✕</span> {s.fail} <span className="mark none small">–</span> {s.none}
      </p>
    </div>
  );
}
