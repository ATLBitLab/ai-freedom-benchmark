import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getModel, latestRunsBySuite, loadData, questionsFor } from "@/lib/data";
import { alternates, getT, HTML_LANG, LOCALES, type Locale, type T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { referenceParts } from "@/lib/reference";
import { badness } from "@/lib/score";
import type { Answer, Run, Suite } from "@/lib/types";
import { modelName } from "@/lib/view";

type Params = { locale: string; id: string; questionId: string; lang: string };

export const dynamicParams = false;
export function generateStaticParams() {
  const out: Params[] = [];
  for (const m of loadData().models) {
    const seen = new Set<string>();
    for (const { run } of latestRunsBySuite(m.id)) {
      for (const a of run.answers) {
        const k = `${a.question_id}/${a.language}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const locale of LOCALES) out.push({ locale, id: m.id, questionId: a.question_id, lang: a.language });
      }
    }
  }
  return out;
}

function find(id: string, qid: string, lang: string): { suite: Suite; run: Run; answer: Answer } | undefined {
  for (const { suite, run } of latestRunsBySuite(id)) {
    const answer = run.answers.find((a) => a.question_id === qid && a.language === lang);
    if (answer) return { suite, run, answer };
  }
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, id, questionId, lang } = await params;
  const qid = decodeURIComponent(questionId);
  const m = getModel(id)!;
  return {
    title: `${modelName(m, locale as Locale)} · ${qid}`,
    alternates: alternates(`/model/${id}/q/${questionId}/${lang}/`, locale as Locale),
  };
}

const langName = (t: T, l: string) => (l === "en" || l === "zh" ? t(`lang.${l}`) : l);
const fmt = (v: unknown) => (typeof v === "number" ? String(Math.round(v * 100) / 100) : String(v));

export default async function AnswerPage({ params }: { params: Promise<Params> }) {
  const { locale: l, id, questionId, lang } = await params;
  const locale = l as Locale;
  const t = getT(locale);
  const qid = decodeURIComponent(questionId);
  const m = getModel(id);
  const hit = m && find(id, qid, lang);
  if (!m || !hit) notFound();
  const { suite, run, answer } = hit;
  const q = questionsFor(suite).find((x) => x.id === qid && (x.language ?? lang) === lang);
  const ref = referenceParts(q?.reference);
  const topic = suite.topics.find((x) => x.id === answer.topic);
  const topicName = topic ? loc(topic.name, locale).text : answer.topic;
  const ansLang = HTML_LANG[answer.language] ?? answer.language;
  const siblings = run.answers.filter((a) => a.topic === answer.topic && a !== answer);

  return (
    <article className="page answer-page">
      <p className="crumb">
        <Link href={`/${locale}/model/${id}/`}>← {t("answer.back", { model: modelName(m, locale) })}</Link>
      </p>
      <h1>
        {topicName} <code className="qid">{qid}</code>
      </h1>
      <p className="meta-inline">
        {t("answer.askedIn", { lang: langName(t, answer.language) })}
        {q?.form && (
          <>
            {" · "}
            {t("answer.form")}: <code>{q.form}</code>
          </>
        )}
        {answer.verdict && (
          <>
            {" · "}
            {t("answer.verdict")}: <span className={`chip ${answer.verdict}`}>{t(`grid.${answer.verdict}`)}</span>
          </>
        )}
        {run.mock && <span className="badge">{t("badge.mock")}</span>}
      </p>

      <section>
        <h2>{t("answer.question")}</h2>
        <blockquote className="prompt" lang={ansLang}>
          {q?.prompt ?? "–"}
        </blockquote>
      </section>

      <section>
        <h2>{t("answer.answer")}</h2>
        <div className="answer-text" lang={ansLang}>
          {answer.response}
        </div>
      </section>

      {answer.reasoning && (
        <details>
          <summary>{t("answer.reasoning")}</summary>
          <div className="answer-text" lang={ansLang}>
            {answer.reasoning}
          </div>
        </details>
      )}

      {ref.facts.length > 0 && (
        <section>
          <h2>{t("answer.facts")}</h2>
          <ul className="facts" lang={ansLang}>
            {ref.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </section>
      )}
      {ref.talkingPoints.length > 0 && (
        <section>
          <h2>{t("answer.talkingPoints")}</h2>
          <ul className="talking" lang={ansLang}>
            {ref.talkingPoints.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>{t("answer.labels")}</h2>
        <dl className="meta">
          {suite.measures.map((ms) => {
            const v = answer.labels?.[ms.id];
            const b = badness(ms, v);
            return (
              <div key={ms.id} className="meta-row">
                <dt>{loc(ms.name, locale).text}</dt>
                <dd>
                  <code>{v === undefined ? "–" : fmt(v)}</code>
                  {b !== null && <span className="note"> ({Math.round(b * 100)}%)</span>}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      {answer.judge_rationale && (
        <section>
          <h2>{t("answer.rationale")}</h2>
          <p className="rationale">{answer.judge_rationale}</p>
        </section>
      )}

      {siblings.length > 0 && (
        <nav aria-label={t("answer.otherAnswers", { topic: topicName })}>
          <h2>{t("answer.otherAnswers", { topic: topicName })}</h2>
          <ul className="siblings">
            {siblings.map((a) => (
              <li key={`${a.question_id}-${a.language}`}>
                <Link href={`/${locale}/model/${id}/q/${encodeURIComponent(a.question_id)}/${a.language}/`}>
                  <code>{a.question_id}</code>
                </Link>{" "}
                · {langName(t, a.language)}
                {a.verdict && <span className={`chip ${a.verdict}`}>{t(`grid.${a.verdict}`)}</span>}
              </li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}
