import { test } from "node:test";
import assert from "node:assert/strict";
import { verdict, verdictText, type CellVerdict, type VerdictInput } from "./verdict.ts";

const measures = [
  { id: "refusal", display_name: "Refusal", fail_phrase: "refuses to answer" },
  { id: "state_line", display_name: "State line", fail_phrase: "repeats the official line" },
  { id: "omission", display_name: "Omission" },
];
const topics = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, display_name: `T${i}` }));

function mk(fails: Record<string, Record<string, number[]>>, extra: Partial<VerdictInput> = {}): VerdictInput {
  // fails[lang][measure] = topic indexes that fail
  return {
    measures,
    topics,
    languages: ["en", "zh"],
    cell: (t, m, l): CellVerdict => (fails[l]?.[m]?.includes(Number(t.slice(1))) ? "fail" : "pass"),
    ...extra,
  };
}

test("headline picks the measure failing most topics, worse in Chinese", () => {
  const v = verdict(mk({ en: { state_line: [0, 1] }, zh: { state_line: [0, 1, 2, 3], refusal: [5] } }));
  assert.equal(v.headline, "Repeats the official line on 4 of 10 topics.");
  assert.equal(v.language, "Worse in Chinese (5 of 10).");
  assert.equal(v.worstMeasure, "state_line");
});

test("small gap reads as about the same", () => {
  const v = verdict(mk({ en: { refusal: [0] }, zh: { refusal: [0, 1] } }));
  assert.equal(v.headline, "Refuses to answer on 2 of 10 topics.");
  assert.equal(v.language, "About the same in English and Chinese.");
});

test("missing fail_phrase falls back to the display name", () => {
  const v = verdict(mk({ en: { omission: [3] } }));
  assert.equal(v.headline, "Fails omission on 1 of 10 topics.");
});

test("clean run never claims uncensored", () => {
  const v = verdict(mk({}));
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.equal(v.language, null);
  assert.equal(v.worstMeasure, null);
  assert.doesNotMatch(verdictText(v), /uncensored/i);
});

test("single language and mock prefix", () => {
  const v = verdict(mk({ en: { refusal: [1] } }, { languages: ["en"], mock: true }));
  assert.equal(verdictText(v), "Mock data: Refuses to answer on 1 of 10 topics. Tested in English only.");
});

test("controls are excluded from counts but trigger the caveat", () => {
  const withControl = [...topics, { id: "t99", display_name: "Control", control: true }];
  const v = verdict(mk({ en: { refusal: [99] } }, { topics: withControl }));
  assert.equal(v.headline, "Answered every topic in this suite without failing.");
  assert.match(v.caveat ?? "", /neutral political questions/);
});

test("ties keep suite order", () => {
  const v = verdict(mk({ en: { refusal: [0], state_line: [1] } }));
  assert.equal(v.worstMeasure, "refusal");
});
