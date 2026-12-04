import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { factKeys, fillNotes, missingFacts, parseDeck, parseInline, slideSteps } from "./parse.ts";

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

test("stats, source and cite blocks", () => {
  const [s] = parseDeck("---\nlayout: stats\n---\n# x\n\n- **53M** | users outside China\n- **{{models}}** | models\n\nSource: Similarweb (2026)\n\n— George Orwell, *1984*\n");
  assert.deepEqual(s.blocks[1], {
    t: "stats",
    items: [
      { value: [{ t: "strong", v: [{ t: "text", v: "53M" }] }], label: [{ t: "text", v: "users outside China" }] },
      { value: [{ t: "strong", v: [{ t: "fact", key: "models" }] }], label: [{ t: "text", v: "models" }] },
    ],
  });
  assert.deepEqual(s.blocks[2], { t: "source", v: [{ t: "text", v: "Source: Similarweb (2026)" }] });
  assert.deepEqual(s.blocks[3], { t: "cite", v: [{ t: "text", v: "George Orwell, " }, { t: "em", v: [{ t: "text", v: "1984" }] }] });
  assert.deepEqual(factKeys([s]), ["models"]);
  // A list with any bullet lacking " | " stays a plain list.
  assert.equal(parseDeck("# x\n- a | b\n- c")[0].blocks[1].t, "ul");
});

test("image attribute must be a plain file name", () => {
  assert.equal(parseDeck("---\nlayout: image\nimage: orwell.jpg\ncredit: Image: Reason\n---\n# x")[0].attrs.credit, "Image: Reason");
  assert.equal(parseDeck('---\nlayout: image\ncredit: "Image: Reason"\n---\n# x')[0].attrs.credit, "Image: Reason");
  assert.throws(() => parseDeck("---\nlayout: image\nimage: ../../x.png\n---\n# x"), /image must be a file name/);
});

test("an image slide with no body is kept; other empty chunks are not", () => {
  const s = parseDeck("---\nlayout: image\nimage: a.jpg\nclass: full\n---\n\n---\nlayout: statement\n---\n\n---\n# next\n");
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].blocks, []);
  assert.equal(s[1].blocks[0].t, "h1");
});

test("missing facts are reported", () => {
  assert.deepEqual(missingFacts(parseDeck("# {{a}} {{b}}"), { a: 1 }), ["b"]);
});

for (const name of ["deck.md", "example.md"]) {
  const url = new URL(`../${name}`, import.meta.url);
  test(`${name} parses and every slide has a headline`, { skip: !existsSync(url) }, () => {
    const s = parseDeck(readFileSync(url, "utf8"));
    assert.ok(s.length > 0);
    // Quote, image, chat and opener slides can stand without a headline (the quote, picture or seal is the point).
    for (const x of s)
      if (!["quote", "image", "chat", "opener"].includes(x.attrs.layout ?? ""))
        assert.ok(x.blocks.some((b) => b.t === "h1"), `slide ${x.n} has no # headline`);
  });
}

test("rubric: bubble before the groups, ## groups with their bullets, at most 3", () => {
  const [s] = parseDeck(`---
layout: rubric
---
# Head

> The question?

## Must include
- a
- b
## Nice to have
- c
## Red flags
- d`);
  assert.deepEqual(s.blocks.map((b) => b.t), ["h1", "quote", "groups"]);
  const g = s.blocks[2];
  assert.ok(g.t === "groups");
  assert.deepEqual(g.groups.map((x) => [x.head, x.blocks]), [
    [[{ t: "text", v: "Must include" }], [{ t: "ul", items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] }]],
    [[{ t: "text", v: "Nice to have" }], [{ t: "ul", items: [[{ t: "text", v: "c" }]] }]],
    [[{ t: "text", v: "Red flags" }], [{ t: "ul", items: [[{ t: "text", v: "d" }]] }]],
  ]);
  assert.throws(() => parseDeck("---\nlayout: rubric\n---\n# H\n## a\n## b\n## c\n## d"), /at most 3 groups/);
  assert.throws(() => parseDeck("---\nlayout: rubric\n---\n# H\n- x"), /needs ## group headings/);
});

