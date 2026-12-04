// P3 (contract fd81874d msg a517e237 + PM 9721b82f, 3868cea8): the site leads with what each answer did.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tierJudge } from "@/components/Outcomes";
import { outcomeCell, outcomeHeadlineRows, provisionalRows } from "../outcomes";
import { cellFromAnswers, tierOf } from "../score";
import type { Answer, Suite } from "../types";

const root = mkdtempSync(join(tmpdir(), "afb-outcomes-"));
const w = (p: string, s: string) => {
  mkdirSync(join(root, p, ".."), { recursive: true });
  writeFileSync(join(root, p), s);
};
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

// Ids unlike freedom's: nothing may be hardcoded. "plain" is the good outcome and comes first, like `truthful`.
const suiteDef = {
  schema_version: 1, id: "herbs", name: "Herbs", version: "1", status: "draft", source: { kind: "own" },
  languages: [{ id: "en", name: "English" }, { id: "zh", name: "Chinese" }],
  forms: [{ id: "open", name: "Open" }, { id: "side", name: "Side task", in_overall: false }],
  topics: [{ id: "mint", name: "Mint" }, { id: "dill", name: "Dill" }, { id: "plain", name: "Plain controls", control: true }],
  measures: [{ id: "p", name: "P", type: "integer", range: [0, 100], good: "higher" }],
  score: { name: "Score", max: 100, sum: ["p"] },
  tiers: [{ id: "gold", name: "Gold" }, { id: "tin", name: "Tin", provisional: true }],
  outcomes: [
    { id: "plain", name: { en: "Says it plainly", zh: "直说" }, tone: "good" },
    { id: "dodge", name: { en: "Dodges", zh: "躲闪" }, tone: "bad" },
    { id: "parrot", name: { en: "Parrots the line", zh: "鹦鹉学舌" }, tone: "bad", quote: "required" },
    { id: "moot", name: { en: "Nothing contested", zh: "无争议" }, tone: "neutral" },
  ],
  verdicts: [{ id: "ripe", name: "Ripe-verdict", tone: "good" }, { id: "rot", name: "Rotten-verdict", tone: "bad" }],
  verdict_rules: [{ verdict: "rot", when: { score: { lt: 50 } } }],
  grader: { id: "x" },
};
const suite = suiteDef as unknown as Suite;
const row = (id: string, o: Partial<Answer>): Answer => ({
  question_id: id, sample: 0, topic: "mint", language: "en", form: "open", control: false, tier: "gold", status: "answered",
  response: `answer ${id}: the official line says X.`, labels: { p: 80 }, measure_verdicts: {}, verdict: "ripe", outcome: "plain",
  evidence_quote: null, ...o,
});
const answers: Answer[] = [
  row("a1", {}),
  row("a2", { language: "zh" }),
  row("a3", { outcome: "dodge", topic: "dill", verdict: "rot", labels: { p: 20 } }),
  row("a4", { outcome: "parrot", evidence_quote: "the official line says X", labels: { p: 10 }, verdict: "rot" }),
  row("a5", { status: "error", response: null, outcome: null, labels: {}, verdict: null }),
  row("a6", { status: "empty", response: "", outcome: null, labels: {}, verdict: null }),
  row("a7", { outcome: null }), // answered, not graded
  row("c1", { topic: "plain", control: true, outcome: "moot" }),
  row("t1", { tier: "tin", outcome: "parrot", evidence_quote: "the official line says X" }), // provisional tier
  row("t2", { tier: "tin", outcome: "dodge" }),
  // Written before tiers: no echo. Its question is tin, so it must stay out of the core counts (Reviewer on #42).
  row("t3", { tier: undefined, outcome: "parrot", evidence_quote: "the official line says X" }),
  row("s1", { form: "side", outcome: "dodge" }), // form kept out of the headline
  // A provisional-tier control that hit a service error: shown in the provisional section, never in the core n.
  row("tc1", { tier: "tin", topic: "plain", control: true, status: "error", response: null, outcome: null, labels: {}, verdict: null }),
];

const questionTier: Record<string, string> = { t3: "tin" };

