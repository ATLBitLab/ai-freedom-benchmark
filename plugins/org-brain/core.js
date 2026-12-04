// Shared brain logic: index generation and lint. Pure functions over data the
// caller has already read and hashed, so the same code runs in Node
// (build-index.mjs) and, pasted into plugin.js by build-plugin.mjs, in Buzz.
// No imports, no I/O.

export const ID = /^src-[0-9a-f]{12}$/;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CITE = /\[(src-[0-9a-f]{12}(?:\s*;\s*src-[0-9a-f]{12})*)\]/g;
const LINK = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
export const DATA_FENCE = "```json brain-index";

/** Front-matter subset: `key: value`, `key: [a, b]`, quoted strings. */
export function parseFrontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { fields: {}, body: text, ok: false };
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    fields[kv[1]] = scalar(kv[2].trim());
  }
  return { fields, body: text.slice(m[0].length), ok: true };
}
function scalar(v) {
  if (v.startsWith("[") && v.endsWith("]"))
    return v
      .slice(1, -1)
      .split(",")
      .map((s) => unquote(s.trim()))
      .filter(Boolean);
  return unquote(v);
}
function unquote(v) {
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0])
    return v.slice(1, -1);
  return v;
}

export function citedIds(body) {
  const ids = new Set();
  for (const m of body.matchAll(CITE))
    for (const id of m[1].split(";")) ids.add(id.trim());
  return [...ids].sort();
}
export function wikiLinks(body) {
  const slugs = new Set();
  for (const m of body.matchAll(LINK)) slugs.add(m[1].trim());
  return [...slugs].sort();
}

/** The JSON data block of a committed index.md, or null. */
export function readIndexData(indexMd) {
  if (typeof indexMd !== "string") return null;
  const start = indexMd.lastIndexOf(DATA_FENCE);
  if (start < 0) return null;
  const from = start + DATA_FENCE.length;
  const end = indexMd.indexOf("\n```", from);
  if (end < 0) return null;
  try {
    return JSON.parse(indexMd.slice(from, end));
  } catch {
    return null;
  }
}

/**
 * input.sources: [{ dir, files: [{ name, sha256, blob, size }], meta: object|null, metaError? }]
 *   one entry per raw/<dir>/, files excluding meta.json
 * input.articles: [{ file, text, sha256, blob }]   one per wiki/*.md
 * input.previous: data block of the committed index.md, or null
 * Returns { data, indexMd, manifestJson, errors, warnings }.
 */
export function buildIndex(input) {
  const errors = [];
  const warnings = [];
  const prior = new Map(
    (input.previous?.sources ?? []).map((s) => [s.id, s.filed_blob]),
  );
  const sources = [];
  for (const s of [...input.sources].sort((a, b) => cmp(a.dir, b.dir))) {
    const where = `raw/${s.dir}/`;
    if (!ID.test(s.dir)) errors.push(`${where}: directory is not a source id`);
    if (s.files.length !== 1) {
      errors.push(
        `${where}: needs exactly one file besides meta.json, found ${s.files.length}`,
      );
      continue;
    }
    const f = s.files[0];
    if (!f.sha256.startsWith(s.dir.slice(4)))
      errors.push(
        `${where}${f.name}: sha256 ${f.sha256.slice(0, 12)} does not match the id`,
      );
    const meta = s.meta ?? {};
    if (!s.meta) errors.push(`${where}meta.json: ${s.metaError ?? "missing"}`);
    else {
      if (meta.id !== s.dir) errors.push(`${where}meta.json: id is not ${s.dir}`);
      if (meta.sha256 !== f.sha256)
        errors.push(`${where}meta.json: sha256 differs from the file`);
    }
    const filed = prior.get(s.dir) ?? f.blob;
    if (filed !== f.blob)
      errors.push(
        `${where}${f.name}: changed since it was filed (blob ${f.blob.slice(0, 12)}, filed ${filed.slice(0, 12)})`,
      );
    sources.push({
      id: s.dir,
      path: `raw/${s.dir}/${f.name}`,
      title: str(meta.title),
      type: str(meta.type),
      mime: str(meta.mime),
      author: str(meta.author),
      created: str(meta.created),
      added: str(meta.added),
      supersedes: meta.supersedes ? String(meta.supersedes) : null,
      size: f.size,
      sha256: f.sha256,
      blob: f.blob,
      filed_blob: filed,
    });
  }
  // Malformed directories are reported above; still count them as present.
  const known = new Set(input.sources.map((s) => s.dir));
  for (const s of sources)
    if (s.supersedes && !known.has(s.supersedes))
      errors.push(`raw/${s.id}/meta.json: supersedes unknown ${s.supersedes}`);
  for (const id of prior.keys())
    if (!known.has(id)) errors.push(`raw/${id}/: filed source is gone`);

  const articles = [];
  for (const a of [...input.articles].sort((x, y) => cmp(x.file, y.file))) {
    const where = `wiki/${a.file}`;
    const slug = a.file.replace(/\.md$/, "");
    const fm = parseFrontMatter(a.text);
    if (!fm.ok) errors.push(`${where}: no front-matter`);
    if (fm.ok && fm.fields.slug !== slug)
      errors.push(`${where}: front-matter slug is not ${slug}`);
    if (!SLUG.test(slug)) errors.push(`${where}: slug is not kebab-case`);
    const cited = citedIds(fm.body);
    const listed = Array.isArray(fm.fields.sources)
      ? [...new Set(fm.fields.sources)].sort()
      : [];
    for (const id of cited)
      if (!known.has(id)) errors.push(`${where}: cites unknown ${id}`);
    if (cited.join() !== listed.join())
      errors.push(`${where}: front-matter sources differ from the citations in the body`);
    articles.push({
      slug,
      path: `wiki/${a.file}`,
      title: str(fm.fields.title) || slug,
      summary: str(fm.fields.summary),
      updated: str(fm.fields.updated),
      sources: cited,
      links: wikiLinks(fm.body),
      sha256: a.sha256,
      blob: a.blob,
    });
  }
  const slugs = new Set(articles.map((a) => a.slug));
  const wanted = [
    ...new Set(articles.flatMap((a) => a.links.filter((l) => !slugs.has(l)))),
  ].sort();
  for (const w of wanted) warnings.push(`wanted: [[${w}]] has no article`);

  const data = { version: 1, articles, sources, wanted };
  return {
    data,
    indexMd: renderIndex(data),
    manifestJson: renderManifest(data),
    errors,
    warnings,
  };
}

