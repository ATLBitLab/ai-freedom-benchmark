// Render tests for the brain page: what the UI says, not how it reads the repo.
// Made-up content only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRAIN_CHANNEL, ago, apply, badgeFor, brainSummary, citeify, linkify, logWhen, orderArticles, parseLog, sortSources, sourceKind, titleLinks, utc, withoutTitle,
} from "../plugin.js";

test("only the deep check's 'verified' state ever says Verified", () => {
  assert.equal(badgeFor("verified").label, "✓ Verified");
  for (const state of ["blob", "export", "changed", "missing", "checking", undefined, null, "error", "Verified"]) {
    const b = badgeFor(state);
    assert.doesNotMatch(`${b.label} ${b.title}`, /verified/i, `${state} -> ${b.label}`);
  }
  assert.equal(badgeFor("changed").label, "⚠ Changed");
  assert.equal(badgeFor(undefined).label, "… Checking");
  // The list check proves only "unchanged since filing", and says exactly that.
  assert.equal(badgeFor("blob").label, "✓ Unchanged");
  assert.match(badgeFor("blob").title, /^Unchanged since it was filed/);
});

test("citations become pills numbered by first appearance, one per source", () => {
  const a = "src-aaaaaaaaaaaa", b = "src-bbbbbbbbbbbb", c = "src-cccccccccccc";
  const { markdown, order } = citeify(`One [${b}]. Two [${a}; ${b}]. Three [${c}] and [${a}].`);
  assert.deepEqual(order, [b, a, c]);
  const base = "https://org-brain.invalid/src/";
  assert.equal(
    markdown,
    `One[1](${base}${b}). Two[2](${base}${a})[1](${base}${b}). Three[3](${base}${c}) and[2](${base}${a}).`,
  );
  // linkify leaves the numbered links alone and still links wiki pages.
  assert.equal(linkify(markdown), markdown);
  assert.match(linkify(`${markdown} [[status]]`), /\[status\]\(https:\/\/org-brain\.invalid\/wiki\/status\)/);
  // An already-linked id is not a citation.
  assert.deepEqual(citeify(`[${a}](https://example.invalid)`).order, []);
});

test("a leading heading that repeats the title is dropped, other headings stay", () => {
  assert.equal(withoutTitle("# Decisions\n\nWho decided.", "Decisions"), "Who decided.");
  assert.equal(withoutTitle("# Something else\nText", "Decisions"), "# Something else\nText");
  assert.equal(withoutTitle("Text\n# Decisions", "Decisions"), "Text\n# Decisions");
});

test("wiki links show article titles; unwritten and labelled links stay as written", () => {
  const titleOf = (slug) => ({ "people-and-roles": "People & roles" })[slug];
  const out = titleLinks("See [[people-and-roles]], [[status|the status]] and [[someday]].", titleOf);
  assert.equal(out, "See [[people-and-roles|People & roles]], [[status|the status]] and [[someday]].");
  assert.match(linkify(out), /\[People & roles\]\(https:\/\/org-brain\.invalid\/wiki\/people-and-roles\)/);
});

test("sources sort issues by number and the rest newest capture first", () => {
  const issues = sortSources([{ title: "Issue #16: b" }, { title: "Issue #41: c" }, { title: "Issue #3: a" }]);
  assert.deepEqual(issues.map((s) => s.title), ["Issue #3: a", "Issue #16: b", "Issue #41: c"]);
  const threads = sortSources([
    { title: "Old", created: "2030-01-01T00:00Z" },
    { title: "No date" },
    { title: "New", created: "2030-01-03T00:00Z" },
  ]);
  assert.deepEqual(threads.map((s) => s.title), ["New", "Old", "No date"]);
});