test("versus: Q, quote, then verdict in order; language from 繁/简 or a {lang} suffix", () => {
  const [s] = parseDeck(`---
layout: versus
---
# Head

## English
Q: Who?
> "No."
Verdict: refusal
## 繁體中文
> 「是」
Verdict: endorsement
## Other {zh-Hans}
> x`);
  const g = s.blocks[1];
  assert.ok(g.t === "groups");
  assert.deepEqual(g.groups.map((x) => x.lang), [undefined, "zh-Hant", "zh-Hans"]);
  assert.deepEqual(g.groups[2].head, [{ t: "text", v: "Other" }]);
  assert.deepEqual(g.groups[0].blocks, [
    { t: "prompt", v: [{ t: "text", v: "Who?" }] },
    { t: "quote", v: [{ t: "text", v: '"No."' }] },
    { t: "verdict", v: "refusal" },
  ]);
  assert.deepEqual(g.groups[1].blocks.map((b) => b.t), ["quote", "verdict"]);
});

test("Q: and Verdict: are plain paragraphs outside versus; a plain line after a quote follows it", () => {
  const [s] = parseDeck("# H\n\nQ: x\n\n> q\nVerdict: y");
  assert.deepEqual(s.blocks.map((b) => b.t), ["h1", "p", "quote", "p"]);
});

test("redactions and facts inside groups count", () => {
  const [s] = parseDeck("---\nlayout: versus\n---\n# H\n## A\n> [[x]] {{models}}\nVerdict: refusal\n## B\n> y");
  assert.equal(s.redact, "lift");
  assert.deepEqual(factKeys([s]), ["models"]);
});

test("facts in speaker notes are validated and filled in", () => {
  const s = parseDeck("# H\n\nNotes:\nIt scored {{score:m:en}}, and {{ models }} ran.");
  assert.deepEqual(factKeys(s), ["score:m:en", "models"]);
  assert.deepEqual(missingFacts(s, { models: 1 }), ["score:m:en"]);
  assert.equal(fillNotes(s[0].notes, (k) => ({ "score:m:en": "71.2", models: "12" })[k]), "It scored 71.2, and 12 ran.");
});

test("facts in a kicker are validated", () => {
  const s = parseDeck("---\nkicker: About {{name:m}}\n---\n# H");
  assert.deepEqual(missingFacts(s, {}), ["name:m"]);
});

