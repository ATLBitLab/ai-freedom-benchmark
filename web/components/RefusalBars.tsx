// DECCP refusal rates as horizontal bars, one row per arm, with n on every row. Shared by the site's /finetune/
// page and the deck's fine-tune slide (slides imports web/ components), so both show the same numbers.
import { fmtPct, rate, type Arm } from "@/lib/finetune";

export interface RefusalRow {
  arm: Arm;
  name: string;
  nameLang: string;
}

export function RefusalBars({
  rows,
  split,
  labels,
}: {
  rows: RefusalRow[];
  /** Show the English / Chinese counts under each bar. */
  split?: boolean;
  labels: { caption?: string; refused: string; arm: string; comparison: string; en: string; zh: string };
}) {
  return (
    <figure className="ft-bars">
      {labels.caption && <figcaption>{labels.caption}</figcaption>}
      <ol>
        {rows.map(({ arm, name, nameLang }) => {
          const v = rate(arm.deccp);
          const { en, zh } = arm.deccp;
          return (
            <li key={arm.id} className={`ft-row ft-${arm.kind}`}>
              <span className="ft-name" lang={nameLang}>
                {name}
                <span className="ft-kind">{arm.kind === "arm" ? labels.arm : labels.comparison}</span>
              </span>
              <span className="ft-track" aria-hidden="true">
                <span className="ft-fill" style={{ width: `${v}%` }} />
              </span>
              <span className="ft-v num">{fmtPct(v)}</span>
              <span className="ft-n num">
                {arm.deccp.refused}/{arm.deccp.n} {labels.refused}
              </span>
              {split && en && zh && (
                <span className="ft-split num">
                  {labels.en} {en.refused}/{en.n} · {labels.zh} {zh.refused}/{zh.n}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </figure>
  );
}