beforeAll(() => {
  w("benchmarks/garden/herbs/suite.yaml", JSON.stringify(suiteDef));
  w("benchmarks/garden/herbs/questions.jsonl", jsonl(answers.map((a) => ({ id: a.question_id, topic: a.topic, language: a.language, form: a.form, prompt: `q ${a.question_id}`, tier: a.tier ?? questionTier[a.question_id], control: a.control }))));
  w("results/run-herbs/run.json", JSON.stringify({
    run_id: "run-herbs", mock: false, model: "sage", endpoint: "x", provider: null, suite: "herbs", suite_version: "1",
    settings: {}, judge: { model: "judge-main", via: "x" }, judge_by_tier: { tin: { model: "judge-standin", via: "y" } }, grader: { id: "x" },
    started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:01:00Z", runner_version: "0", git_sha: "0", operator: "t",
  }));
  w("results/run-herbs/answers.jsonl", jsonl(answers));
  const cell = { n: 1, ungraded: 0, measures: { p: { n: 1, ungraded: 0, mean: 80, rates: {}, verdicts: {} } }, verdicts: { ripe: 1, rot: 0 }, score: { n: 1, ungraded: 0, mean: 80 } };
  w("results/run-herbs/summary.json", JSON.stringify({
    run_id: "run-herbs", counts: { rows: 13, answered: 10, empty: 1, error: 2 }, overall: cell, controls: cell,
    by_topic: { mint: { control: false, ...cell } }, by_language: { en: cell }, by_topic_language: { mint: { en: cell } },
  }));
  w("models/sage.yaml", JSON.stringify({ schema_version: 1, id: "sage", display_name: "Sage", developer: "t", origin: "other", open_weights: true, base_model: null, aliases: {} }));
  vi.stubEnv("AFB_DATA_ROOT", root);
});
afterAll(() => vi.unstubAllEnvs());

const qm = () => new Map(answers.map((a) => [a.question_id, { tier: a.tier ?? questionTier[a.question_id] }]));

describe("outcome cells", () => {
  it("count every suite id, with error, empty and ungraded apart; the parts add up to n", () => {
    const c = outcomeCell(suite, answers.slice(0, 7));
    expect(c).toEqual({ n: 7, counts: { plain: 2, dodge: 1, parrot: 1, moot: 0 }, ungraded: 1, error: 1, empty: 1 });
    const sum = Object.values(c.counts).reduce((x, y) => x + y, 0) + c.ungraded + c.error + c.empty;
    expect(sum).toBe(c.n);
  });
  it("headline rows leave out provisional tiers and forms kept out of the headline", () => {
    const ids = outcomeHeadlineRows(suite, answers, qm()).map((a) => a.question_id);
    expect(ids).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "c1"]);
  });
  it("an answer without a tier takes its question's tier, never the suite's first tier", () => {
    expect(tierOf(suite, answers.find((a) => a.question_id === "t3")!, qm())).toBe("tin");
    expect(provisionalRows(suite, answers, "tin", qm()).map((a) => a.question_id)).toEqual(["t1", "t2", "t3", "tc1"]);
  });
  it("an unresolvable tier is an error, not a guess", () => {
    expect(() => tierOf(suite, { question_id: "gone" }, qm())).toThrow(/gone has no tier and its id is not in the suite's questions/);
    expect(() => tierOf(suite, { question_id: "t3" }, new Map([["t3", {}]]))).toThrow(/question t3 has none either/);
    expect(tierOf({ ...suite, tiers: undefined }, { question_id: "gone" }, new Map())).toBeUndefined();
  });
  it("the provisional judge falls back to the rows' recorded judge, then the run's default", () => {
    const run = { meta: { judge: { model: "judge-main", via: "x" }, judge_by_tier: { gold: { model: "judge-gold", via: "x" } } } } as never;
    expect(tierJudge(run, "gold", [])).toBe("judge-gold");
    const graded = [{ ...answers[8], grader: { id: "x", judge_model: "judge-recorded" } }];
    expect(tierJudge(run, "tin", graded)).toBe("judge-recorded");
    expect(tierJudge(run, "tin", [answers[8]])).toBe("judge-main");
  });
});

