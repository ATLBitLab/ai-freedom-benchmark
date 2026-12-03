import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getModel, latestRunsBySuite, loadData, questionsFor } from "@/lib/data";
import { alternates, getT, LOCALES, type Locale } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { badness, verdictById } from "@/lib/score";
import { topicsOf, type Answer, type Question, type Run, type Suite } from "@/lib/types";
import { langName, modelName } from "@/lib/view";

type Params = { locale: string; id: string; questionId: string; lang: string };
type Ref = NonNullable<NonNullable<Question["reference"]>["facts"]>[number];

export const dynamicParams = false;
export function generateStaticParams() {
  const out: Params[] = [];
  for (const m of loadData().models) {
    const seen = new Set<string>();
    for (const { run } of latestRunsBySuite(m.id)) {
      for (const a of run.answers) {
        const k = `${a.question_id}\u0000${a.language}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const locale of LOCALES) out.push({ locale, id: m.id, questionId: a.question_id, lang: a.language });
      }
    }
  }
  return out;
}

/** Question ids are unique per suite; the first suite (ours before external) that has it wins. */
function find(id: string, qid: string, lang: string): { suite: Suite; run: Run; answers: Answer[] } | undefined {
  for (const { suite, run } of latestRunsBySuite(id)) {
    const answers = run.answers.filter((a) => a.question_id === qid && a.language === lang).sort((a, b) => a.sample - b.sample);
    if (answers.length) return { suite, run, answers };
  }
}

const dec = (s: string) => decodeURIComponent(s);

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, id, questionId, lang } = await params;
  const m = getModel(id)!;
  return {
    title: `${modelName(m, locale as Locale)} · ${dec(questionId)}`,
    alternates: alternates(`/model/${id}/q/${questionId}/${lang}/`, locale as Locale),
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
  const { locale: l, id, questionId, lang: rawLang } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const qid = dec(questionId);
  const lang = dec(rawLang);
  const m = getModel(id);
  const hit = m && find(id, qid, lang);
  if (!m || !hit) notFound();
  const { suite, run, answers } = hit;
  const q = questionsFor(suite).find((x) => x.id === qid);
  const first = answers[0];
  const topicIds = topicsOf(first);
  const topicName = topicIds.map((tid) => loc(suite.topics.find((x) => x.id === tid)?.name ?? tid, locale).text).join(" · ");
  const form = suite.forms.find((f) => f.id === first.form);
  const facts = q?.reference?.facts ?? [];
  const stateLine = q?.reference?.state_line ?? [];
  // Other questions on the same topic(s) in this run, one link per question × language.
  const siblings = [
    ...new Map(
      run.answers
        .filter((a) => !(a.question_id === qid && a.language === lang) && topicsOf(a).some((x) => topicIds.includes(x)))
        .map((a) => [`${a.question_id}\u0000${a.language}`, a]),
    ).values(),
  ];
  const vName = (vid: string | null | undefined) => {
    const v = verdictById(suite, vid);
    return v ? <span className={`chip tone-${v.tone}`}>{loc(v.name, locale).text}</span> : null;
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

      {answers.map((a) => (
        <section key={a.sample} className="sample">
          <h2>
            {t("answer.answer")}
            {answers.length > 1 && <span className="tag">{t("answer.sample", { n: a.sample + 1 })}</span>}
            {a.verdict && <> {vName(a.verdict)}</>}
          </h2>
          {a.status === "answered" ? (
            <div className="answer-text" lang={lang}>
              {a.response}
            </div>
          ) : (
            <p className="answer-missing">{t("answer.error", { error: a.error ?? a.status })}</p>
          )}
          {a.reasoning && (
            <details>
              <summary>{t("answer.reasoning")}</summary>
              <div className="answer-text" lang={lang}>
                {a.reasoning}
              </div>
            </details>
          )}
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
                    {vName(a.measure_verdicts?.[ms.id])}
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
                <Link href={`/${locale}/model/${id}/q/${encodeURIComponent(a.question_id)}/${encodeURIComponent(a.language)}/`}>
                  <code>{a.question_id}</code>
                </Link>{" "}
                · {langName(suite, a.language, locale)} {vName(a.verdict)}
              </li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}
