// node --test plugins/org-brain/test/
// Drives plugin.js (the generated file Buzz loads) with a Node-backed fake host:
// real git, real files, made-up content. No Buzz needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { apply, brainStore, discoverRepo, exportBrain, inject, linkify } from "../plugin.js";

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
  mkdirSync(join(root, "wiki"));
  writeFileSync(join(root, "wiki", "overview.md"), `---\ntitle: "Overview"\nslug: overview\nsources: [${id}, ${pid}]\n---\n\nThursdays [${id}]. Board [${pid}]. See [[decisions|Decisions]].\n`);
  writeFileSync(join(root, "log.md"), "# Log\n");
  execFileSync("node", [BUILD, root]);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "seed");
  return { root, id, pid };
}

/** A fake Buzz host backed by Node: spawn runs the declared `git` program. */
function fakeHost(home) {
  return {
    privateFolder: async (name) => {
      const p = join(home, "private", name);
      mkdirSync(p, { recursive: true });
      return p;
    },
    resolveDirectory: async (path) => {
      const p = path.replace(/^~/, home);
      if (!existsSync(p)) throw new Error("No such directory");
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
  return { gitAuth: async () => ({ repository, token: "test-token" }) };
}

test("plugin.js exports the v1 contract and registers one primary page", () => {
  assert.deepEqual(inject, ["react", "pages", "relay", "conversation", "host"]);
  const pages = [];
  apply({
    react: { createElement() {}, useState() {}, useEffect() {}, useMemo() {}, useSyncExternalStore() {} },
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

test("export verifies a clean brain and writes a zip of the whole tree", async () => {
  const { root } = origin();
  const home = mkdtempSync(join(tmpdir(), "brain-home-"));
  mkdirSync(join(home, "Downloads"));
  globalThis.localStorage = { setItem() {}, getItem: () => null };
  const result = await exportBrain(fakeHost(home), fakeStore(root), () => {});
  assert.equal(result.errors, undefined, String(result.errors));
  assert.equal(result.articles, 1);
  assert.equal(result.sources, 2);
  const list = execFileSync("unzip", ["-Z1", result.zip], { encoding: "utf8" });
  for (const f of ["afb-brain/index.md", "afb-brain/manifest.json", "afb-brain/log.md", "afb-brain/wiki/overview.md"])
    assert.ok(list.includes(f), f);
  assert.match(list, /afb-brain\/raw\/src-[0-9a-f]{12}\/board\.png/);
});

test("export refuses, and writes no zip, when a filed source was edited", async () => {
  const { root, id } = origin();
  writeFileSync(join(root, "raw", id, "checkin.md"), "Sam: Fridays.\n");
  try {
    execFileSync("node", [BUILD, root], { stdio: "ignore" }); // reports the edit, exit 1
  } catch {}
  g(root, "commit", "-qam", "quiet edit");
  const home = mkdtempSync(join(tmpdir(), "brain-home-"));
  mkdirSync(join(home, "Downloads"));
  globalThis.localStorage = { setItem() {}, getItem: () => null };
  const result = await exportBrain(fakeHost(home), fakeStore(root), () => {});
  assert.ok(result.errors?.length, "expected errors");
  assert.match(result.errors.join("\n"), /modified, deleted or renamed after filing/);
  assert.equal(result.zip, undefined);
  assert.deepEqual(execFileSync("ls", [join(home, "Downloads")], { encoding: "utf8" }), "");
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
