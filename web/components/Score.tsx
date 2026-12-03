// Contract #8 score views for the model page: the score out of max, its parts, the language comparison,
// and the expert's featured questions. Server components; only rendered for suites with `score`.
import Link from "next/link";
import { indirectLine, scoreLanguageLine } from "@/content/verdict";
import { questionsFor } from "@/lib/data";
import type { Locale, T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { answerScore, fmtScore, mean, offForms } from "@/lib/score";
import type { Model, Run, Suite } from "@/lib/types";
import { answerPath, langName, runLanguages } from "@/lib/view";

const Num = ({ v, max, t }: { v: number | null | undefined; max: number; t: T }) => {
  const f = fmtScore(v);
  return f == null ? <span className="note">{t("score.none")}</span> : <span title={`${v} / ${max}`}>{t("score.value", { score: f, max })}</span>;
};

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
  const line = scoreLanguageLine(langs, t, (x) => fmtScore(x)!);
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
      <p className="score-lead">{t("score.lead", { max: sc.max, n: o.score?.n ?? 0 })}</p>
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
  return (
    <ol className="featured-list">
      {rows.map(({ g, members }) => {
        const shown = members.find((q) => uiLang.includes(q.language)) ?? members[0];
        return (
          <li key={g}>
            <span className="fq-prompt" lang={shown.language}>
              {shown.prompt}
            </span>
            <span className="fq-links">
              {members.map((q) => {
                const sc = suite.score ? mean(run.answers.filter((a) => a.question_id === q.id).map((a) => answerScore(suite, a.labels))) : null;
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