test("the log reads as entries, newest first, with label and value rows", () => {
  const log = [
    "# Log",
    "",
    "## 2030-01-02 · Robin",
    "Created the skeleton.",
    "",
    "## 2030-01-03 09:15Z · Sam",
    "Filed: 2 sources",
    "  and a photo.",
    "Created: [[overview]], [[status|Status]]",
  ].join("\n");
  const entries = parseLog(log);
  assert.deepEqual(entries.map((e) => e.who), ["Sam", "Robin"]);
  assert.deepEqual(entries[0].rows, [["Filed", "2 sources and a photo."], ["Created", "[[overview]], [[status|Status]]"]]);
  assert.deepEqual(entries[1].notes, ["Created the skeleton."]);
  assert.equal(logWhen(entries[0].at), "3 Jan, 09:15");
  assert.equal(logWhen(entries[1].at), "2 Jan");
});

test("articles start with Overview, Status and Decisions, then the rest by title", () => {
  const a = (slug, title) => ({ slug, title });
  const { start, rest } = orderArticles([a("zeta", "Zeta"), a("decisions", "Decisions"), a("alpha", "Alpha"), a("overview", "Overview")]);
  assert.deepEqual(start.map((x) => x.slug), ["overview", "decisions"]);
  assert.deepEqual(rest.map((x) => x.slug), ["alpha", "zeta"]);
});

test("times and kinds read as words, never raw ids", () => {
  const now = Date.parse("2030-01-03T12:00Z");
  assert.equal(ago("2030-01-03T10:00Z", now), "2 h ago");
  assert.equal(ago("2030-01-03T11:59:30Z", now), "just now");
  assert.equal(ago("2029-11-01T00:00Z", now), "1 Nov");
  assert.equal(ago("not a date", now), "");
  assert.equal(utc("2030-01-03T10:00Z"), "2030-01-03 10:00 UTC");
  assert.equal(sourceKind({ type: "snapshot", title: "Issue #4: Something" }), "Issue");
  assert.equal(sourceKind({ type: "snapshot", title: "Repo file README.md @ abc1234" }), "Repo file");
  assert.equal(sourceKind({ type: "thread", title: "x" }), "Thread");
  assert.equal(sourceKind({ type: "", title: "x" }), "Other");
  const data = { articles: [{ updated: "2030-01-03T10:00Z" }], sources: [{ added: "2030-01-03T11:00Z" }, { added: "2030-01-01T00:00Z" }] };
  assert.equal(brainSummary(data, now), "1 article · 2 sources · updated 1 h ago");
});

/** Enough React to render Brain once: hooks keep state, createElement records. */
function shallow() {
  const slots = [];
  let i = 0;
  const elements = [];
  const React = {
    createElement: (type, props, ...children) => {
      const el = { type, props: props ?? {}, children };
      elements.push(el);
      return el;
    },
    useState: (init) => {
      const k = i++;
      if (!(k in slots)) slots[k] = typeof init === "function" ? init() : init;
      return [slots[k], () => {}];
    },
    useRef: (init) => {
      const k = i++;
      if (!(k in slots)) slots[k] = { current: init };
      return slots[k];
    },
    useMemo: (fn) => (i++, fn()),
    useEffect: () => void i++,
    useSyncExternalStore: (_s, get) => (i++, get()),
  };
  return { React, elements, render: (C) => ((i = 0), (elements.length = 0), C({})) };
}
const texts = (els) => els.flatMap((e) => e.children.flat(Infinity)).filter((c) => typeof c === "string");

test("while the brain loads, the page shows skeletons and no loading text", () => {
  const harness = shallow();
  const pages = [];
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  apply({
    react: harness.React,
    pages: { register: (p) => pages.push(p) },
    relay: { subscribe: () => () => {}, snapshot: () => ({ session: { readRemote: async () => [], projectGit: { read: () => new Promise(() => {}) } } }) },
    conversation: { ui: {} },
    host: {},
  });
  harness.render(pages[0].component);
  const words = texts(harness.elements).join(" ");
  assert.doesNotMatch(words, /loading|finding/i, words);
  assert.ok(harness.elements.some((e) => e.props["aria-busy"] === true), "a busy skeleton region");
  assert.ok(harness.elements.some((e) => e.props["aria-hidden"] === true && e.props.style?.background === "var(--surface-inset)"), "skeleton bars");
  assert.equal(BRAIN_CHANNEL.length, 36);
});
