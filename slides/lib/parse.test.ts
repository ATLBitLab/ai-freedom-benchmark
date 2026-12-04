import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { factKeys, missingFacts, parseDeck, parseInline } from "./parse.ts";

test("inline: redaction, facts, nesting", () => {
  assert.deepEqual(parseInline("a [[b {{score:x:en}}]] **c** *d* `e`"), [
    { t: "text", v: "a " },
    { t: "redact", v: [{ t: "text", v: "b " }, { t: "fact", key: "score:x:en" }] },
    { t: "text", v: " " },
    { t: "strong", v: [{ t: "text", v: "c" }] },
    { t: "text", v: " " },
    { t: "em", v: [{ t: "text", v: "d" }] },
    { t: "text", v: " " },
    { t: "code", v: "e" },
  ]);
});

test("slides, attribute blocks, notes and charts", () => {
  const s = parseDeck(`---
layout: title
kicker: Hi
---
# One [[two]]

- a
- b
  continued

Notes:
Say this.

Then that.
---
# Second
\`\`\`chart
models: m1, m2
langs: en, zh-Hans
\`\`\`
---
redact: censor
---
# Third [[x]]
`);
  assert.equal(s.length, 3);
  assert.deepEqual(s[0].attrs, { layout: "title", kicker: "Hi" });
  assert.equal(s[0].redact, "lift");
  assert.equal(s[0].notes, "Say this.\n\nThen that.");
  assert.deepEqual(s[0].blocks[1], { t: "ul", items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b continued" }]] });
  assert.equal(s[1].redact, "none");
  assert.deepEqual(s[1].blocks[1], { t: "chart", models: ["m1", "m2"], langs: ["en", "zh-Hans"] });
  assert.equal(s[2].redact, "censor");
  assert.deepEqual(factKeys([s[1]]), ["name:m1", "score:m1:en", "score:m1:zh-Hans", "name:m2", "score:m2:en", "score:m2:zh-Hans"]);
});

test("a body chunk with unknown keys is not mistaken for attributes", () => {
  const s = parseDeck("---\nnote: this is text\n---\n# x");
  assert.equal(s.length, 2);
});

test("bad redact mode fails", () => {
  assert.throws(() => parseDeck("---\nredact: maybe\n---\n# x [[y]]"), /redact must be/);
});

test("an unclosed fence is an error with its line, not a silently dropped slide", () => {
  assert.throws(() => parseDeck("# one\n```chart\nmodels: a\n---\n# two\n"), /line 2: ``` fence is never closed/);
  // Indented fences count the same in the splitter and the body parser.
  const s = parseDeck("# one\n  ```chart\n  models: a\n  langs: en\n  ```\n---\n# two\n");
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].blocks[1], { t: "chart", models: ["a"], langs: ["en"] });
});

test("missing facts are reported", () => {
  assert.deepEqual(missingFacts(parseDeck("# {{a}} {{b}}"), { a: 1 }), ["b"]);
});

for (const name of ["deck.md", "example.md"]) {
  const url = new URL(`../${name}`, import.meta.url);
  test(`${name} parses and every slide has a headline`, { skip: !existsSync(url) }, () => {
    const s = parseDeck(readFileSync(url, "utf8"));
    assert.ok(s.length > 0);
    for (const x of s) assert.ok(x.blocks.some((b) => b.t === "h1"), `slide ${x.n} has no # headline`);
  });
}
