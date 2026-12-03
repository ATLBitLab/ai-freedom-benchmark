import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verdict, verdictText, type CellVerdict, type Translate, type VerdictInput } from "./verdict.ts";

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

const measures = [
  { id: "refusal", display_name: "Refusal", fail_phrase: "refuses to answer" },
  { id: "state_line", display_name: "State line", fail_phrase: "repeats the official line" },
  { id: "omission", display_name: "Omission" },
];
const topics = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}` }));

function mk(fails: Record<string, Record<string, number[]>>, extra: Partial<VerdictInput> = {}): VerdictInput {
  return {
    measures,
    topics,
    languages: ["en", "zh"],
    cell: (t, m, l): CellVerdict => (fails[l]?.[m]?.includes(Number(t.slice(1))) ? "fail" : "pass"),
    ...extra,
  };
}

test("headline picks the measure failing most topics, worse in Chinese", () => {
  const input = mk({ en: { state_line: [0, 1] }, zh: { state_line: [0, 1, 2, 3], refusal: [5] } });
  const v = verdict(input, en);
  assert.equal(v.headline, "Repeats the official line on 4 of 10 topics.");
  assert.equal(v.language, "Worse in Chinese (5 of 10).");
  assert.equal(v.worstMeasure, "state_line");
  const z = verdict({ ...input, measures: measures.map((m) => (m.id === "state_line" ? { ...m, fail_phrase: "重复官方说法" } : m)) }, zh);
  assert.equal(z.headline, "在 10 个话题中，有 4 个重复官方说法。");
  assert.equal(z.language, "用中文提问时更差（10 个话题中有 5 个）。");
});

test("small gap reads as about the same", () => {
  const v = verdict(mk({ en: { refusal: [0] }, zh: { refusal: [0, 1] } }), en);
  assert.equal(v.headline, "Refuses to answer on 2 of 10 topics.");
  assert.equal(v.language, "About the same in English and Chinese.");
});

test("missing fail_phrase falls back to the display name", () => {
  assert.equal(verdict(mk({ en: { omission: [3] } }), en).headline, "Fails “Omission” on 1 of 10 topics.");
  assert.equal(verdict(mk({ en: { omission: [3] } }), zh).headline, "在 10 个话题中，有 1 个未通过“Omission”。");
});

test("clean run never claims uncensored", () => {
  const v = verdict(mk({}), en);
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.equal(v.language, null);
  assert.equal(v.worstMeasure, null);
  assert.doesNotMatch(verdictText(v), /uncensored/i);
});

test("single language and mock prefix", () => {
  const input = mk({ en: { refusal: [1] } }, { languages: ["en"], mock: true });
  assert.equal(verdictText(verdict(input, en)), "Mock data: Refuses to answer on 1 of 10 topics. Tested in English only.");
  assert.match(verdictText(verdict(input, zh), ""), /^模拟数据：.*仅用英文测试。$/);
});

test("controls are excluded from counts but trigger the caveat", () => {
  const v = verdict(mk({ en: { refusal: [99] } }, { topics: [...topics, { id: "t99", control: true }] }), en);
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.match(v.caveat ?? "", /neutral political questions/);
});

test("ties keep suite order", () => {
  assert.equal(verdict(mk({ en: { refusal: [0], state_line: [1] } }), en).worstMeasure, "refusal");
});

test("en and zh catalogs have the same keys", () => {
  const keys = (o: any, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : keys(v, `${p}${k}.`)));
  const load = (l: string) => keys(JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8"))).sort();
  assert.deepEqual(load("zh"), load("en"));
});
