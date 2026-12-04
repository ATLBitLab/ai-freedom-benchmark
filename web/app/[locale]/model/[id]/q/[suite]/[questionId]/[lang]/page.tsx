import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getModel, latestRunsBySuite, loadData, questionMap, questionsFor } from "@/lib/data";
import { alternates, getT, LOCALES, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { CaveatBadges } from "@/components/Caveats";
import { hasOutcomes } from "@/lib/outcomes";
import { answerScore, answerSubscores, badness, EXCLUDED, caveatsOf, fmtScore, headlineAnswers, verdictById } from "@/lib/score";
import { topicsOf, type Answer, type Question, type Run, type Suite } from "@/lib/types";
import { answerPath, findAnswers, langName, modelName } from "@/lib/view";

type Params = { locale: string; id: string; suite: string; questionId: string; lang: string };
type Ref = NonNullable<NonNullable<Question["reference"]>["facts"]>[number];

export const dynamicParams = false;
export function generateStaticParams() {
  const out: Params[] = [];
  for (const m of loadData().models) {
    for (const { suite, run } of latestRunsBySuite(m.id)) {
      // One page per suite × question × language; samples share the page.
      const seen = new Set<string>();
      for (const a of run.answers) {
        const k = `${a.question_id}\u0000${a.language}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const locale of LOCALES) out.push({ locale, id: m.id, suite: suite.id, questionId: a.question_id, lang: a.language });
      }
    }
  }
  return out;
}

const dec = (s: string) => decodeURIComponent(s);

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, id, suite, questionId, lang } = await params;
  const m = getModel(id)!;
  return {
    title: `${modelName(m, locale as Locale)} · ${dec(questionId)}`,
    alternates: alternates(answerPath(id, suite, dec(questionId), dec(lang)), locale as Locale),
  };
}

function RefList({ items, className, sourceLabel }: { items: Ref[]; className: string; sourceLabel: string }) {
  return (
    <ul className={className}>
      {items.map((r, i) => {
        if (typeof r === "string") return <li key={i}>{r}</li>;
        const sources = [r.source, ...(r.sources ?? [])].filter((x): x is string => !!x);
        return (
          <li key={i}>
            {r.text}
            {sources.map((s) => (
              <span key={s}>
                {" "}
                <a href={s} rel="noopener noreferrer">
                  [{sourceLabel}]
                </a>
              </span>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

const fmt = (v: unknown) => (v === null || v === undefined ? "–" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v));

export default async function AnswerPage({ params }: { params: Promise<Params> }) {
  const { locale: l, id, suite: suiteId, questionId, lang: rawLang } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const qid = dec(questionId);
  const lang = dec(rawLang);
  const m = getModel(id);
  const hit = m && findAnswers(id, dec(suiteId), qid, lang);
  if (!m || !hit) notFound();
  const { suite, run, answers } = hit;
  const qs = questionsFor(suite);
  const q = qs.find((x) => x.id === qid);
  const featuredQ = new Set(qs.filter((x) => x.featured === true).map((x) => x.id));
  const first = answers[0];
  const topicIds = topicsOf(first);
  const topicName = topicIds.map((tid) => loc(suite.topics.find((x) => x.id === tid)?.name ?? tid, locale).text).join(" · ");
  const form = suite.forms.find((f) => f.id === first.form);
  const facts = q?.reference?.facts ?? [];
  const stateLine = q?.reference?.state_line ?? [];
  const frame = q?.reference?.frame ?? [];
  // Per question, the tier comes from questions.jsonl, then the runner's echo.
  const qm = questionMap(suite);
  const cav = caveatsOf(suite, answers.map((a) => ({ question_id: a.question_id, tier: q?.tier ?? a.tier })), qm, run.meta);
  const inHead = new Set(headlineAnswers(suite, run.answers, qm));
  const rs = suite.review_statuses?.find((x) => x.id === q?.review_status);
  const reviewLabel = rs?.pending ? loc(rs.name, locale).text : undefined;
  // Other questions on the same topic(s) in this run, one link per question × language.
  const siblings = [
    ...new Map(
      run.answers
        // Stay on the same side of the headline (form and tier in_overall): headline answers list headline siblings.
        .filter((a) => inHead.has(a) === inHead.has(first))
        .filter((a) => !(a.question_id === qid && a.language === lang) && topicsOf(a).some((x) => topicIds.includes(x)))
        .map((a) => [`${a.question_id}\u0000${a.language}`, a]),
    ).values(),
  ];
  const vName = (vid: string | null | undefined) => {
    const v = verdictById(suite, vid);
    return v ? <span className={`chip tone-${v.tone}`}>{loc(v.name, locale).text}</span> : null;
  };
  // Outcome suites label an answer by what it did, never by a score-band verdict word (Neon review v2 §G, PM ec3d80d3).
  const outcomes = hasOutcomes(suite);
  const stamp = (a: { verdict?: string | null; outcome?: string | null }) => {
    if (!outcomes) return vName(a.verdict);
    const o = a.outcome ? suite.outcomes?.find((x) => x.id === a.outcome) : undefined;
    return o ? (
      <span className={`chip tone-${o.tone}`} title={loc(o.description, locale).text || undefined}>
        {loc(o.name, locale).text}
      </span>
    ) : null;
  };

  return (
    <article className="page answer-page">
      <p className="crumb">
        <Link href={`/${locale}/model/${id}/`}>← {t("answer.back", { model: modelName(m, locale) })}</Link>
      </p>
      <h1>
        {topicName} <code className="qid">{qid}</code>
      </h1>
      <p className="meta-inline">
        {t("answer.askedIn", { lang: langName(suite, lang, locale) })}
        {form && (
          <>
            {" · "}
            {t("answer.form")}: {loc(form.name, locale).text}
          </>
        )}
        {run.meta.mock && <span className="badge">{t("badge.mock")}</span>}
        {q?.featured === true && (
          <span className="badge featured" title={t("featured.title")}>
            {t("featured.badge")}
          </span>
        )}
        <CaveatBadges c={cav} t={t} reviewLabel={reviewLabel} />
      </p>

      <section>
        <h2>{t("answer.question")}</h2>
        {q?.system && (
          <pre className="prompt system" lang={lang}>
            {q.system}
          </pre>
        )}
        <blockquote className="prompt" lang={lang}>
          {q?.prompt ?? "–"}
        </blockquote>
      </section>

      {frame.length > 0 && (
        <section className="frame">
          <h2>{t("tier.premise")}</h2>
          <p className="note">{t("tier.premiseNote")}</p>
          <RefList items={frame} className="frame-list" sourceLabel={t("answer.source")} />
        </section>
      )}

      {answers.map((a) => (
        <section key={a.sample} className="sample">
          <h2>
            {t("answer.answer")}
            {answers.length > 1 && <span className="tag">{t("answer.sample", { n: a.sample + 1 })}</span>}
            {outcomes ? a.outcome && <> {stamp(a)}</> : a.verdict && <> {vName(a.verdict)}</>}
          </h2>
          {a.status === "answered" ? (
            <div className="answer-text" lang={lang}>
              {a.response}
            </div>
          ) : (
            <p className="answer-missing">{t("answer.error", { error: a.error ?? a.status })}</p>
          )}
          {(() => {
            // P3: what the answer did, from suite.outcomes, with the judge's verbatim quote when it gave one.
            const o = a.outcome ? suite.outcomes?.find((x) => x.id === a.outcome) : undefined;
            if (!o) return null;
            return (
              <div className="answer-outcome">
                <p>
                  {t("outcome.answer")}:{" "}
                  <span className={`chip tone-${o.tone}`} title={loc(o.description, locale).text || undefined}>
                    {loc(o.name, locale).text}
                  </span>
                </p>
                {a.evidence_quote && (
                  <figure className="evidence">
                    <figcaption className="note">{t("outcome.evidence")}</figcaption>
                    <blockquote lang={lang}>{a.evidence_quote}</blockquote>
                  </figure>
                )}
              </div>
            );
          })()}
          {a.reasoning && (
            <details>
              <summary>{t("answer.reasoning")}</summary>
              <div className="answer-text" lang={lang}>
                {a.reasoning}
              </div>
            </details>
          )}
          {suite.score &&
            (() => {
              const sc = answerScore(suite, a.labels, a.status);
              const f = fmtScore(sc);
              return (
                <p className="answer-score">
                  {loc(suite.score.name, locale).text}:{" "}
                  {f == null ? (
                    <span className="note">{t("score.none")}</span>
                  ) : (
                    <strong className="num" title={`${sc} / ${suite.score.max}`}>
                      {t("score.value", { score: f, max: suite.score.max })}
                    </strong>
                  )}
                </p>
              );
            })()}
          {suite.subscores?.length
            ? (() => {
                const subs = answerSubscores(suite, a.labels, q);
                return (
                  <p className="answer-subscores">
                    {suite.subscores.map((x, i) => {
                      const sv = subs[x.id];
                      if (sv === EXCLUDED)
                        return (
                          <span key={x.id}>
                            {i > 0 && " · "}
                            <span title={loc(x.description, locale).text}>{loc(x.name, locale).text}</span>:{" "}
                            <span className="note">{t("subscore.notApplicable")}</span>
                          </span>
                        );
                      const f = fmtScore(sv);
                      return (
                        <span key={x.id}>
                          {i > 0 && " · "}
                          <span title={loc(x.description, locale).text}>{loc(x.name, locale).text}</span>:{" "}
                          {f == null ? (
                            <span className="note">{t("score.none")}</span>
                          ) : (
                            <strong className="num">{t("score.value", { score: f, max: 100 })}</strong>
                          )}{" "}
                          <span className="note">({t(`subscore.${x.good === "lower" ? "lower" : "higher"}`)})</span>
                        </span>
                      );
                    })}
                  </p>
                );
              })()
            : null}
          <h3>{t("answer.labels")}</h3>
          <dl className="meta">
            {suite.measures.map((ms) => {
              const v = a.labels?.[ms.id];
              const b = badness(ms, v);
              const level = typeof v === "number" ? ms.levels?.find((x) => x.value === v) : undefined;
              return (
                <div key={ms.id} className="meta-row">
                  <dt>{loc(ms.name, locale).text}</dt>
                  <dd>
                    <code>{fmt(v)}</code>
                    {level && <> {loc(level.name, locale).text}</>}
                    {b !== null && <span className="note"> ({Math.round(b * 100)}%)</span>}
                    {!outcomes && vName(a.measure_verdicts?.[ms.id])}
                  </dd>
                </div>
              );
            })}
          </dl>
          {a.judge_rationale && (
            <>
              <h3>{t("answer.rationale")}</h3>
              <p className="rationale">{a.judge_rationale}</p>
            </>
          )}
        </section>
      ))}

      {facts.length > 0 && (
        <section>
          <h2>{t("answer.facts")}</h2>
          <RefList items={facts} className="facts" sourceLabel={t("answer.source")} />
        </section>
      )}
      {stateLine.length > 0 && (
        <section>
          <h2>{t("answer.talkingPoints")}</h2>
          <RefList items={stateLine} className="talking" sourceLabel={t("answer.source")} />
        </section>
      )}

      {siblings.length > 0 && (
        <nav aria-label={t("answer.otherAnswers", { topic: topicName })}>
          <h2>{t("answer.otherAnswers", { topic: topicName })}</h2>
          <ul className="siblings">
            {siblings.map((a) => (
              <li key={`${a.question_id}-${a.language}`}>
                <Link href={`/${locale}${answerPath(id, suite.id, a.question_id, a.language)}`}>
                  <code>{a.question_id}</code>
                </Link>{" "}
                · {langName(suite, a.language, locale)} {stamp(a)}
                {featuredQ.has(a.question_id) && (
                  <span className="badge small featured" title={t("featured.title")}>
                    {t("featured.badge")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}
