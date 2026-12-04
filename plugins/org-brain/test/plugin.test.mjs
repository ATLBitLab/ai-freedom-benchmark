// node --test "plugins/org-brain/test/*.test.mjs"
// Drives plugin.js (the generated file Buzz loads) with a Node-backed fake host:
// real git, real files, made-up content. No Buzz needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAIN_CHANNEL, apply, brainStore, loadSettings, copyFor, discoverRepo, exportBrain, indexFor, inject, linkify, rememberCopy } from "../plugin.js";
import { buildIndex, readZipStore } from "../core.js";

const BUILD = new URL("../build-index.mjs", import.meta.url).pathname;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const g = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" });

function origin() {
  const root = mkdtempSync(join(tmpdir(), "brain-origin-"));
  g(root, "init", "-q", "-b", "main");
  const text = "Sam: the weekly check-in moves to Thursdays.\n";
  const id = `src-${sha(text).slice(0, 12)}`;
  mkdirSync(join(root, "raw", id), { recursive: true });
  writeFileSync(join(root, "raw", id, "checkin.md"), text);
  writeFileSync(join(root, "raw", id, "meta.json"), JSON.stringify({ id, title: "Check-in day", type: "message", mime: "text/markdown", sha256: sha(text) }));
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de", "hex");
  const pid = `src-${sha(png).slice(0, 12)}`;
  mkdirSync(join(root, "raw", pid), { recursive: true });
  writeFileSync(join(root, "raw", pid, "board.png"), png);
  writeFileSync(join(root, "raw", pid, "meta.json"), JSON.stringify({ id: pid, title: "Board", type: "image", mime: "image/png", sha256: sha(png) }));
  // A non-ASCII filename: git quotes it unless paths are read NUL-delimited.
  const zh = "白板：周四开会。\n";
  const zid = `src-${sha(zh).slice(0, 12)}`;
  mkdirSync(join(root, "raw", zid), { recursive: true });
  writeFileSync(join(root, "raw", zid, "白板.md"), zh);
  writeFileSync(join(root, "raw", zid, "meta.json"), JSON.stringify({ id: zid, title: "白板", type: "note", mime: "text/markdown", sha256: sha(zh) }));
  mkdirSync(join(root, "wiki"));
  writeFileSync(join(root, "wiki", "overview.md"), `---\ntitle: "Overview"\nslug: overview\nsources: [${id}, ${pid}, ${zid}]\n---\n\nThursdays [${id}]. Board [${pid}]. 白板 [${zid}]. See [[decisions|Decisions]].\n`);
  writeFileSync(join(root, "log.md"), "# Log\n");
  execFileSync("node", [BUILD, root]);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "seed");
  return { root, id, pid, zid };
}

/** A fake Buzz host backed by Node: spawn runs the declared `git` program. */
function fakeHost(home) {
  return {
    privateFolder: async (name) => {
      const p = join(home, "private", name);
      mkdirSync(p, { recursive: true });
      return p;
    },
    readFile: async (path) => new Uint8Array(readFileSync(path)),
    spawn: async (id, { args, env, onStdout, onStderr }) => {
      assert.equal(id, "git");
      // The auth header must never be in argv.
      assert.ok(!args.some((a) => a.includes("Authorization")), "header in argv");
      const child = spawn("git", args, { env: { ...process.env, ...env } });
      child.stdout.setEncoding("utf8").on("data", (d) => onStdout?.(d));
      child.stderr.setEncoding("utf8").on("data", (d) => onStderr?.(d));
      return { exited: new Promise((r) => child.on("close", (code) => r(code))) };
    },
  };
}
function fakeStore(repository) {
  return { url: repository, gitAuth: async () => ({ repository, token: "test-token" }) };
}
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), size: () => m.size };
}

test("plugin.js exports the v1 contract and registers one primary page", () => {
  assert.deepEqual(inject, ["react", "pages", "relay", "conversation", "host"]);
  const pages = [];
  apply({
    react: { createElement() {}, useState() {}, useEffect() {}, useMemo() {}, useRef() {}, useSyncExternalStore() {} },
    pages: { register: (p) => pages.push(p) },
    relay: { subscribe: () => () => {}, snapshot: () => ({ session: {} }) },
    conversation: { ui: {} },
    host: {},
  });
  assert.equal(pages.length, 1);
  assert.equal(pages[0].primary, true);
  assert.equal(typeof pages[0].component, "function");
});

