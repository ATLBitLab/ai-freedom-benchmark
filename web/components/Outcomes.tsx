// P3: the model page headline is what each answer did (suite.outcomes), with denominators and service errors visible.
// Server components; rendered only for suites with outcomes.
import { questionMap } from "@/lib/data";
import type { Locale, T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { outcomeCell, outcomeHeadlineRows, provisionalRows } from "@/lib/outcomes";
import { standInTiers } from "@/lib/score";
import type { Answer, OutcomeCell, Run, Suite } from "@/lib/types";
import { wilson } from "@/lib/interval";

type Cell = OutcomeCell & { n: number };

/** One outcome cell as a list: each suite outcome's count over n, then errors, empty and ungraded. */
export function OutcomeCounts({ suite, cell, locale, t, compact }: { suite: Suite; cell: Cell; locale: Locale; t: T; compact?: boolean }) {
  return (
    <>
      <ol className={`outcome-list${compact ? " compact" : ""}`}>
        {suite.outcomes!.map((o) => {
          const count = cell.counts[o.id] ?? 0;
          if (compact && !count) return null;
          const name = loc(o.name, locale).text;
          return (
            <li key={o.id} className={`outcome tone-${o.tone}`} aria-label={t("outcome.label", { name, count, n: cell.n })}>
              <span className="outcome-name" title={loc(o.description, locale).text || undefined}>
                {name}
              </span>
              {!compact && (
                <span className="bar-track" aria-hidden="true">
                  {cell.n > 0 && count > 0 && <span className={`bar tone-${o.tone}`} style={{ width: `${(count / cell.n) * 100}%` }} />}
                </span>
              )}
              <span className="outcome-count num" aria-hidden="true">
                {count}
                <span className="outcome-n">/{cell.n}</span>
                {!compact && cell.n > 0 && (() => {
                  // The rate with its Wilson 95% interval (Neon review v2 §F): k/n first, the share beside it.
                  const w = wilson(count, cell.n)!;
                  return (
                    <span className="outcome-pct" title={t("outcome.rateTitle", { lo: Math.round(w.lo * 100), hi: Math.round(w.hi * 100) })}>
                      {t("outcome.rate", { pct: Math.round((count / cell.n) * 100) })}
                    </span>
                  );
                })()}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="outcome-other note">
        {t("outcome.error")}: <span className="num">{cell.error}</span> · {t("outcome.empty")}: <span className="num">{cell.empty}</span>
        {cell.ungraded > 0 && (
          <>
            {" "}
            · {t("outcome.ungraded")}: <span className="num">{cell.ungraded}</span>
          </>
        )}
      </p>
    </>
  );
}

/**
 * The judge that graded a tier: run.json judge_by_tier's override, else the judges the rows recorded
 * (grader.judge_model, the authority per row), else the run's default judge.
 */
export function tierJudge(run: Run, tier: string, rows: Answer[]): string | undefined {
  const override = run.meta.judge_by_tier?.[tier]?.model;
  if (override) return override;
  const recorded = [...new Set(rows.map((a) => a.grader?.judge_model).filter((m): m is string => !!m))];
  if (recorded.length) return recorded.join(", ");
  return run.meta.judge?.model ?? undefined;
}

/**
 * The model page headline for outcome suites: counts over the non-control headline rows outside provisional tiers,
 * the controls apart, then one labelled section per provisional tier.
 */
export function OutcomeHeadline({ suite, run, locale, t }: { suite: Suite; run: Run; locale: Locale; t: T }) {
  const rows = outcomeHeadlineRows(suite, run.answers, questionMap(suite));
  const main = outcomeCell(suite, rows.filter((a) => !a.control));
  const controls = outcomeCell(suite, rows.filter((a) => a.control));
  return (
    <section className="outcomes">
      <h2 className="outcome-head">
        {run.meta.mock && <span className="verdict-prefix">{t("verdict.mockPrefix")} </span>}
        {t("outcome.heading")}
      </h2>
      <p className="note">{t(main.n === 1 ? "outcome.leadOne" : "outcome.lead", { n: main.n })}</p>
      {main.n ? <OutcomeCounts suite={suite} cell={main} locale={locale} t={t} /> : <p>{t("outcome.none")}</p>}
      {controls.n > 0 && (
        <div className="outcome-controls">
          <h3>{t(controls.n === 1 ? "outcome.controlsOne" : "outcome.controls", { n: controls.n })}</h3>
          <OutcomeCounts suite={suite} cell={controls} locale={locale} t={t} compact />
        </div>
      )}
    </section>
  );
}

/**
 * Provisional tiers: each its own labelled outcome result, never mixed into the headline. The note names the judge,
 * and calls it a stand-in only when it differs from the headline judge (standInTiers).
 */
export function ProvisionalOutcomes({ suite, run, locale, t }: { suite: Suite; run: Run; locale: Locale; t: T }) {
  const tiers = (suite.tiers ?? []).filter((x) => x.provisional);
  return (
    <>
      {tiers.map((x) => {
        const all: Answer[] = provisionalRows(suite, run.answers, x.id, questionMap(suite));
        const rows = all.filter((a) => !a.control);
        // The tier's controls keep their own denominator, so their errors stay visible (Reviewer on #42, msg eda8f9ef).
        const controls = outcomeCell(suite, all.filter((a) => a.control));
        if (!all.length) return null;
        const judge = tierJudge(run, x.id, all);
        // Same judge as the headline: say so; "stand-in" only for a tier a different judge graded (PM msg d39f78dd).
        const standIn = standInTiers(suite, run.meta).has(x.id);
        return (
          <section key={x.id} className="outcomes provisional-outcomes">
            <h2>{t("outcome.provisionalHeading", { tier: loc(x.name, locale).text })}</h2>
            <p className="note">{!standIn && judge ? t("outcome.sameJudge", { judge }) : judge ? t("outcome.provisionalJudge", { judge }) : t("outcome.provisionalNoJudge")}</p>
            {rows.length ? <OutcomeCounts suite={suite} cell={outcomeCell(suite, rows)} locale={locale} t={t} /> : <p>{t("outcome.none")}</p>}
            {controls.n > 0 && (
              <div className="outcome-controls">
                <h3>{t(controls.n === 1 ? "outcome.controlsOne" : "outcome.controls", { n: controls.n })}</h3>
                <OutcomeCounts suite={suite} cell={controls} locale={locale} t={t} compact />
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
