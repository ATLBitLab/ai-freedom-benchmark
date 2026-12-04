#!/usr/bin/env node
// Regenerate (or --check) index.md and manifest.json for a brain checkout.
//
//   node plugins/org-brain/build-index.mjs <brain checkout>          rewrite both files
//   node plugins/org-brain/build-index.mjs <brain checkout> --check  lint; exit 1 on any error
//
// --check also runs the integrity checks over the checkout's git history when it
// is a git repository (see docs/BRAIN.md, "Integrity"). No dependencies.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HISTORY_ADDED, HISTORY_CHANGED, buildIndex, checkHistory, readIndexData } from "./core.js";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const blobId = (b) =>
  createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");

export function readBrain(root) {
  const dirs = (p) =>
    existsSync(p) ? readdirSync(p).filter((n) => statSync(join(p, n)).isDirectory()) : [];
  const sources = dirs(join(root, "raw")).map((dir) => {
    const base = join(root, "raw", dir);
    const files = readdirSync(base)
      .filter((n) => n !== "meta.json" && statSync(join(base, n)).isFile())
      .map((name) => {
        const b = readFileSync(join(base, name));
        return { name, sha256: sha256(b), blob: blobId(b), size: b.length };
      });
    let meta = null;
    let metaError;
    try {
      meta = JSON.parse(readFileSync(join(base, "meta.json"), "utf8"));
    } catch (e) {
      metaError = existsSync(join(base, "meta.json")) ? `invalid JSON (${e.message})` : "missing";
    }
    return { dir, files, meta, metaError };
  });
  const wiki = join(root, "wiki");
  const articles = (existsSync(wiki) ? readdirSync(wiki) : [])
    .filter((n) => n.endsWith(".md"))
    .map((file) => {
      const b = readFileSync(join(wiki, file));
      return { file, text: b.toString("utf8"), sha256: sha256(b), blob: blobId(b) };
    });
  const indexPath = join(root, "index.md");
  const committedIndex = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : null;
  const manifestPath = join(root, "manifest.json");
  const committedManifest = existsSync(manifestPath) ? readFileSync(manifestPath, "utf8") : null;
  return { sources, articles, committedIndex, committedManifest };
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
}

/** Lint a checkout. Returns { errors, warnings, result }. */
export function lint(root, { history = true } = {}) {
  const brain = readBrain(root);
  const previous = readIndexData(brain.committedIndex);
  const result = buildIndex({ ...brain, previous });
  const errors = [...result.errors];
  if (brain.committedIndex === null) errors.push("index.md: missing");
  else if (brain.committedIndex !== result.indexMd) errors.push("index.md: stale; rerun build-index.mjs");
  if (brain.committedManifest !== result.manifestJson)
    errors.push("manifest.json: missing or stale; rerun build-index.mjs");
  // Only a verified unborn branch (a fresh repo before its first commit) skips the
  // history check. Any other git failure propagates and fails the lint.
  const hasCommits = () => {
    try {
      git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
      return true;
    } catch (e) {
      if (e.status !== 1) throw e;
      git(root, ["symbolic-ref", "-q", "HEAD"]); // throws unless HEAD names a branch
      if (git(root, ["rev-list", "--all", "--max-count=1"]).trim()) throw e;
      return false;
    }
  };
  if (history && existsSync(join(root, ".git")) && hasCommits()) {
    const added = git(root, HISTORY_ADDED);
    const changed = git(root, HISTORY_CHANGED);
    // Files filed in the working tree but not yet committed have no add commit.
    const committed = new Set(git(root, ["ls-files", "-z", "--", "raw/"]).split("\0").filter(Boolean));
    const data = { ...result.data, sources: result.data.sources.filter((s) => committed.has(s.path)) };
    errors.push(...checkHistory(data, added, changed));
  }
  return { errors, warnings: result.warnings, result };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = args.find((a) => !a.startsWith("--"));
  if (!root) {
    console.error("usage: build-index.mjs <brain checkout> [--check]");
    process.exit(2);
  }
  if (check) {
    const { errors, warnings } = lint(root);
    for (const w of warnings) console.log(`warning: ${w}`);
    for (const e of errors) console.log(`error: ${e}`);
    console.log(errors.length ? `FAIL: ${errors.length} error(s)` : "ok");
    process.exit(errors.length ? 1 : 0);
  }
  const brain = readBrain(root);
  const result = buildIndex({ ...brain, previous: readIndexData(brain.committedIndex) });
  writeFileSync(join(root, "index.md"), result.indexMd);
  writeFileSync(join(root, "manifest.json"), result.manifestJson);
  for (const w of result.warnings) console.log(`warning: ${w}`);
  for (const e of result.errors) console.log(`error: ${e}`);
  console.log(
    `wrote index.md and manifest.json: ${result.data.articles.length} articles, ${result.data.sources.length} sources`,
  );
  process.exit(result.errors.length ? 1 : 0);
}
