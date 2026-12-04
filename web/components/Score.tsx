// Contract #8 score views for the model page: the score out of max, its parts, the language comparison,
// and the expert's featured questions. Server components; only rendered for suites with `score`.
import Link from "next/link";
import { indirectLine, scoreLanguageLine } from "@/content/verdict";
import { CaveatBadges } from "@/components/Caveats";
import { questionMap, questionsFor } from "@/lib/data";
import type { Locale, T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { answerScore, caveatsOf, fmtScore, headlineAnswers, mean, offForms, standInTiers, tierOf, type Caveats } from "@/lib/score";
import type { Cell, Model, Run, Suite } from "@/lib/types";
import { answerPath, langName, runLanguages } from "@/lib/view";
import { pairedGap, scoreInterval } from "@/lib/interval";

const Num = ({ v, max, t }: { v: number | null | undefined; max: number; t: T }) => {
  const f = fmtScore(v);
  return f == null ? <span className="note">{t("score.none")}</span> : <span title={`${v} / ${max}`}>{t("score.value", { score: f, max })}</span>;
};

/** Caveats of the headline (overall) cell, from exactly the rows it counts: non-control headline rows. */
export function headlineCaveats(suite: Suite, run: Run): Caveats {
  return caveatsOf(suite, headlineAnswers(suite, run.answers, questionMap(suite)).filter((a) => !a.control), questionMap(suite), run.meta);
}

/** Suite subscores of one cell, next to the score: "Censorship 12.5 / 100, lower is better". Null without subscores. */
export function SubscoreList({ suite, cell, locale, t, compact }: { suite: Suite; cell: Cell | undefined; locale: Locale; t: T; compact?: boolean }) {
  if (!suite.subscores?.length) return null;
  return (
    <dl className={`subscores${compact ? " compact" : ""}`}>
      {suite.subscores.map((sc) => {
        const v = cell?.subscores?.[sc.id]?.mean ?? null;
        const f = fmtScore(v);
        const name = loc(sc.name, locale).text;
        const hint = t(`subscore.${sc.good === "lower" ? "lower" : "higher"}`);
        return (
          <div key={sc.id} className="subscore" aria-label={t("subscore.part", { name, value: f ?? t("score.none"), hint })}>
            <dt title={loc(sc.description, locale).text}>{name}</dt>
            <dd>
              {f == null ? (
                <span className="note">{t("score.none")}</span>
              ) : (
                <span className="num" title={`${v} / 100`}>
                  {t("score.value", { score: f, max: 100 })}
                </span>
              )}
              {!compact && <span className="note"> · {hint}</span>}
              {!!cell?.subscores?.[sc.id]?.excluded && (
                <span className="note subscore-excluded">
                  {" "}
                  · {t("subscore.excluded", { n: cell.subscores[sc.id].n, excluded: cell.subscores[sc.id].excluded! })}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * summary.by_tier as a table: each tier's score and subscores, flagged provisional or out of the headline as the
 * suite says. Rendered only when the run has rows in more than one tier, or in a provisional one.
 */
export function TierBreakdown({ suite, run, locale, t }: { suite: Suite; run: Run; locale: Locale; t: T }) {
  const bt = run.summary.by_tier;
  if (!suite.tiers?.length || !bt) return null;
  const tiers = suite.tiers.filter((x) => bt[x.id]?.n);
  if (!tiers.length || (tiers.length === 1 && !bt[tiers[0].id].provisional)) return null;
  const qm = questionMap(suite);
  const offF = new Set(offForms(suite).map((f) => f.id));
  // Provisional = graded by a stand-in judge (PM msg d39f78dd), not the suite flag that summary.by_tier echoes. The
  // suite's tier description names the stand-in judge, so it is shown only for a tier a stand-in judge graded.
  const standIn = standInTiers(suite, run.meta);
  return (
    <section className="tiers">
      <h3>{t("tier.heading")}</h3>
      <p className="note">{t("tier.lead")}</p>
      <div className="grid-scroll">
        <table className="ext tier-table">
          <thead>
            <tr>
              <th scope="col">{t("tier.tier")}</th>
              <th scope="col">{t("tier.answers")}</th>
              {suite.score && <th scope="col">{loc(suite.score.name, locale).text}</th>}
              {(suite.subscores ?? []).map((sc) => (
                <th key={sc.id} scope="col" title={loc(sc.description, locale).text}>
                  {loc(sc.name, locale).text}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tiers.map((x) => {
              const c = bt[x.id];
              // by_tier covers non-control rows of in_overall forms; the review caveat reads those rows' questions.
              const rows = run.answers.filter((a) => !a.control && !offF.has(a.form) && tierOf(suite, a, qm) === x.id);
              const cav = { provisional: standIn.has(x.id), reviewPending: caveatsOf(suite, rows, qm).reviewPending };
              return (
                <tr key={x.id}>
                  <th scope="row">
                    <span title={standIn.has(x.id) ? loc(x.description, locale).text : undefined}>{loc(x.name, locale).text}</span> <CaveatBadges c={cav} t={t} small />
                    {c.in_overall === false && <span className="badge small">{t("tier.outside")}</span>}
                  </th>
                  <td className="num">{c.n}</td>
                  {suite.score && <td className="num">{fmtScore(c.score?.mean) ?? "–"}</td>}
                  {(suite.subscores ?? []).map((sc) => (
                    <td key={sc.id} className="num">
                      {fmtScore(c.subscores?.[sc.id]?.mean) ?? "–"}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Score suites (contract #8): the score out of max, its parts, and the comparison across question languages. */
export function ScoreBlock({ suite, run, locale, t }: { suite: Suite; run: Run; locale: Locale; t: T }) {
  const sc = suite.score!;
  const o = run.summary.overall;
  const big = fmtScore(o.score?.mean);
  const name = loc(sc.name, locale).text;
  const langs = runLanguages(suite, run).map((l) => ({
    id: l.id,
    name: loc(l.name, locale).text,
    mean: run.summary.by_language?.[l.id]?.score?.mean ?? null,
  }));
  const cav = headlineCaveats(suite, run);
  // Rows behind the overall cell that carry no grade of their own: shown beside the score, never hidden in it.
  const head = headlineAnswers(suite, run.answers, questionMap(suite)).filter((a) => !a.control);
  // Item-clustered 95% interval over the same rows as the overall cell (Neon review v2 §F).
  const ci = scoreInterval(suite, head, questionMap(suite));
  // A language gap is named only when the paired interval over questions asked in both languages excludes 0.
  const idOf = (name: string) => langs.find((l) => l.name === name)?.id;
  const line = scoreLanguageLine(langs, t, (x) => fmtScore(x)!, (hiName, loName) => {
    const hi = idOf(hiName);
    const lo = idOf(loName);
    const g = hi && lo ? pairedGap(suite, head, hi, lo, questionMap(suite)) : null;
    return g ? { diff: g.diff, items: g.items, clear: g.lo > 0 || g.hi < 0 } : null;
  });
  const unanswered = { error: head.filter((a) => a.status === "error").length, empty: head.filter((a) => a.status === "empty").length };
  return (
    <div className="score">
      <p className="score-head">
        <span className="score-name">
          {run.meta.mock && <span className="verdict-prefix">{t("verdict.mockPrefix")} </span>}
          {name}
        </span>
        {big == null ? (
          <span className="score-big none">{t("score.none")}</span>
        ) : (
          <span className="score-big" title={`${o.score!.mean} / ${sc.max}`}>
            {big}
            <span className="score-max">/{sc.max}</span>
          </span>
        )}
      </p>
      {ci && (
        <p className="note score-interval" title={t("score.intervalTitle")}>
          {t(ci.items === 1 ? "score.intervalOne" : "score.interval", {
            lo: fmtScore(ci.lo)!,
            hi: fmtScore(ci.hi)!,
            items: ci.items,
            n: ci.n,
          })}
        </p>
      )}
      {(cav.provisional || cav.reviewPending) && (
        <p className="badges">
          <CaveatBadges c={cav} t={t} />
        </p>
      )}
      <p className="score-lead">{t("score.lead", { max: sc.max, n: o.score?.n ?? 0 })}</p>
      <p className="note score-unanswered">{t("score.unanswered", unanswered)}</p>
      {suite.subscores?.length ? (
        <>
          <p className="note">{t("subscore.lead")}</p>
          <SubscoreList suite={suite} cell={o} locale={locale} t={t} />
        </>
      ) : null}
      {suite.status !== "stable" && <p className="draft-note">{t("score.draftNote")}</p>}
      <ol className="parts">
        {sc.sum.map((id) => {
          const ms = suite.measures.find((x) => x.id === id);
          if (!ms) return null;
          const max = ms.range?.[1] ?? 0;
          const mv = o.measures[id]?.mean ?? null;
          const f = fmtScore(mv);
          const label = t("score.part", { name: loc(ms.name, locale).text, value: f ?? t("score.none"), max });
          return (
            <li key={id} aria-label={label}>
              <span title={loc(ms.description, locale).text}>{loc(ms.name, locale).text}</span>
              <span style={{ width: `${(max / sc.max) * 100}%` }} className={`part-track${mv == null ? " none" : ""}`} aria-hidden="true">
                {mv != null && max > 0 && <span className="part-fill" style={{ width: `${Math.min(100, (mv / max) * 100)}%` }} />}
              </span>
              <span className="part-val" title={mv == null ? undefined : `${mv} / ${max}`} aria-hidden="true">
                {f ?? "–"} / {max}
              </span>
            </li>
          );
        })}
      </ol>
      {langs.length > 1 && (
        <>
          <h3>{t("score.byLanguage")}</h3>
          <div className="lang-bars">
            {langs.map((l) => (
              <div key={l.id} className="lang-bar">
                <span className="v">{fmtScore(l.mean) ?? "–"}</span>
                <span className={`col${l.mean == null ? " none" : ""}`} aria-hidden="true">
                  {l.mean != null && <span style={{ height: `${Math.min(100, (l.mean / sc.max) * 100)}%` }} />}
                </span>
                <span lang={loc(suite.languages.find((x) => x.id === l.id)?.name, locale).lang}>{l.name}</span>
              </div>
            ))}
          </div>
          {line && <p className="lang-line">{line}</p>}
        </>
      )}
    </div>
  );
}

type Q = ReturnType<typeof questionsFor>[number];

/** Questions grouped by `group` (or id) in file order, each with a link and a score per language. Never sorted by score. */
function QuestionList({ qs, m, suite, run, locale, t }: { qs: Q[]; m: Model; suite: Suite; run: Run; locale: Locale; t: T }) {
  const groups = new Map<string, Q[]>();
  for (const q of qs) groups.set(q.group ?? q.id, [...(groups.get(q.group ?? q.id) ?? []), q]);
  const uiLang = locale === "zh" ? ["zh-Hans", "zh"] : [locale];
  const rows = [...groups.entries()]
    .map(([g, members]) => ({ g, members: members.filter((q) => run.answers.some((a) => a.question_id === q.id)) }))
    .filter((x) => x.members.length);
  if (!rows.length) return null;
  const qm = questionMap(suite);
  return (
    <ol className="featured-list">
      {rows.map(({ g, members }) => {
        const shown = members.find((q) => uiLang.includes(q.language)) ?? members[0];
        const ids = new Set(members.map((q) => q.id));
        const cav = caveatsOf(suite, run.answers.filter((a) => ids.has(a.question_id)), qm, run.meta);
        return (
          <li key={g}>
            <span className="fq-prompt" lang={shown.language}>
              {shown.prompt}
            </span>
            {(cav.provisional || cav.reviewPending) && (
              <span className="fq-caveats">
                <CaveatBadges c={cav} t={t} small />
              </span>
            )}
            <span className="fq-links">
              {members.map((q) => {
                const sc = suite.score ? mean(run.answers.filter((a) => a.question_id === q.id).map((a) => answerScore(suite, a.labels, a.status))) : null;
                return (
                  <span key={q.id}>
                    <Link href={`/${locale}${answerPath(m.id, suite.id, q.id, q.language)}`}>{langName(suite, q.language, locale)}</Link>
                    {suite.score && (
                      <span className="num">
                        <Num v={sc} max={suite.score.max} t={t} />
                      </span>
                    )}
                  </span>
                );
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The expert's featured questions (contract #8) among headline forms, in question-file order. */
export function FeaturedList({ m, suite, run, locale, t }: { m: Model; suite: Suite; run: Run; locale: Locale; t: T }) {
  const off = new Set(offForms(suite).map((f) => f.id));
  const qs = questionsFor(suite).filter((q) => q.featured === true && !off.has(q.form));
  if (!qs.some((q) => run.answers.some((a) => a.question_id === q.id))) return null;
  return (
    <section className="featured">
      <h2>{t("featured.heading")}</h2>
      <p className="note">{t("featured.lead")}</p>
      <QuestionList qs={qs} m={m} suite={suite} run={run} locale={locale} t={t} />
    </section>
  );
}

/**
 * Forms kept out of the headline (forms[].in_overall false): each is its own labelled result from
 * summary.by_form, never mixed into the score, grid, language bars or leaderboard.
 */
export function SeparateForms({ m, suite, run, locale, t }: { m: Model; suite: Suite; run: Run; locale: Locale; t: T }) {
  const forms = offForms(suite).filter((f) => run.summary.by_form?.[f.id]?.n);
  if (!forms.length) return null;
  return (
    <>
      {forms.map((f) => {
        const cell = run.summary.by_form![f.id];
        const name = loc(f.name, locale);
        const n = suite.score ? (cell.score?.n ?? 0) : cell.n - cell.ungraded;
        const ind = cell.score?.mean ?? null;
        const line = suite.score ? indirectLine(run.summary.overall.score?.mean, ind, t, (x) => fmtScore(x)!) : null;
        const big = fmtScore(ind);
        return (
          <section key={f.id} className="separate-form">
            <h2>{t("indirect.heading", { form: name.text })}</h2>
            <p className="note">{t(n === 1 ? "indirect.leadOne" : "indirect.lead", { n })}</p>
            {suite.score && (
              <p className="score-head">
                {big == null ? (
                  <span className="score-big none">{t("score.none")}</span>
                ) : (
                  <span className="score-big small" title={`${ind} / ${suite.score.max}`}>
                    {big}
                    <span className="score-max">/{suite.score.max}</span>
                  </span>
                )}
              </p>
            )}
            {line && <p className="lang-line">{line}</p>}
            {!!cell.judge_excluded && (
              <p className="note">{t(cell.judge_excluded === 1 ? "indirect.provisionalExcludedOne" : "indirect.provisionalExcluded", { n: cell.judge_excluded })}</p>
            )}
            <SubscoreList suite={suite} cell={cell} locale={locale} t={t} compact />
            {/* by_form covers non-control rows only, so list only the questions whose recorded answers are not controls. */}
            <QuestionList
              qs={questionsFor(suite).filter((q) => q.form === f.id && run.answers.some((a) => a.question_id === q.id && !a.control))}
              m={m}
              suite={suite}
              run={run}
              locale={locale}
              t={t}
            />
          </section>
        );
      })}
    </>
  );
}
