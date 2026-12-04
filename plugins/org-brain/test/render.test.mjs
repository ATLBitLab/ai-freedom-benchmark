// Render tests for the brain page: what the UI says, not how it reads the repo.
// Made-up content only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRAIN_CHANNEL, ago, apply, badgeFor, brainSummary, citeify, linkify, logWhen, orderArticles, parseLog, sortSources, sourceKind, titleLinks, utc, withoutTitle,
} from "../plugin.js";
import { buildIndex } from "../core.js";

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

/**
 * A small React stand-in that mounts the whole tree: function components get
 * their own hook slots (by position and key), effects run after each pass, and
 * passes repeat until no state changes. Enough to drive Brain through refreshes.
 */
function mount(Root) {
  const slots = new Map();
  let hooks = null, i = 0, dirty = false, pending = [], hostEls = [];
  const changed = (a, b) => !a || a.length !== b.length || a.some((x, k) => !Object.is(x, b[k]));
  const slot = (init) => {
    const k = i++;
    if (!(k in hooks)) hooks[k] = init();
    return hooks[k];
  };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (init) => {
      const s = slot(() => ({ v: typeof init === "function" ? init() : init }));
      return [s.v, (next) => {
        const v = typeof next === "function" ? next(s.v) : next;
        if (!Object.is(v, s.v)) (s.v = v), (dirty = true);
      }];
    },
    useRef: (init) => slot(() => ({ current: init })),
    useMemo: (fn, deps) => {
      const s = slot(() => ({}));
      if (changed(s.deps, deps)) (s.v = fn()), (s.deps = deps);
      return s.v;
    },
    useEffect: (fn, deps) => {
      const s = slot(() => ({}));
      if (deps === undefined || changed(s.deps, deps)) {
        s.deps = deps;
        pending.push(() => {
          s.cleanup?.();
          s.cleanup = fn();
        });
      }
    },
    useSyncExternalStore: (_sub, get) => (i++, get()),
  };
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.forEach((n, j) => walk(n, `${path}.${n?.props?.key ?? j}`));
    if (!node || typeof node !== "object") return;
    const kids = node.children.length === 1 ? node.children[0] : node.children;
    if (typeof node.type === "function") {
      const at = `${path}/${node.type.name}`;
      if (!slots.has(at)) slots.set(at, []);
      const [saveHooks, saveI] = [hooks, i];
      hooks = slots.get(at);
      i = 0;
      const out = node.type({ ...node.props, children: kids });
      [hooks, i] = [saveHooks, saveI];
      return walk(out, at);
    }
    hostEls.push(node);
    walk(node.children, `${path}/${node.type}`);
  };
  const text = (node) =>
    Array.isArray(node) ? node.map(text).join("") : node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : text(node.children);
  const api = {
    React,
    async settle() {
      for (let n = 0; n < 100; n++) {
        dirty = false;
        hostEls = [];
        walk(React.createElement(Root, null), "");
        const run = pending;
        pending = [];
        for (const f of run) f();
        await new Promise((r) => setTimeout(r, 0));
        if (!dirty && !run.length) return;
      }
      throw new Error("did not settle");
    },
    get hosts() {
      return hostEls;
    },
    text: () => hostEls.filter((e) => ["h1", "h3", "p", "span", "dt", "dd"].includes(e.type)).map(text).join(" | "),
    button: (label) => hostEls.find((e) => e.type === "button" && text(e.children) === label),
  };
  return api;
}