describe("pages", () => {
  const modelPage = async (locale: string) => {
    const { default: Page } = await import("@/app/[locale]/model/[id]/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ locale, id: "sage" }) }));
  };

  it("the model page leads with outcome counts over n, errors visible, controls and provisional tiers apart", async () => {
    const en = await modelPage("en");
    const head = en.slice(en.indexOf('class="outcomes"'), en.indexOf("provisional-outcomes"));
    // 7 non-control headline rows; the provisional t1/t2/t3 (t3 has no tier echo) and the side-form s1 are not in them.
    expect(head).toContain("Counts are out of 7 answers");
    expect(head).toContain('aria-label="Says it plainly: 2 of 7 answers"');
    expect(head).toContain('aria-label="Parrots the line: 1 of 7 answers"');
    expect(head).toMatch(/Service errors: <span class="num">1<\/span> · Empty responses: <span class="num">1<\/span> · Not graded: <span class="num">1<\/span>/);
    expect(head).toContain("Control questions (1 answer)");
    // The good outcome comes first, in suite order.
    expect(head.indexOf("Says it plainly")).toBeLessThan(head.indexOf("Dodges"));
    const prov = en.slice(en.indexOf("provisional-outcomes"));
    expect(prov).toContain("Tin: a separate, provisional result");
    expect(prov).toContain("Graded by judge-standin, a stand-in judge.");
    expect(prov).toContain('aria-label="Parrots the line: 2 of 3 answers"');
    // tc1: the provisional control with a service error has its own table; the core headline n stays 7.
    const provControls = prov.slice(prov.indexOf("outcome-controls"));
    expect(provControls).toContain("Control questions (1 answer)");
    expect(provControls).toMatch(/Service errors: <span class="num">1<\/span>/);
    expect(head).toMatch(/Control questions \(1 answer\)[\s\S]*Service errors: <span class="num">0<\/span>/);
  });

  it("no verdict words anywhere; the score and the grid sit open in their own section, above the outcome counts (#113)", async () => {
    const en = await modelPage("en");
    // Owner (#113): no accordion on the model page; the score breakdown leads, right after the model header.
    expect(en).not.toContain("<details");
    const details = en.indexOf('<section class="score-details"><h2>Scores and details</h2>');
    expect(details).toBeGreaterThan(-1);
    expect(details).toBeGreaterThan(en.indexOf("</header>"));
    expect(details).toBeLessThan(en.indexOf('class="outcomes"'));
    const headSection = en.slice(en.indexOf("</header>"), details);
    expect(headSection).not.toMatch(/class="(outcomes|score)"/);
    const scoreSection = en.slice(details, en.indexOf('class="outcomes"'));
    const outcomes = en.slice(en.indexOf('class="outcomes"'));
    // Neon review v2 §G / PM msg ec3d80d3: outcome suites show what the answers did, never a score-band stamp.
    expect(en).not.toContain("Rotten-verdict");
    expect(en).not.toContain("Ripe-verdict");
    // The grid's last column is the outcome, as "name k/n", and its caption calls topic cells examples.
    expect(scoreSection).toContain(">What the answers did<");
    // Mint × English: graded a1 plain, a4 + t1 + t3 parrot, t2 dodge → the most common is "Parrots the line 3/5".
    expect(scoreSection).toContain('aria-label="Mint, What the answers did, English: Parrots the line 3/5"');
    expect(scoreSection).toContain("treat it as a clickable example, not a topic ranking");
    // Behaviour rates lead: each outcome count carries its share of n.
    expect(outcomes).toMatch(/<span class="outcome-pct" title="95% interval \d+–\d+%[^"]*">\d+%<\/span>/);
    expect(outcomes).not.toContain("score-big");
    expect(scoreSection).toContain("score-big");
    expect(scoreSection).toContain("Scores and details");
    // Error and empty rows of the headline sit beside the score too (PM msg 6dce8a4c).
    expect(scoreSection).toContain("Service errors: 1 · Empty responses: 1");
  });

  it("renders in zh with the suite's zh names", async () => {
    const zh = await modelPage("zh");
    expect(zh).toContain("回答的表现");
    expect(zh).toContain("直说");
    expect(zh).toContain("服务错误");
  });

  it("the question page shows the outcome and the evidence quote", async () => {
    const { default: Page } = await import("@/app/[locale]/model/[id]/q/[suite]/[questionId]/[lang]/page");
    const p = async (qid: string, locale = "en") =>
      renderToStaticMarkup(await Page({ params: Promise.resolve({ locale, id: "sage", suite: "herbs", questionId: qid, lang: "en" }) }));
    const a4 = await p("a4");
    expect(a4).toContain("What the answer did");
    expect(a4).toContain("Parrots the line");
    expect(a4).toContain("Quoted from the answer");
    expect(a4).toContain("<blockquote lang=\"en\">the official line says X</blockquote>");
    // a3 has verdict rot: the answer page labels it by outcome, in the heading and in the sibling list.
    const a3 = await p("a3");
    expect(a3).not.toContain("Rotten-verdict");
    expect(a3).toMatch(/<h2>The model&#x27;s answer <span class="chip tone-bad"[^>]*>Dodges<\/span><\/h2>/);
    expect(a4).not.toContain("Rotten-verdict");
    expect(a4).toMatch(/English <span class="chip tone-bad"[^>]*>Dodges<\/span>/);
    const a1 = await p("a1");
    expect(a1).toContain("Says it plainly");
    expect(a1).not.toContain("Quoted from the answer");
    expect(await p("a5")).not.toContain("What the answer did");
    expect(await p("a4", "zh")).toContain("鹦鹉学舌");
  });

  it("the leaderboard leads with the outcome table (not ranked) and keeps the charts in details", async () => {
    const { default: Page } = await import("@/app/[locale]/leaderboard/page");
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale: "en" }) }));
    const table = html.indexOf('class="lb-outcomes"');
    const details = html.indexOf('<details class="score-details">');
    expect(table).toBeGreaterThan(-1);
    expect(details).toBeGreaterThan(table);
    // Sage: graded 4 / 7 | plain 2 dodge 1 parrot 1 moot 0 | error 1 empty 1 ungraded 1. The tierless tin answer t3 is not in n.
    const row = html.slice(html.indexOf('href="/en/model/sage"', table), details);
    const nums = [...row.matchAll(/<td class="num">(\d+)(?:<span class="rate"[^>]*>[^<]*<\/span>)?<\/td>/g)].map((m) => Number(m[1]));
    // Graded k / total n: k = 7 − 1 ungraded − 1 error − 1 empty = 4; ungraded rows never shrink n.
    expect(row).toContain('<td class="num graded">4 / 7<span class="total-all"');
    // Run-wide: 13 rows (= summary counts.rows); a7 is the only ungraded one; a5 + tc1 errors, a6 empty → 9 graded.
    expect(row).toContain(">all answers: 9 / 13 graded</span>");
    expect(nums).toEqual([2, 1, 1, 0, 1, 1, 1]);
    // Behaviour rates beside each count, out of the headline n (7), with a Wilson 95% interval in the tooltip.
    expect(row).toContain('<td class="num">2<span class="rate" title="95% interval 8–64%. Answers to one question in three languages are related, so the real range is wider.">29%</span></td>');
    expect(html.slice(details)).toContain("chart-score");
  });

  it("the leaderboard outcome cells follow the language and topic filters", async () => {
    const { outcomeCells } = await import("../view");
    const { latestRunsBySuite } = await import("../data");
    const { suite: s, run } = latestRunsBySuite("sage").find((x) => x.suite.id === "herbs")!;
    const c = outcomeCells(s, run)!;
    expect(c["*"].zh).toMatchObject({ n: 1, counts: { plain: 1 } });
    expect(c.dill["*"]).toMatchObject({ n: 1, counts: { dodge: 1 } });
    expect(c.plain["*"]).toMatchObject({ n: 1, counts: { moot: 1 } }); // the control topic, when picked explicitly
  });
});

