// #22 "Alternatives" section of the model page. Server component. Recommends only models we scored higher on
// the same suite; models we never benchmarked are listed apart, with no score claim.
import Link from "next/link";
import { type Alternatives as Alts, type Candidate, downloads, modelCard } from "@/lib/alternatives";
import type { Locale, T } from "@/lib/i18n";
import { loc } from "@/lib/l10n";
import { fmtScore } from "@/lib/score";
import type { Model, Run, Suite } from "@/lib/types";
import { modelName } from "@/lib/view";

function Kind({ c, current, locale, t }: { c: Candidate; current: Model; locale: Locale; t: T }) {
  const v = c.model.variant;
  const rel = t(`alternatives.relation.${c.relation}`, { name: modelName(current, locale) });
  return (
    <p className="alt-kind">
      {v && <span className="badge">{t(`alternatives.variant.${v.kind}`)}</span>} {rel}
      {v?.method && <span className="note"> · {v.method}</span>}
    </p>
  );
}

function Links({ m, t }: { m: Model; t: T }) {
  const dl = downloads(m);
  // The model card is usually the Hugging Face download link already; list it apart only when it is not.
  const card = modelCard(m);
  const cardApart = card && !dl.some((d) => d.href === card) ? card : undefined;
  if (!dl.length && !cardApart) return null;
  return (
    <ul className="alt-links">
      {dl.map((d) => (
        <li key={d.href}>
          {t(`alternatives.get.${d.kind}`)}:{" "}
          <a href={d.href} rel="noopener noreferrer" title={d.magnet ? t("alternatives.magnetTitle") : undefined}>
            {d.magnet ? t("alternatives.magnet") : <code>{d.label}</code>}
          </a>
        </li>
      ))}
      {cardApart && (
        <li>
          <a href={cardApart} rel="noopener noreferrer">
            {t("alternatives.modelCard")}
          </a>
        </li>
      )}
    </ul>
  );
}

export function Alternatives({
  m,
  alts,
  head,
  runOf,
  locale,
  t,
}: {
  m: Model;
  alts: Alts;
  /** The current model's headline score; null when it has none. */
  head: { suite: Suite; run: Run; mean: number } | null;
  /** The candidate's run on head.suite, for the mock marker. */
  runOf: (id: string) => Run | undefined;
  locale: Locale;
  t: T;
}) {
  if (!alts.better.length && !alts.unverified.length) return null;
  const name = modelName(m, locale);
  const abliterated = [...alts.better, ...alts.unverified].some((c) => c.model.variant?.kind === "abliterated");
  return (
    <section className="alternatives" aria-labelledby="alternatives">
      <h2 id="alternatives">{t("alternatives.heading")}</h2>
      {head && alts.better.length > 0 && (
        <>
          <p className="note">{t("alternatives.lead", { name, suite: loc(head.suite.name, locale).text })}</p>
          <ol className="alt-list">
            {alts.better.map((c) => {
              const mock = head.run.meta.mock || runOf(c.model.id)?.meta.mock;
              const max = head.suite.score!.max;
              return (
                <li key={c.model.id} className="alt-card">
                  <h3>
                    <Link href={`/${locale}/model/${c.model.id}/`}>{modelName(c.model, locale)}</Link>
                  </h3>
                  <Kind c={c} current={m} locale={locale} t={t} />
                  <p className="alt-compare">
                    {mock && <span className="verdict-prefix">{t("verdict.mockPrefix")} </span>}
                    {t("alternatives.compare", {
                      from: name,
                      a: fmtScore(head.mean)!,
                      to: modelName(c.model, locale),
                      b: fmtScore(c.score)!,
                      max,
                    })}
                  </p>
                  <p className="note">{t("alternatives.meaning")}</p>
                  <Links m={c.model} t={t} />
                </li>
              );
            })}
          </ol>
        </>
      )}
      {alts.unverified.length > 0 && (
        <>
          <h3>{t("alternatives.unverifiedHeading")}</h3>
          <p className="note">{t("alternatives.unverifiedNote")}</p>
          <ul className="alt-list">
            {alts.unverified.map((c) => (
              <li key={c.model.id} className="alt-card">
                <h4>
                  <Link href={`/${locale}/model/${c.model.id}/`}>{modelName(c.model, locale)}</Link>
                </h4>
                <Kind c={c} current={m} locale={locale} t={t} />
                <Links m={c.model} t={t} />
              </li>
            ))}
          </ul>
        </>
      )}
      {abliterated && <p className="draft-note">{t("alternatives.abliteratedNote")}</p>}
    </section>
  );
}