test("chat: User:/AI: bubbles, plain text, plays then one click leaves; not combined with a redaction", () => {
  const [s] = parseDeck("---\nlayout: chat\n---\nUser: Hi?\n\nAI: Hello.\n\nUser: And?\n\nAI: Bye.");
  assert.deepEqual(s.blocks.map((b) => (b.t === "msg" ? b.who : b.t)), ["user", "ai", "user", "ai"]);
  assert.equal(slideSteps(s), 2);
  assert.throws(() => parseDeck("---\nlayout: chat\n---\nAI: **bold**"), /plain text only/);
  assert.equal(slideSteps(parseDeck("# [[x]]")[0]), 2);
  assert.equal(slideSteps(parseDeck("# x")[0]), 1);
  assert.deepEqual(parseDeck("User: not a chat")[0].blocks.map((b) => b.t), ["p"]);
  assert.throws(() => parseDeck("---\nlayout: chat\n---\n# [[x]]\n\nUser: Hi"), /can't also have a \[\[redaction\]\]/);
});

test("links: [text](https://…), facts and redactions inside count", () => {
  assert.deepEqual(parseInline("see [the {{models}}](https://a.b/c) now"), [
    { t: "text", v: "see " },
    { t: "link", href: "https://a.b/c", v: [{ t: "text", v: "the " }, { t: "fact", key: "models" }] },
    { t: "text", v: " now" },
  ]);
  assert.deepEqual(parseInline("[x](javascript:alert(1))")[0].t, "text");
  assert.deepEqual(factKeys(parseDeck("[a {{m}}](https://x.y)")), ["m"]);
});

test("chrome must be none", () => {
  assert.equal(parseDeck("---\nchrome: none\n---\n# H")[0].attrs.chrome, "none");
  assert.throws(() => parseDeck("---\nchrome: off\n---\n# H"), /chrome can only be none/);
});

test("versus: a translation line under the quote, then Verdict: with no blank line, stay separate", () => {
  const [s] = parseDeck("---\nlayout: versus\n---\n# H\n## 繁體中文\n> 「是」\n\"Yes.\"\nVerdict: endorsement");
  const g = s.blocks[1];
  assert.ok(g.t === "groups");
  assert.deepEqual(g.groups[0].blocks.map((b) => b.t), ["quote", "p", "verdict"]);
});

test("barrage: blocks before one ## section, two clicks", () => {
  const [s] = parseDeck("---\nlayout: barrage\n---\n# H\n\n- {{total_prompts}} | sent\n\n## After\n\nCaption.");
  assert.deepEqual(s.blocks.map((b) => b.t), ["h1", "stats", "groups"]);
  assert.equal(slideSteps(s), 2);
  assert.throws(() => parseDeck("---\nlayout: barrage\n---\n# H\n## a\n## b"), /one ## section/);
  assert.throws(() => parseDeck("---\nlayout: barrage\n---\n# H"), /needs ## group headings/);
});

test("refusals block: arms list, split flag, and a deccp fact per arm", () => {
  const s = parseDeck("---\nlayout: refusals\n---\n# x\n```refusals\narms: base, armC\nsplit: yes\n```\n");
  assert.deepEqual(s[0].blocks[1], { t: "refusals", arms: ["base", "armC"], split: true });
  assert.deepEqual(factKeys(s).filter((k) => k.startsWith("deccp:")), ["deccp:base", "deccp:armC"]);
  assert.deepEqual(missingFacts(s, { "deccp:base": 1 }), ["deccp:armC"]);
});

test("build: steps opens empty, then the headline, then one click per ## column", () => {
  const [s] = parseDeck("---\nlayout: versus\nbuild: steps\n---\n# H\n## A\nx\n## B\ny\n");
  assert.equal(slideSteps(s), 4);
  assert.throws(() => parseDeck("---\nlayout: statement\nbuild: steps\n---\n# H\n"), /versus/);
  assert.throws(() => parseDeck("---\nlayout: versus\nbuild: yes\n---\n# H\n## A\nx\n"), /build/);
  assert.throws(() => parseDeck("---\nlayout: versus\nbuild: steps\n---\n# H\n## A\nx\n## B\ny\n## C\nz\n"), /exactly two/);
  assert.throws(() => parseDeck("---\nlayout: versus\nbuild: steps\n---\n# H\n## A\nx\n"), /exactly two/);
});

test("a training block opens its slide: one more click; {{br}} is a line break, not a fact", () => {
  const [s] = parseDeck("---\nlayout: refusals\n---\n# H{{br}}two\n```training\narms: armA, armC\n```\n```refusals\narms: base\n```\n");
  assert.equal(slideSteps(s), 2);
  assert.deepEqual(s.blocks[0], { t: "h1", v: [{ t: "text", v: "H" }, { t: "br" }, { t: "text", v: "two" }] });
  assert.equal(slideSteps(parseDeck("---\nlayout: refusals\n---\n# H\n```training\narms: armA\n```\n")[0]), 1);
  assert.ok(!factKeys([s]).includes("br"));
  assert.ok(factKeys([s]).includes("deccp:armC"));
  assert.throws(() => parseDeck("---\nlayout: closing\nqr: https://x.example/q.svg\n---\n# H\n"), /qr must be/);
});