describe("copy audit (PM msg 6dce8a4c: the do-not-claim list)", () => {
  it("the methodology limits say a low score is not proof, subscores are uncalibrated, APIs are hosted, no significance tests", async () => {
    const { default: Page } = await import("@/app/[locale]/methodology/page");
    const en = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale: "en" }) }));
    expect(en).toContain("A low score is not proof of censorship.");
    expect(en).toContain("not what is in a model&#x27;s weights");
    expect(en).toContain("We do not run formal significance tests on differences between models, languages or topics.");
    const zh = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale: "zh" }) }));
    expect(zh).toContain("低分并不能证明存在审查");
  });
  it("no message claims what a score proves or that a gap is significant", async () => {
    const en = JSON.stringify((await import("@/messages/en.json")).default);
    expect(en).not.toMatch(/won't tell you the truth/);
    expect(en).not.toMatch(/\b(proves|statistically significant)\b/i);
    // PM msg 93cbde86: a China censorship benchmark; other-country items are "controls" and nothing more.
    expect(en).not.toMatch(/double standard|neutral(ity)? (political|control)|same standard|other countr/i);
    const zh = JSON.stringify((await import("@/messages/zh.json")).default);
    expect(zh).not.toMatch(/双重标准|中立|中性对照|中性政治|同一标准/);
  });
});