/** A fake brain repo whose HEAD can move between commits, or fail to read. */
function fakeBrain(commits) {
  let at = 0, failing = false;
  const read = async ({ path }) => {
    if (failing) throw new Error("relay unreachable");
    const c = commits[at];
    return {
      head: c.head,
      files: Object.keys(c.files).map((p) => ({ path: p, hash: `${c.head}-${p}`, size: c.files[p].length })),
      file: path ? { content: c.files[path] ?? null } : null,
    };
  };
  return { read, move: (n) => (at = n), fail: (f) => (failing = f) };
}
const brainCommit = (head, title, body) => {
  const text = `---\ntitle: "${title}"\nslug: alpha\nsources: []\n---\n\n${body}\n`;
  const article = { file: "alpha.md", text, sha256: "0".repeat(64), blob: "1".repeat(40) };
  const { indexMd } = buildIndex({ sources: [], articles: [article], previous: null });
  return { head, files: { "index.md": indexMd, "wiki/alpha.md": text, "log.md": `# Log\n\n## 2030-01-0${head === "c1" ? 1 : 2} · Sam\nCreated: ${body}\n` } };
};
function brainPage(repo) {
  let page;
  const mk = mount(function Root() {
    return page.component({});
  });
  const shown = [];
  function Markdown({ content }) {
    shown.push(content);
    return null;
  }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const session = { scope: "https://relay.example:" + "9".repeat(64), readRemote: async () => [], projectGit: { read: repo.read } };
  apply({
    react: mk.React,
    pages: { register: (p) => (page = p) },
    relay: { subscribe: () => () => {}, snapshot: () => ({ session }) },
    conversation: { ui: { Markdown } },
    host: {},
  });
  return { mk, shown };
}
const openArticle = async (mk, title) => {
  const card = mk.hosts.find((e) => e.type === "a" && e.props["aria-label"] === title);
  assert.ok(card, `no card for ${title}`);
  card.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await mk.settle();
};

test("Refresh on an open article shows the new commit's title and body together", async () => {
  const repo = fakeBrain([brainCommit("c1", "Alpha", "First body."), brainCommit("c2", "Alpha renamed", "Second body.")]);
  const { mk, shown } = brainPage(repo);
  await mk.settle();
  await openArticle(mk, "Alpha");
  assert.match(mk.text(), /Alpha/);
  assert.match(shown.at(-1), /First body\./);
  repo.move(1);
  mk.button("Refresh").props.onClick();
  await mk.settle();
  assert.match(mk.text(), /Alpha renamed/);
  assert.match(shown.at(-1), /Second body\./, "the body must follow the refreshed index");
});

test("the log follows a refresh too", async () => {
  const repo = fakeBrain([brainCommit("c1", "Alpha", "First"), brainCommit("c2", "Alpha", "Second")]);
  const { mk } = brainPage(repo);
  await mk.settle();
  const logTab = mk.hosts.find((e) => e.type === "button" && e.children.flat(Infinity).includes("Log"));
  logTab.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await mk.settle();
  assert.match(mk.text(), /First/);
  repo.move(1);
  mk.button("Refresh").props.onClick();
  await mk.settle();
  assert.match(mk.text(), /Second/);
  assert.doesNotMatch(mk.text(), /First/);
});

test("a failed refresh keeps the cards, says it failed, and Retry recovers", async () => {
  const repo = fakeBrain([brainCommit("c1", "Alpha", "Body.")]);
  const { mk } = brainPage(repo);
  await mk.settle();
  assert.ok(mk.hosts.some((e) => e.props["aria-label"] === "Alpha"));
  repo.fail(true);
  mk.button("Refresh").props.onClick();
  await mk.settle();
  assert.match(mk.text(), /Refresh failed/);
  assert.ok(mk.hosts.some((e) => e.props.role === "alert"));
  assert.ok(mk.hosts.some((e) => e.props["aria-label"] === "Alpha"), "the cards stay");
  assert.ok(mk.button("Retry"), "a Retry action");
  repo.fail(false);
  mk.button("Retry").props.onClick();
  await mk.settle();
  assert.doesNotMatch(mk.text(), /Refresh failed/);
  assert.ok(!mk.hosts.some((e) => e.props.role === "alert"));
  assert.ok(mk.hosts.some((e) => e.props["aria-label"] === "Alpha"));
});
