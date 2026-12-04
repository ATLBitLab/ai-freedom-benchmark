// node --test "plugins/org-brain/test/*.test.mjs"
// Made-up brain content only. Never put real brain content in this public repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lint } from "../build-index.mjs";
import { readIndexData } from "../core.js";

const BUILD = new URL("../build-index.mjs", import.meta.url).pathname;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const run = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, encoding: "utf8" });
const g = (cwd, ...args) =>
  run(cwd, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]);

function file(root, name, title, bytes, type = "note") {
  const id = `src-${sha(bytes).slice(0, 12)}`;
  mkdirSync(join(root, "raw", id), { recursive: true });
  writeFileSync(join(root, "raw", id, name), bytes);
  writeFileSync(
    join(root, "raw", id, "meta.json"),
    JSON.stringify({ id, title, type, author: "maya", created: "2026-01-15T14:02Z", sha256: sha(bytes) }),
  );
  return id;
}
function article(root, slug, title, body, sources) {
  mkdirSync(join(root, "wiki"), { recursive: true });
  writeFileSync(
    join(root, "wiki", `${slug}.md`),
    `---\ntitle: "${title}"\nslug: ${slug}\nsummary: "About ${title}."\nupdated: 2026-01-16T09:00Z\nsources: [${sources.join(", ")}]\n---\n\n# ${title}\n\n${body}\n`,
  );
}
// Writes even when it reports errors (exit 1), like an agent mid-fix.
const build = (root) => {
  try {
    return run(root, "node", [BUILD, root]);
  } catch (e) {
    return e.stdout;
  }
};

function brain() {
  const root = mkdtempSync(join(tmpdir(), "brain-"));
  g(root, "init", "-q", "-b", "main");
  const a = file(root, "checkin.md", "Lead: check-in moves to Thursdays", "Sam: the weekly check-in moves to Thursdays.\n", "message");
  // A tiny PNG: binary bytes, hashed as committed.
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de", "hex");
  const b = file(root, "board.png", "Whiteboard", png, "image");
  article(root, "overview", "Overview", `See [[decisions|Decisions]] and [[glossary]]. Check-ins are Thursdays [${a}]. Board [${b}].`, [a, b]);
  article(root, "decisions", "Decisions", `Sam moved the check-in [${a}]. Back to [[overview]].`, [a]);
  build(root);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "seed");
  return { root, a, b };
}

test("a fresh brain lints clean, with a wanted page", () => {
  const { root } = brain();
  const { errors, warnings } = lint(root);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, ["wanted: [[glossary]] has no article"]);
  const data = readIndexData(readFileSync(join(root, "index.md"), "utf8"));
  assert.equal(data.articles.length, 2);
  assert.equal(data.sources.length, 2);
  assert.deepEqual(data.articles.find((x) => x.slug === "decisions").links, ["overview"]);
});

test("a raw-only filing makes the index stale until it is regenerated", () => {
  const { root } = brain();
  file(root, "extra.md", "Another note", "Another made-up note.\n");
  assert.match(lint(root).errors.join("\n"), /index.md: stale/);
  build(root);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "file a note");
  assert.deepEqual(lint(root).errors, []);
});

test("editing a filed source fails even when meta.json and the index are updated with it", () => {
  const { root, a } = brain();
  const p = join(root, "raw", a, "checkin.md");
  writeFileSync(p, "Sam: the weekly check-in moves to Fridays.\n");
  const meta = JSON.parse(readFileSync(join(root, "raw", a, "meta.json"), "utf8"));
  meta.sha256 = sha(readFileSync(p));
  writeFileSync(join(root, "raw", a, "meta.json"), JSON.stringify(meta));
  build(root); // carries the filing blob forward, so it still flags the change
  g(root, "commit", "-qam", "quiet edit");
  const errors = lint(root).errors.join("\n");
  assert.match(errors, /does not match the id/);
  assert.match(errors, /changed since it was filed/);
  assert.match(errors, /modified, deleted or renamed after filing/);
});

test("a forged index cannot launder an edit: history still catches it", () => {
  const { root, a } = brain();
  // Replace the file with content whose id matches a NEW directory, and rename the
  // directory, rewriting the index from scratch.
  const bytes = "Sam: Fridays.\n";
  const newId = `src-${sha(bytes).slice(0, 12)}`;
  renameSync(join(root, "raw", a), join(root, "raw", newId));
  writeFileSync(join(root, "raw", newId, "checkin.md"), bytes);
  writeFileSync(join(root, "raw", newId, "meta.json"), JSON.stringify({ id: newId, title: "x", sha256: sha(bytes) }));
  writeFileSync(join(root, "index.md"), "");
  build(root);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "launder");
  assert.match(lint(root).errors.join("\n"), /modified, deleted or renamed after filing/);
});

test("citations must exist and match the front-matter sources", () => {
  const { root, a } = brain();
  article(root, "status", "Status", `Unknown [src-000000000000]. Known [${a}].`, [a]);
  build(root);
  const errors = lint(root, { history: false }).errors.join("\n");
  assert.match(errors, /cites unknown src-000000000000/);
  assert.match(errors, /front-matter sources differ/);
});

test("a source directory needs exactly one file and a matching meta.json", () => {
  const { root, a } = brain();
  writeFileSync(join(root, "raw", a, "second.md"), "x");
  build(root);
  assert.match(lint(root, { history: false }).errors.join("\n"), /exactly one file/);
});

test("a source with a non-ASCII filename passes the history check", () => {
  const { root } = brain();
  file(root, "白板.md", "白板", "白板：周四开会。\n");
  build(root);
  g(root, "add", "-A");
  g(root, "commit", "-qm", "file a note with a Chinese name");
  assert.deepEqual(lint(root).errors, []);
  // And an edit to it after filing is still caught.
  const id = readIndexData(readFileSync(join(root, "index.md"), "utf8")).sources.find((s) => s.path.endsWith("白板.md")).id;
  writeFileSync(join(root, "raw", id, "白板.md"), "白板：周五开会。\n");
  g(root, "commit", "-qam", "quiet edit");
  assert.match(lint(root).errors.join("\n"), /modified, deleted or renamed after filing/);
});

test("--check works on a fresh repo before its first commit", () => {
  const root = mkdtempSync(join(tmpdir(), "brain-"));
  g(root, "init", "-q", "-b", "main");
  build(root);
  assert.deepEqual(lint(root).errors, []);
});

test("a git failure other than an unborn branch fails the lint instead of skipping history", () => {
  const { root } = brain();
  // Point .git at a repository that doesn't exist: every git call fails (exit 128).
  execFileSync("rm", ["-rf", join(root, ".git")]);
  writeFileSync(join(root, ".git"), "gitdir: /nonexistent/brain.git\n");
  assert.throws(() => lint(root));
});