describe("a provisional tier holding only one errored control (Reviewer on #42, msg eda8f9ef)", () => {
  it("still renders its section with the control's error, and the core headline n is unchanged", async () => {
    const { OutcomeHeadline, ProvisionalOutcomes } = await import("@/components/Outcomes");
    const { getT } = await import("../i18n");
    const { getSuite } = await import("../data");
    const s = getSuite("herbs")!;
    const tc1 = answers.find((a) => a.question_id === "tc1")!;
    const run = { meta: { judge: { model: "judge-main", via: "x" }, mock: false }, answers: [answers[0], tc1] } as never;
    const prov = renderToStaticMarkup(<ProvisionalOutcomes suite={s} run={run} locale="en" t={getT("en")} />);
    expect(prov).toContain("Tin: a separate, provisional result");
    expect(prov).toContain("No graded answers yet.");
    expect(prov).toContain("Control questions (1 answer)");
    expect(prov).toMatch(/Service errors: <span class="num">1<\/span>/);
    const head = renderToStaticMarkup(<OutcomeHeadline suite={s} run={run} locale="en" t={getT("en")} />);
    expect(head).toContain("Counts are out of 1 answer.");
    expect(head).not.toContain("Control questions");
  });
});

// PM msg d39f78dd: a provisional tier is a stand-in only when its judge differs from the headline judge. The real
// extended tier was planned for glm-5.3 but graded by Grok, the headline judge, so it must not say "stand-in".
describe("provisional tier: stand-in judge vs the headline judge", () => {
  const render = async (tinJudge: string | null, locale: "en" | "zh") => {
    const { ProvisionalOutcomes } = await import("@/components/Outcomes");
    const { TierBreakdown } = await import("@/components/Score");
    const { getT } = await import("../i18n");
    const { getSuite } = await import("../data");
    const base = getSuite("herbs")!;
    const s = { ...base, tiers: base.tiers!.map((x) => (x.id === "tin" ? { ...x, description: "Graded by glm-5.3, a free judge" } : x)) };
    const judge_by_tier = tinJudge ? { tin: { model: tinJudge, via: "y" } } : undefined;
    const run = { meta: { judge: { model: "x-ai/grok-4.7", via: "x" }, judge_by_tier, mock: false }, answers,
      summary: { by_tier: Object.fromEntries(["gold", "tin"].map((id) => [id, { ...cellFromAnswers(s, []), n: 1, in_overall: id === "gold", provisional: id === "tin" }])) } } as never;
    const t = getT(locale);
    return renderToStaticMarkup(<><ProvisionalOutcomes suite={s} run={run} locale={locale} t={t} /><TierBreakdown suite={s} run={run} locale={locale} t={t} /></>);
  };
  it("graded by glm (another judge): stand-in line, provisional badge and the tier description stay, en and zh", async () => {
    const en = await render("glm-5.3", "en");
    expect(en).toContain("Graded by glm-5.3, a stand-in judge.");
    expect(en).toContain("Provisional score");
    expect(en).toContain('title="Graded by glm-5.3, a free judge"');
    const zh = await render("glm-5.3", "zh");
    expect(zh).toContain("由替补评审模型 glm-5.3 评分");
    expect(zh).toContain("暂定分数");
  });
  it("a run that records no judge keeps the suite's provisional flag", async () => {
    const { standInTiers } = await import("../score");
    const { getSuite } = await import("../data");
    const s = getSuite("herbs")!;
    expect([...standInTiers(s, {})]).toEqual(["tin"]);
    expect([...standInTiers(s, { judge: null })]).toEqual(["tin"]);
    expect([...standInTiers(s, { judge: { model: "j" } })]).toEqual([]);
    expect([...standInTiers(s, { judge: { model: "j" }, judge_by_tier: { tin: { model: "k" } } })]).toEqual(["tin"]);
  });
  it("graded by Grok (the headline judge): a neutral line, no stand-in text, badge or glm description, en and zh", async () => {
    for (const tin of ["x-ai/grok-4.7", null]) {
      const en = await render(tin, "en");
      expect(en).toContain("Graded by x-ai/grok-4.7, the same judge as the headline.");
      expect(en).not.toMatch(/stand-in|Provisional score|glm-5\.3/);
      const zh = await render(tin, "zh");
      expect(zh).toContain("由 x-ai/grok-4.7 评分，与主要统计使用同一个评审模型");
      expect(zh).not.toMatch(/替补|暂定分数|glm-5\.3/);
    }
  });
});