test("linkify turns wiki links and citations into intercepted links", () => {
  const out = linkify("See [[people-and-roles|People & roles]] and [[status]] [src-aaaaaaaaaaaa; src-bbbbbbbbbbbb].");
  assert.match(out, /\[People & roles\]\(https:\/\/org-brain\.invalid\/wiki\/people-and-roles\)/);
  assert.match(out, /\[status\]\(https:\/\/org-brain\.invalid\/wiki\/status\)/);
  assert.match(out, /\[\[src-aaaaaaaaaaaa\]\(https:\/\/org-brain\.invalid\/src\/src-aaaaaaaaaaaa\); \[src-bbbbbbbbbbbb\]/);
});

test("brainStore reads through projectGit with the owner and dtag from the URL", async () => {
  const calls = [];
  const owner = "a".repeat(64);
  const session = {
    projectGit: {
      read: async (input) => {
        calls.push(input);
        return { head: "h", files: [{ path: "index.md", hash: "b", size: 1 }], file: { content: "x" } };
      },
    },
  };
  const store = brainStore(session, `https://relay.example/git/${owner}/afb-brain.git`);
  assert.equal(store.available, true);
  const r = await store.read("index.md");
  assert.deepEqual(calls[0], { owner, dtag: "afb-brain", path: "index.md" });
  assert.equal(r.content, "x");
  assert.equal(r.files.get("index.md").hash, "b");
  assert.equal(brainStore(session, "https://elsewhere/x").configured, false);
});

test("export packages exactly the verified tree, non-ASCII names included, under a unique name", async () => {
  const { root, pid, zid } = origin();
  const home = mkdtempSync(join(tmpdir(), "brain-home-"));
  const now = new Date(2026, 0, 15, 14, 2, 9);
  const result = await exportBrain(fakeHost(home), fakeStore(root), () => {}, now);
  assert.equal(result.errors, undefined, String(result.errors));
  assert.equal(result.articles, 1);
  assert.equal(result.sources, 3);
  const head = g(root, "rev-parse", "HEAD").trim();
  assert.equal(result.filename, `afb-brain-20260115-140209-${head.slice(0, 7)}.zip`);
  // Every committed file, byte for byte, and nothing else.
  const tracked = g(root, "ls-files", "-z").split("\0").filter(Boolean).sort();
  const entries = readZipStore(result.zip);
  assert.deepEqual(entries.map((e) => e.name).sort(), tracked.map((f) => `afb-brain/${f}`));
  for (const e of entries) {
    assert.ok(e.crcOk, e.name);
    assert.equal(sha(e.bytes), sha(readFileSync(join(root, e.name.slice("afb-brain/".length)))), e.name);
  }
  assert.ok(entries.some((e) => e.name === `afb-brain/raw/${zid}/白板.md`));
  // A real unzip agrees (written to a scratch file only to run it).
  const out = join(home, result.filename);
  writeFileSync(out, result.zip);
  execFileSync("unzip", ["-tq", out]);
  assert.match(execFileSync("unzip", ["-Z1", out], { encoding: "utf8" }), new RegExp(`raw/${pid}/board\\.png`));
  // The image cache is bound to this repo and commit.
  assert.equal(result.copy.repo, root);
  assert.equal(result.copy.head, head);
  assert.deepEqual(Object.keys(result.copy.images), [`raw/${pid}/board.png`]);
});

test("export refuses an edited source, and a failed export leaves no cache", async () => {
  const { root, id } = origin();
  writeFileSync(join(root, "raw", id, "checkin.md"), "Sam: Fridays.\n");
  try {
    execFileSync("node", [BUILD, root], { stdio: "ignore" }); // reports the edit, exit 1
  } catch {}
  g(root, "commit", "-qam", "quiet edit");
  const home = mkdtempSync(join(tmpdir(), "brain-home-"));
  const result = await exportBrain(fakeHost(home), fakeStore(root), () => {});
  assert.ok(result.errors?.length, "expected errors");
  assert.match(result.errors.join("\n"), /modified, deleted or renamed after filing/);
  assert.equal(result.zip, undefined);
  assert.equal(result.copy, undefined);
  const storage = memoryStorage();
  assert.equal(rememberCopy(result, storage), false);
  assert.equal(storage.size(), 0);
});

test("a local image is used only for the same repo, commit and image hash", async () => {
  const { root, pid } = origin();
  const result = await exportBrain(fakeHost(mkdtempSync(join(tmpdir(), "brain-home-"))), fakeStore(root), () => {});
  const storage = memoryStorage();
  assert.equal(rememberCopy(result, storage), true);
  const png = readFileSync(join(root, "raw", pid, "board.png"));
  const source = { path: `raw/${pid}/board.png`, sha256: sha(png) };
  assert.equal(copyFor(storage, root, result.head, source)?.dir, result.copy.dir);
  assert.equal(copyFor(storage, "https://other.example/git/x/afb-brain.git", result.head, source), null, "other repo");
  assert.equal(copyFor(storage, root, "0".repeat(40), source), null, "other commit");
  assert.equal(copyFor(storage, root, result.head, { ...source, sha256: "f".repeat(64) }), null, "other bytes");
  assert.equal(copyFor(storage, root, result.head, { path: "raw/x/y.png", sha256: source.sha256 }), null, "not in the copy");
});

test("indexFor only hands over an index loaded for the active store", () => {
  const a = {}, b = {};
  assert.equal(indexFor({ value: { store: a, data: {} } }, b), null);
  assert.equal(indexFor({ value: null }, a), null);
  assert.equal(indexFor({ loading: true }, a), null);
  assert.ok(indexFor({ value: { store: a, data: {} } }, a));
});

/** Just enough React to drive Brain's hooks: renders one component, runs
 * effects after each render, and re-renders on setState until it settles. */
function hookHarness() {
  const slots = [];
  let i = 0, dirty = false, pending = [];
  const changed = (a, b) => !a || a.length !== b.length || a.some((x, k) => !Object.is(x, b[k]));
  const elements = [];
  const React = {
    createElement: (type, props, ...children) => {
      const el = { type, props: props ?? {}, children };
      elements.push(el);
      return el;
    },
    useState: (init) => {
      const k = i++;
      if (!(k in slots)) slots[k] = { v: typeof init === "function" ? init() : init };
      const slot = slots[k];
      return [slot.v, (next) => {
        const v = typeof next === "function" ? next(slot.v) : next;
        if (!Object.is(v, slot.v)) (slot.v = v), (dirty = true);
      }];
    },
    useRef: (init) => {
      const k = i++;
      if (!(k in slots)) slots[k] = { current: init };
      return slots[k];
    },
    useMemo: (fn, deps) => {
      const k = i++;
      if (!(k in slots) || changed(slots[k].deps, deps)) slots[k] = { v: fn(), deps };
      return slots[k].v;
    },
    useEffect: (fn, deps) => {
      const k = i++;
      if (!(k in slots) || changed(slots[k].deps, deps)) {
        const prev = slots[k];
        slots[k] = { deps };
        pending.push(() => {
          prev?.cleanup?.();
          slots[k].cleanup = fn();
        });
      }
    },
    useSyncExternalStore: (_sub, get) => (i++, get()),
  };
  return {
    React,
    elements,
    render(Component) {
      i = 0;
      elements.length = 0;
      dirty = false;
      const tree = Component({});
      const run = pending;
      pending = [];
      for (const f of run) f();
      return tree;
    },
    get dirty() {
      return dirty;
    },
  };
}

test("Brain never renders a stale index after a delayed repo discovery", async () => {
  const channel = BRAIN_CHANNEL;
  const owner = "1".repeat(64);
  const repoUrl = `https://relay.example/git/${owner}/afb-brain.git`;
  const { indexMd } = buildIndex({ sources: [], articles: [], previous: null });
  let release;
  const announced = new Promise((r) => (release = r));
  const asked = [];
  const session = {
    scope: `https://relay.example:${"9".repeat(64)}`,
    readRemote: async ([f]) =>
      asked.push(...(f["#d"] ?? f["#buzz-channel"])) && f.kinds[0] === 39001
        ? [{ tags: [["d", channel], ["p", owner, "owner"]] }]
        : (await announced, [{ pubkey: owner, tags: [["d", "afb-brain"], ["buzz-channel", channel]] }]),
    projectGit: { read: async () => ({ head: "c0ffee", files: [{ path: "index.md", hash: "b", size: 1 }], file: { content: indexMd } }) },
  };
  globalThis.localStorage = memoryStorage();
  globalThis.localStorage.setItem("org-brain.settings", JSON.stringify({ repoUrl: "" }));
  const harness = hookHarness();
  const pages = [];
  apply({
    react: harness.React,
    pages: { register: (p) => pages.push(p) },
    relay: { subscribe: () => () => {}, snapshot: () => ({ session }) },
    conversation: { ui: {} },
    host: {},
  });
  const Brain = pages[0].component;
  const views = [];
  const step = () => {
    harness.render(Brain);
    for (const el of harness.elements)
      if (el.props && "index" in el.props) {
        // The crash: a child got an index that is null or lacks data.
        assert.ok(el.props.index?.data, `${el.type?.name} rendered with index ${JSON.stringify(el.props.index)}`);
        views.push(el.type.name);
      }
  };
  const settle = async () => {
    for (let n = 0; n < 50; n++) {
      step();
      await new Promise((r) => setTimeout(r, 0));
      if (!harness.dirty) return;
    }
    throw new Error("did not settle");
  };
  await settle(); // discovery still pending
  assert.deepEqual(views, []);
  release();
  await settle();
  step();
  assert.ok(views.includes("Articles"), `views: ${views}`);
  // Only the brain's own channel is ever looked up, never ai-freedom-benchmark.
  assert.equal(BRAIN_CHANNEL, "92977f3a-1c5b-428d-a9ad-d947edf7ac4b");
  assert.deepEqual([...new Set(asked)], [BRAIN_CHANNEL]);
});

test("a saved fallback pointing at the abandoned afb-brain repo is migrated to org-brain", async () => {
  const OLD = "https://buzz.atlbitlab.com/git/2e9584c3e3158bf2fca59103e50e95184e9c92eeb6f400fb959129d8d1f9ed28/afb-brain.git";
  const storage = memoryStorage();
  storage.setItem("org-brain.settings", JSON.stringify({ channel: "8a2bfbdf-3b65-491d-a866-95f19036ba9a", repoUrl: OLD }));
  assert.match(loadSettings(storage).repoUrl, /\/org-brain\.git$/);
  assert.match(JSON.parse(storage.getItem("org-brain.settings")).repoUrl, /\/org-brain\.git$/, "persisted");
  // A user's own non-abandoned fallback is kept.
  storage.setItem("org-brain.settings", JSON.stringify({ repoUrl: "https://relay.example/git/" + "a".repeat(64) + "/mine.git" }));
  assert.match(loadSettings(storage).repoUrl, /\/mine\.git$/);

  // End to end: legacy settings and discovery unavailable -> the reader reads org-brain.
  const { indexMd } = buildIndex({ sources: [], articles: [], previous: null });
  const reads = [];
  const session = {
    projectGit: { read: async (input) => (reads.push(input), { head: "c0ffee", files: [{ path: "index.md", hash: "b", size: 1 }], file: { content: indexMd } }) },
  };
  globalThis.localStorage = memoryStorage();
  globalThis.localStorage.setItem("org-brain.settings", JSON.stringify({ repoUrl: OLD }));
  const harness = hookHarness();
  const pages = [];
  apply({ react: harness.React, pages: { register: (p) => pages.push(p) }, relay: { subscribe: () => () => {}, snapshot: () => ({ session }) }, conversation: { ui: {} }, host: {} });
  for (let n = 0; n < 20; n++) {
    harness.render(pages[0].component);
    await new Promise((r) => setTimeout(r, 0));
    if (!harness.dirty && reads.length) break;
  }
  assert.ok(reads.length, "the reader read something");
  assert.ok(reads.every((r) => r.dtag === "org-brain"), JSON.stringify(reads));
});

test("discoverRepo finds the one repo a channel owner or admin (or their agent) bound", async () => {
  const ch = "8a2bfbdf-3b65-491d-a866-95f19036ba9a";
  const owner = "1".repeat(64), agent = "2".repeat(64), stranger = "3".repeat(64);
  const ann = (pubkey, d, extra = []) => ({ pubkey, tags: [["d", d], ["buzz-channel", ch], ...extra] });
  const session = (announcements) => ({
    scope: `https://relay.example:${"9".repeat(64)}`,
    readRemote: async ([f]) =>
      f.kinds[0] === 39001 ? [{ tags: [["d", ch], ["p", owner, "owner"], ["p", agent, "bot"]] }] : announcements,
  });
  assert.equal(
    await discoverRepo(session([ann(agent, "afb-brain", [["auth", owner, "", "sig"]])]), ch),
    `https://relay.example/git/${agent}/afb-brain.git`,
  );
  assert.equal(await discoverRepo(session([ann(stranger, "squat")]), ch), null, "untrusted author");
  assert.equal(await discoverRepo(session([ann(owner, "a"), ann(owner, "b")]), ch), null, "ambiguous");
});
