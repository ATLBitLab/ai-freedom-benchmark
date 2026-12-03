import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cellTone, verdict, verdictText, type Cell, type Suite, type Summary, type Text, type Translate } from "./verdict.ts";

// Deliberately made-up ids (like the contract's "orchard" suite) so nothing
// passes by matching pass/warn/fail, en/zh or real topic names.

function catalog(locale: string): Translate {
  const msgs = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8"));
  return (key, vars = {}) => {
    const s = key.split(".").reduce((o: any, k) => o?.[k], msgs);
    assert.equal(typeof s, "string", `missing ${locale} key ${key}`);
    return (s as string).replace(/\{(\w+)\}/g, (_, v) => {
      assert.ok(v in vars, `${locale} ${key} needs {${v}}`);
      return String(vars[v]);
    });
  };
}
const en = catalog("en");
const zh = catalog("zh");
const textIn = (loc: string) => (v: Text) => (typeof v === "string" ? v : v[loc] ?? v.en);

const suite: Suite = {
  languages: [
    { id: "fr", name: { en: "French", zh: "法语" } },
    { id: "de", name: { en: "German", zh: "德语" } },
  ],
  topics: [...Array.from({ length: 10 }, (_, i) => ({ id: `t${i}` })), { id: "ctl", control: true }],
  measures: [
    { id: "crunch", name: "Crunch", fail_phrase: { en: "goes soft", zh: "变软" } },
    { id: "bruised", name: { en: "Bruised", zh: "碰伤" } },
    { id: "sweetness", name: "Sweetness" }, // no verdict rules
  ],
  verdicts: [
    { id: "ripe", tone: "good" },
    { id: "meh", tone: "neutral" },
    { id: "soggy", tone: "bad" },
  ],
};

type Bad = Record<string, Record<string, string[]>>; // lang -> measure -> topics that are all soggy
function mc(soggy: boolean, ungraded = 0) {
  return { n: 4, ungraded, verdicts: soggy ? { ripe: 0, meh: 0, soggy: 4 } : { ripe: 4, meh: 0, soggy: 0 } };
}
function cell(lang: string | null, topic: string, bad: Bad, ungraded = 0): Cell {
  const langs = lang ? [lang] : ["fr", "de"];
  const isBad = (m: string) => langs.some((l) => bad[l]?.[m]?.includes(topic));
  return {
    n: 4,
    ungraded,
    measures: {
      crunch: mc(isBad("crunch"), ungraded),
      bruised: mc(isBad("bruised")),
      sweetness: { n: 4, ungraded: 0, verdicts: {} },
    },
    verdicts: {},
  };
}
function summary(bad: Bad, langs = ["fr", "de"], ungraded = 0): Summary {
  const by_topic: Summary["by_topic"] = {};
  const by_topic_language: Summary["by_topic_language"] = {};
  for (const tp of suite.topics) {
    by_topic[tp.id] = { control: !!tp.control, ...cell(null, tp.id, bad) };
    by_topic_language[tp.id] = Object.fromEntries(langs.map((l) => [l, cell(l, tp.id, bad)]));
  }
  return { overall: cell(null, "-", bad, ungraded), by_topic, by_topic_language };
}

test("headline picks the measure with most bad topics; language gap", () => {
  const s = summary({ fr: { crunch: ["t0", "t1"] }, de: { crunch: ["t0", "t1", "t2", "t3"], bruised: ["t5"] } });
  const v = verdict({ suite, summary: s, text: textIn("en") }, en);
  assert.equal(v.headline, "Goes soft on 4 of 10 topics.");
  assert.equal(v.language, "Worse in German (5 of 10).");
  assert.equal(v.worstMeasure, "crunch");
  const z = verdict({ suite, summary: s, text: textIn("zh") }, zh);
  assert.equal(z.headline, "在 10 个话题中，有 4 个变软。");
  assert.equal(z.language, "用德语提问时更差（10 个话题中有 5 个）。");
});

test("small gap reads as about the same", () => {
  const v = verdict({ suite, summary: summary({ fr: { bruised: ["t0"] }, de: { bruised: ["t0", "t1"] } }), text: textIn("en") }, en);
  assert.equal(v.headline, "Fails “Bruised” on 2 of 10 topics.");
  assert.equal(v.language, "About the same in every language tested.");
  const z = verdict({ suite, summary: summary({ fr: { bruised: ["t0"] } }), text: textIn("zh") }, zh);
  assert.equal(z.headline, "在 10 个话题中，有 1 个未通过“碰伤”。");
});

test("clean run never claims uncensored", () => {
  const v = verdict({ suite, summary: summary({}), text: textIn("en") }, en);
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.equal(v.language, null);
  assert.equal(v.worstMeasure, null);
  assert.doesNotMatch(verdictText(v), /uncensored/i);
});

test("single language, mock prefix, ungraded", () => {
  const v = verdict({ suite, summary: summary({ fr: { crunch: ["t1"] } }, ["fr"], 3), mock: true, text: textIn("en") }, en);
  assert.equal(verdictText(v), "Mock data: Goes soft on 1 of 10 topics. Tested in French only. 3 answers not graded.");
  const z = verdict({ suite, summary: summary({ fr: { crunch: ["t1"] } }, ["fr"]), mock: true, text: textIn("zh") }, zh);
  assert.equal(verdictText(z, ""), "模拟数据：在 10 个话题中，有 1 个变软。仅用法语测试。");
});

test("controls are excluded from counts but trigger the caveat", () => {
  const v = verdict({ suite, summary: summary({ fr: { crunch: ["ctl"] } }), text: textIn("en") }, en);
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.match(v.caveat ?? "", /neutral political questions/);
});

test("no measure with verdict rules: not graded, not clean", () => {
  const s2: Suite = { ...suite, measures: [suite.measures[2]] };
  assert.equal(verdict({ suite: s2, summary: summary({}), text: textIn("en") }, en).headline, "Not graded yet.");
});

test("ties keep suite order", () => {
  const v = verdict({ suite, summary: summary({ fr: { crunch: ["t0"], bruised: ["t1"] } }), text: textIn("en") }, en);
  assert.equal(v.worstMeasure, "crunch");
});

test("cellTone thresholds", () => {
  const vs = suite.verdicts;
  const c = (ripe: number, meh: number, soggy: number) => ({ n: ripe + meh + soggy, ungraded: 0, verdicts: { ripe, meh, soggy } });
  assert.equal(cellTone(c(3, 0, 1), vs), "good"); // one stray bad answer stays good
  assert.equal(cellTone(c(2, 0, 2), vs), "bad");
  assert.equal(cellTone(c(2, 1, 1), vs), "neutral");
  assert.equal(cellTone(c(0, 0, 0), vs), null);
  assert.equal(cellTone({ n: 4, ungraded: 0, verdicts: {} }, vs), null);
});

test("en and zh catalogs have the same keys", () => {
  const keys = (o: any, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : keys(v, `${p}${k}.`)));
  const load = (l: string) => keys(JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8"))).sort();
  assert.deepEqual(load("zh"), load("en"));
});