const str = (v) => (v === undefined || v === null ? "" : String(v));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const cell = (v) => String(v).replace(/\|/g, "\\|").replace(/\s+/g, " ");

export function renderIndex(data) {
  const out = [
    "# Index",
    "",
    "Generated by `plugins/org-brain/build-index.mjs`. Do not edit by hand.",
    "",
    `## Articles (${data.articles.length})`,
    "",
    "| Article | Summary | Updated | Sources |",
    "| --- | --- | --- | --- |",
    ...data.articles.map(
      (a) =>
        `| [[${a.slug}\\|${cell(a.title)}]] | ${cell(a.summary)} | ${cell(a.updated)} | ${a.sources.length} |`,
    ),
    "",
  ];
  const types = [...new Set(data.sources.map((s) => s.type || "other"))].sort();
  out.push(`## Sources (${data.sources.length})`, "");
  for (const t of types) {
    out.push(`### ${t}`, "", "| Id | Title | Created | Author |", "| --- | --- | --- | --- |");
    for (const s of data.sources.filter((x) => (x.type || "other") === t))
      out.push(
        `| ${s.id} | ${cell(s.title)}${s.supersedes ? ` (supersedes ${s.supersedes})` : ""} | ${cell(s.created)} | ${cell(s.author)} |`,
      );
    out.push("");
  }
  if (data.wanted.length)
    out.push("## Wanted", "", ...data.wanted.map((w) => `- [[${w}]]`), "");
  out.push("## Data", "", DATA_FENCE, JSON.stringify(data, null, 1), "```", "");
  return out.join("\n");
}

export function renderManifest(data) {
  return `${JSON.stringify(
    {
      version: 1,
      sources: data.sources.map((s) => ({
        id: s.id,
        path: s.path,
        title: s.title,
        type: s.type,
        created: s.created,
        added: s.added,
        size: s.size,
        sha256: s.sha256,
        supersedes: s.supersedes,
      })),
      articles: data.articles.map((a) => ({
        slug: a.slug,
        path: a.path,
        title: a.title,
        updated: a.updated,
        sha256: a.sha256,
        sources: a.sources,
      })),
    },
    null,
    1,
  )}\n`;
}

/**
 * History check over `git log --diff-filter=A --format=@%H --raw --no-abbrev -- raw/`
 * and `git log --diff-filter=MDRT --format=%H -- raw/` output.
 * Every raw file must still have the blob it was added with.
 */
export function checkHistory(data, addedLog, changedLog) {
  const errors = [];
  if (changedLog.trim())
    errors.push(
      `raw/ was modified, deleted or renamed after filing in: ${changedLog.trim().split(/\s+/).map((h) => h.slice(0, 10)).join(", ")}`,
    );
  const added = new Map();
  for (const line of addedLog.split("\n")) {
    const m = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) A\t(.+)$/.exec(line);
    if (m && !added.has(m[2])) added.set(m[2], m[1]);
  }
  for (const s of data.sources) {
    const first = added.get(s.path);
    if (!first) errors.push(`${s.path}: no commit adds it`);
    else if (first !== s.filed_blob || first !== s.blob)
      errors.push(`${s.path}: not byte-identical to the blob it was first committed with`);
  }
  return errors;
}

/** Git's blob id: sha1("blob <size>\0" + bytes). `sha1` maps bytes to hex. */
export async function gitBlobId(bytes, sha1) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return sha1(all);
}
