// The org-brain Buzz plugin. build-plugin.mjs joins core.js and this file into
// plugin.js, which is what Buzz loads. Edit these two files, never plugin.js.
// Contract: docs/BRAIN.md. Plain JS, React from ctx, no imports.

export const inject = ["react", "pages", "relay", "conversation", "host"];

const SETTINGS_KEY = "org-brain.settings";
const COPY_KEY = "org-brain.local-copy";
const LINK_BASE = "https://org-brain.invalid/";
// The brain's repo is bound to afb-org-brain, a channel that exists only to hold it.
// Fixed, not a setting: the ai-freedom-benchmark channel still holds the abandoned
// afb-brain draft repo, and the plugin must never find that one.
export const BRAIN_CHANNEL = "92977f3a-1c5b-428d-a9ad-d947edf7ac4b"; // afb-org-brain
// Fallback only: the plugin first asks the relay which repo is bound to the channel.
const DEFAULT_REPO =
  "https://buzz.atlbitlab.com/git/2e9584c3e3158bf2fca59103e50e95184e9c92eeb6f400fb959129d8d1f9ed28/org-brain.git";
// The abandoned draft repo (ai-freedom-benchmark channel). A saved fallback that
// still points at it is moved to DEFAULT_REPO, so it is never read or exported.
const ABANDONED_REPOS = new Set([
  "https://buzz.atlbitlab.com/git/2e9584c3e3158bf2fca59103e50e95184e9c92eeb6f400fb959129d8d1f9ed28/afb-brain.git",
]);
const REPO = /^https:\/\/[^/]+\/git\/([0-9a-f]{64})\/([A-Za-z0-9._-]{1,64})\.git$/;

/** Saved settings over the defaults, with any abandoned repo URL migrated. */
export function loadSettings(storage) {
  let saved = {};
  try {
    saved = JSON.parse(storage.getItem(SETTINGS_KEY) ?? "{}") ?? {};
  } catch {}
  const settings = { repoUrl: DEFAULT_REPO, ...saved };
  if (ABANDONED_REPOS.has(String(settings.repoUrl).trim())) {
    settings.repoUrl = DEFAULT_REPO;
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }
  return settings;
}

function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") ?? fallback;
  } catch {
    return fallback;
  }
}
const hex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));
const sha1 = async (bytes) => hex(await crypto.subtle.digest("SHA-1", bytes));
const utf8 = (text) => new TextEncoder().encode(text);

/** The repo bound to `channel` (kind 30617 with its buzz-channel tag), as the
 * `repo` tool finds it: announced by a channel owner or admin, or by their agent
 * (the announcement's auth tag names them). Null unless exactly one. */
export async function discoverRepo(session, channel) {
  if (!session?.readRemote || !channel) return null;
  const [announcements, roles] = await Promise.all([
    session.readRemote([{ kinds: [30617], "#buzz-channel": [channel], limit: 100 }]),
    session.readRemote([{ kinds: [39001], "#d": [channel], limit: 5 }]),
  ]);
  const leaders = new Set(
    roles.flatMap((e) => e.tags.filter(([k, , role]) => k === "p" && (role === "owner" || role === "admin")).map(([, pk]) => pk)),
  );
  const tag = (e, k) => e.tags.find((t) => t[0] === k)?.[1];
  const found = announcements.filter(
    (e) => tag(e, "buzz-channel") === channel && (leaders.has(e.pubkey) || leaders.has(tag(e, "auth"))),
  );
  if (found.length !== 1) return null;
  const origin = String(session.scope ?? "").replace(/:[0-9a-f]{64}$/, "");
  if (!/^https:\/\//.test(origin)) return null;
  return `${origin}/git/${found[0].pubkey}/${tag(found[0], "d")}.git`;
}

/** Preview API adapter (docs/BRAIN.md): the only code that touches
 * session.projectGit, session.authorizeGit and session.readRemote. */
export function brainStore(session, repoUrl) {
  const m = REPO.exec(repoUrl ?? "");
  const where = m ? { owner: m[1], dtag: m[2] } : null;
  const git = session?.projectGit;
  return {
    url: repoUrl,
    configured: !!where,
    available: !!(where && git),
    /** { head, files: Map(path -> {hash, size}), file: {content} | null } */
    async read(path, signal) {
      if (!where || !git) throw new Error("Repository reads are unavailable here.");
      const snap = await git.read(
        { ...where, ...(path ? { path } : {}) },
        signal ?? new AbortController().signal,
      );
      const files = new Map(snap.files.map((f) => [f.path, { hash: f.hash, size: f.size }]));
      return { head: snap.head, files, content: snap.file ? snap.file.content : undefined };
    },
    async gitAuth() {
      const auth = await session?.authorizeGit?.(repoUrl);
      if (!auth) throw new Error("This Buzz can't authorize Git for that repository.");
      return auth; // { repository, token }
    },
  };
}

/** [[slug|label]] and [src-…] become links the page intercepts. */
export function linkify(body) {
  return body
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, slug, label) =>
      `[${(label || slug).trim()}](${LINK_BASE}wiki/${encodeURIComponent(slug.trim())})`,
    )
    .replace(/\[(src-[0-9a-f]{12}(?:\s*;\s*src-[0-9a-f]{12})*)\](?!\()/g, (_, ids) =>
      `[${ids
        .split(";")
        .map((id) => `[${id.trim()}](${LINK_BASE}src/${id.trim()})`)
        .join("; ")}]`,
    );
}

// ---- Export: clone, verify everything, then git archive. Never a partial zip.

async function runGit(host, args) {
  let out = "";
  let err = "";
  const p = await host.spawn("git", {
    args,
    env: { GIT_TERMINAL_PROMPT: "0" },
    onStdout: (d) => (out += d),
    onStderr: (d) => (err += d),
  });
  const code = await p.exited;
  if (code !== 0) throw new Error(`git ${args[2] ?? args[0]} failed (${code}): ${err.trim().slice(0, 400)}`);
  return out;
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/**
 * Clone, verify everything, then package the verified bytes. Never touches
 * Downloads or the local-copy cache itself: it returns either { errors } or
 * { zip, filename, head, copy, articles, sources }, and the caller saves.
 */
export async function exportBrain(host, store, report, now = new Date()) {
  if (!host?.spawn || !host?.readFile || !host?.privateFolder)
    throw new Error("Export needs the desktop app (process and file access).");
  report("Authorizing…");
  const { repository, token } = await store.gitAuth();
  const base = await host.privateFolder("org-brain");
  const dir = `${base}/copy-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
  report("Cloning…");
  // The header goes in through the environment, never argv.
  let err = "";
  const p = await host.spawn("git", {
    args: ["clone", "--quiet", "--no-tags", "--single-branch", repository, dir],
    env: {
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${repository}.extraHeader`,
      GIT_CONFIG_VALUE_0: `Authorization: Nostr ${token}`,
    },
    onStderr: (d) => (err += d),
  });
  if ((await p.exited) !== 0) throw new Error(`git clone failed: ${err.trim().slice(0, 400)}`);

  report("Verifying every file…");
  const head = (await runGit(host, ["-C", dir, "rev-parse", "HEAD"])).trim();
  const errors = [];
  // The committed tree, NUL-delimited so non-ASCII paths stay literal.
  const tree = [];
  for (const rec of (await runGit(host, ["-C", dir, "ls-files", "-s", "-z"])).split("\0")) {
    const m = /^(\d+) ([0-9a-f]+) \d+\t(.+)$/s.exec(rec);
    if (!m) continue;
    if (m[1] !== "100644" && m[1] !== "100755") errors.push(`${m[3]}: not a regular file (mode ${m[1]})`);
    else tree.push({ path: m[3], blob: m[2] });
  }
  const files = new Map(); // path -> { bytes, sha256, blob, size }
  for (const { path, blob } of tree) {
    const bytes = await host.readFile(`${dir}/${path}`);
    const f = { bytes, sha256: await sha256(bytes), blob: await brainCore.gitBlobId(bytes, sha1), size: bytes.length };
    if (f.blob !== blob) errors.push(`${path}: the checkout differs from the commit`);
    files.set(path, f);
  }
  const byDir = new Map();
  for (const path of files.keys()) {
    if (!path.startsWith("raw/")) continue;
    const [, d, ...rest] = path.split("/");
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(rest.join("/"));
  }
  const decode = (path) => new TextDecoder().decode(files.get(path).bytes);
  const sources = [];
  for (const [d, names] of byDir) {
    let meta = null;
    let metaError;
    if (names.includes("meta.json")) {
      try {
        meta = JSON.parse(decode(`raw/${d}/meta.json`));
      } catch (e) {
        metaError = `invalid JSON (${e.message})`;
      }
    }
    const fs = names.filter((n) => n !== "meta.json").map((name) => {
      const f = files.get(`raw/${d}/${name}`);
      return { name, sha256: f.sha256, blob: f.blob, size: f.size };
    });
    sources.push({ dir: d, files: fs, meta, metaError });
  }
  const articles = [...files.keys()]
    .filter((x) => /^wiki\/[^/]+\.md$/.test(x))
    .map((path) => ({ file: path.slice(5), text: decode(path), sha256: files.get(path).sha256, blob: files.get(path).blob }));
  const committedIndex = files.has("index.md") ? decode("index.md") : null;
  const committedManifest = files.has("manifest.json") ? decode("manifest.json") : null;
  const result = brainCore.buildIndex({ sources, articles, previous: brainCore.readIndexData(committedIndex) });
  errors.push(...result.errors);
  if (committedIndex !== result.indexMd) errors.push("index.md: missing or stale");
  if (committedManifest !== result.manifestJson) errors.push("manifest.json: missing or stale");
  const added = await runGit(host, ["-C", dir, ...brainCore.HISTORY_ADDED]);
  const changed = await runGit(host, ["-C", dir, ...brainCore.HISTORY_CHANGED]);
  errors.push(...brainCore.checkHistory(result.data, added, changed));
  if (errors.length) return { errors };

  report("Packaging the verified files…");
  const prefix = "afb-brain/";
  const entries = tree.map(({ path }) => ({ name: prefix + path, bytes: files.get(path).bytes }));
  const zip = brainCore.zipStore(entries, now);
  // Read the archive back and hold it to the verified tree before handing it over.
  const back = brainCore.readZipStore(zip);
  if (back.length !== tree.length) return { errors: [`zip has ${back.length} entries, expected ${tree.length}`] };
  for (let i = 0; i < back.length; i++) {
    const want = files.get(tree[i].path);
    if (back[i].name !== prefix + tree[i].path || !back[i].crcOk || (await sha256(back[i].bytes)) !== want.sha256)
      return { errors: [`zip entry ${back[i].name} does not match the verified file`] };
  }
  const p2 = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  const images = {};
  for (const s of result.data.sources) if (IMAGE.test(s.path)) images[s.path] = s.sha256;
  return {
    zip,
    filename: `afb-brain-${stamp}-${head.slice(0, 7)}.zip`,
    head,
    copy: { repo: store.url ?? repository, head, dir, images },
    articles: result.data.articles.length,
    sources: result.data.sources.length,
  };
}

/** Saves the local image copy only for a successful export. */
export function rememberCopy(result, storage) {
  if (result?.errors || !result?.copy) return false;
  storage.setItem(COPY_KEY, JSON.stringify(result.copy));
  return true;
}

/** The verified local copy, only when it is for this repo at this commit and
 * holds this exact image. Otherwise null and the viewer shows the card. */
export function copyFor(storage, repo, head, source) {
  let copy;
  try {
    copy = JSON.parse(storage.getItem(COPY_KEY) ?? "null");
  } catch {
    return null;
  }
  if (!copy || copy.repo !== repo || copy.head !== head) return null;
  if (!source || copy.images?.[source.path] !== source.sha256) return null;
  return copy;
}

/** Render only an index that was loaded for the store in use now. */
export function indexFor(state, store) {
  return state?.value && state.value.store === store ? state.value : null;
}

// ---- Rendering helpers. Pure, so test/render.test.mjs can pin them.

/**
 * Citations become numbered links: [src-a; src-b] -> [1](…/src/src-a)[2](…/src/src-b),
 * which the article page draws as small raised pills.
 * Numbers follow first appearance, and a repeated source keeps its number.
 * Run it before linkify, which then leaves these links alone.
 */
export function citeify(body) {
  const order = [];
  const number = (id) => {
    let i = order.indexOf(id);
    if (i < 0) i = order.push(id) - 1;
    return i + 1;
  };
  const markdown = String(body).replace(/ ?\[(src-[0-9a-f]{12}(?:\s*;\s*src-[0-9a-f]{12})*)\](?!\()/g, (_, ids) =>
    ids
      .split(";")
      .map((id) => id.trim())
      .map((id) => `[${number(id)}](${LINK_BASE}src/${id})`)
      .join(""),
  );
  return { markdown, order };
}

/**
 * What the integrity badge says for a useBadge state. Only "verified" (the deep
 * check: sha256 of the text matches the id) says Verified. The list check
 * ("blob") proves only that the file is unchanged since filing, and says so.
 */
export function badgeFor(state) {
  switch (state) {
    case "verified":
      return { label: "✓ Verified", color: "var(--text-success)", title: "Its text hashes to its id, and it is unchanged since it was filed" };
    case "blob":
      return { label: "✓ Unchanged", color: "var(--text-secondary)", title: "Unchanged since it was filed. Open it to check its hash." };
    case "export":
      return { label: "Checked at export", color: "var(--text-tertiary)", title: "Files that aren't text are checked when the brain is exported" };
    case "changed":
      return { label: "⚠ Changed", color: "var(--text-danger)", title: "The file differs from the one that was filed, or couldn't be checked" };
    case "missing":
      return { label: "⚠ Missing", color: "var(--text-danger)", title: "This source isn't in the brain" };
    default:
      return { label: "… Checking", color: "var(--text-tertiary)", title: "Checking it against its filing" };
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (iso) => {
  const s = String(iso ?? "").trim();
  // "2026-12-04 01:10Z" (log headings) reads as ISO too.
  return Date.parse(/^\d{4}-\d\d-\d\d \d/.test(s) ? s.replace(" ", "T") : s);
};
/** "3 Dec" in UTC. */
export function shortDate(iso) {
  const t = when(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "2026-12-04 01:10 UTC", for tooltips. */
export function utc(iso) {
  const t = when(iso);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
}
/** "just now", "5 min ago", "2 h ago", "3 d ago", then a date. */
export function ago(iso, now = Date.now()) {
  const t = when(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return shortDate(iso);
}
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export function firstSentence(text) {
  const t = String(text ?? "").trim();
  return /^.*?[.!?](?=\s|$)/s.exec(t)?.[0] ?? t;
}

/** The body without a leading "# Title" that repeats the page's own title. */
export function withoutTitle(body, title) {
  const m = /^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(String(body));
  return m && m[1].trim().toLowerCase() === String(title ?? "").trim().toLowerCase() ? body.slice(m[0].length) : body;
}

/** [[slug]] without a label gets the article's title, so links read as titles, not slugs. */
export function titleLinks(body, titleOf) {
  return String(body).replace(/\[\[([^\]|]+)\]\]/g, (all, slug) => {
    const title = titleOf(slug.trim());
    return title ? `[[${slug.trim()}|${title}]]` : all;
  });
}

/** Within one kind: issues by number, everything else newest capture first. */
export function sortSources(list) {
  const issue = (s) => Number(/^Issue #(\d+)/.exec(String(s.title ?? ""))?.[1] ?? NaN);
  const time = (s) => {
    const t = when(s.created ?? s.added);
    return Number.isFinite(t) ? t : -Infinity;
  };
  return [...list].sort((a, b) => {
    const [x, y] = [issue(a), issue(b)];
    if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
    return time(b) - time(a) || String(a.title ?? "").localeCompare(String(b.title ?? ""));
  });
}

/** The articles a reader should start with, then the rest by title. */
export const START_HERE = ["overview", "status", "decisions"];
export function orderArticles(articles) {
  const start = START_HERE.map((slug) => articles.find((a) => a.slug === slug)).filter(Boolean);
  const rest = articles.filter((a) => !START_HERE.includes(a.slug)).sort((a, b) => a.title.localeCompare(b.title));
  return { start, rest };
}

/** A reader-facing kind for a source: Thread, Issue, Image, Repo file, … */
export function sourceKind(source) {
  const title = String(source?.title ?? "");
  const type = String(source?.type || "other");
  if (type === "snapshot" && /^Issue #/.test(title)) return "Issue";
  if (type === "snapshot" && /^Pull request/.test(title)) return "Pull request";
  if (type === "snapshot" && /^Repo file /.test(title)) return "Repo file";
  return type[0].toUpperCase() + type.slice(1);
}
const KIND_ORDER = ["Thread", "Message", "Issue", "Pull request", "Repo file", "Image", "Snapshot"];
export function kindRank(kind) {
  const i = KIND_ORDER.indexOf(kind);
  return i < 0 ? KIND_ORDER.length : i;
}

/**
 * log.md as entries, newest first. A "## when · who" heading starts an entry;
 * "Label: value" lines become rows (a following plain line continues the value);
 * other lines before any row are notes.
 */
export function parseLog(text) {
  const entries = [];
  let cur = null;
  for (const line of String(text ?? "").split("\n")) {
    const head = /^##\s+(.*)$/.exec(line);
    if (head) {
      const [at, ...who] = head[1].split(" · ");
      cur = { heading: head[1].trim(), at: at.trim(), who: who.join(" · ").trim(), rows: [], notes: [] };
      entries.push(cur);
      continue;
    }
    if (!cur || !line.trim()) continue;
    const row = /^([A-Z][A-Za-z ]{0,30}):\s+(.*)$/.exec(line);
    if (row) cur.rows.push([row[1], row[2]]);
    else if (cur.rows.length) cur.rows[cur.rows.length - 1][1] += ` ${line.trim()}`;
    else cur.notes.push(line.trim());
  }
  const time = (e) => {
    const t = when(e.at);
    return Number.isFinite(t) ? t : -Infinity;
  };
  return entries.map((e, i) => [e, i]).sort(([a, i], [b, j]) => time(b) - time(a) || i - j).map(([e]) => e);
}
/** "4 Dec, 01:10" (or "4 Dec" when the heading has no time). */
export function logWhen(at) {
  const t = when(at);
  if (!Number.isFinite(t)) return String(at ?? "");
  return /\d\d:\d\d/.test(at) ? `${shortDate(at)}, ${new Date(t).toISOString().slice(11, 16)}` : shortDate(at);
}

/** Header meta: "12 articles · 36 sources · updated 2 h ago". */
export function brainSummary(data, now = Date.now()) {
  const times = [...data.articles.map((a) => a.updated), ...data.sources.map((s) => s.added)].filter((x) => Number.isFinite(when(x)));
  const latest = times.sort((a, b) => when(b) - when(a))[0];
  return [plural(data.articles.length, "article"), plural(data.sources.length, "source"), latest ? `updated ${ago(latest, now)}` : null]
    .filter(Boolean)
    .join(" · ");
}

export function apply(ctx) {
  const React = ctx.react;
  const h = React.createElement;
  const host = ctx.host;
  const Markdown = ctx.conversation?.ui?.Markdown;
  // Optional host controls. Missing on older hosts: use the plain fallbacks.
  const ui = ctx.reflect?.get?.("ui");

  const subscribe = (fn) => ctx.relay.subscribe(fn);
  const getSession = () => ctx.relay.snapshot().session;

  /** A result belongs to the deps it was started for. When deps change, the
   * hook reports loading in that same render, never the previous deps' result. */
  function useAsync(fn, deps) {
    const seen = React.useRef({ deps: undefined, gen: 0 });
    const same = seen.current.deps && deps.length === seen.current.deps.length && deps.every((d, i) => Object.is(d, seen.current.deps[i]));
    if (!same) seen.current = { deps, gen: seen.current.gen + 1 };
    const gen = seen.current.gen;
    const [state, setState] = React.useState({ loading: true, gen: 0 });
    React.useEffect(() => {
      let live = true;
      fn().then(
        (value) => live && setState({ value, gen }),
        (error) => live && setState({ error: String(error?.message ?? error), gen }),
      );
      return () => {
        live = false;
      };
    }, deps);
    return state.gen === gen ? state : { loading: true };
  }

  // ---- Styles. Core tokens only; hover and focus come from React state.

  const CARD = {
    display: "block",
    background: "var(--surface-panel)",
    border: "1px solid var(--border-standard)",
    borderRadius: "var(--radius-panel)",
    padding: "var(--space-4)",
    minWidth: 0,
  };
  const HOVER = { background: "var(--affordance-subtle-hover)" };
  const RING = { boxShadow: "0 0 0 2px var(--border-focus)", outline: "none" };
  const clamp = (lines) => ({ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" });
  const TITLE = { fontSize: "1.15rem", fontWeight: 600, lineHeight: 1.3, margin: 0, color: "var(--text-primary)", overflowWrap: "anywhere", ...clamp(2) };
  const BODY = { margin: "var(--space-1) 0 0", color: "var(--text-secondary)", overflowWrap: "anywhere" };
  const META = { margin: "var(--space-2) 0 0", fontSize: "0.85rem", color: "var(--text-tertiary)", overflowWrap: "anywhere" };
  const SECTION = { fontSize: "0.85rem", fontWeight: 600, color: "var(--text-tertiary)", margin: "var(--space-6) 0 var(--space-2)", letterSpacing: "0.02em" };
  const GRID = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))", gap: "var(--space-2)" };
  const STACK = { display: "grid", gap: "var(--space-2)" };
  const PILL = {
    display: "inline-block",
    whiteSpace: "nowrap",
    fontSize: "0.8rem",
    lineHeight: 1.4,
    padding: "0 var(--space-2)",
    borderRadius: "var(--radius-pill)",
    background: "var(--surface-inset)",
    color: "var(--text-secondary)",
  };
  const RESET = {
    button: { font: "inherit", color: "inherit", background: "transparent", border: "none", padding: 0, margin: 0, textAlign: "inherit", borderRadius: 0, letterSpacing: "inherit", lineHeight: "inherit", fontWeight: "inherit" },
    a: { color: "inherit", textDecoration: "none" },
  };
  const focusVisible = (el) => {
    try {
      return el.matches(":focus-visible");
    } catch {
      return true;
    }
  };

  /** A link or button with hover and a keyboard focus ring, styled inline. */
  function Pressable({ as = "button", onActivate, style, hoverStyle = null, children, ...rest }) {
    const [hover, setHover] = React.useState(false);
    const [ring, setRing] = React.useState(false);
    const props = {
      ...rest,
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
      onFocus: (e) => setRing(focusVisible(e.currentTarget)),
      onBlur: () => setRing(false),
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        onActivate?.();
      },
      style: { ...RESET[as], cursor: "pointer", ...style, ...(hover ? hoverStyle : null), ...(ring ? RING : null) },
    };
    if (as === "button") props.type = "button";
    else props.href = rest.href ?? "#";
    return h(as, props, children);
  }

  /** A quiet action: ui.Button when the host has it, else a plain button. */
  const action = (label, onClick, extra = {}) =>
    ui?.Button
      ? h(ui.Button, { key: label, variant: "ghost", size: "sm", onClick, ...extra }, label)
      : h("button", { key: label, type: "button", onClick, ...extra }, label);

  /** A "⋯" menu. Only with ui.Menu; without it, the details stay in tooltips and on the source page. */
  const moreMenu = (items, label = "More actions") =>
    ui?.Menu
      ? h("span", { onClick: (e) => e.stopPropagation(), style: { flex: "none" } }, h(ui.Menu, { items, "aria-label": label, align: "end" }))
      : null;
  const copy = (text) => (host?.writeClipboardText ? host.writeClipboardText(text) : navigator.clipboard?.writeText(text));

  const bar = (width, height = "0.9rem", extra) =>
    h("div", { "aria-hidden": true, style: { width, height, borderRadius: 6, background: "var(--surface-inset)", ...extra } });
  const skeletonCard = (key) =>
    h("div", { key, "aria-hidden": true, style: CARD }, bar("60%", "1.15rem"), bar("100%", "0.9rem", { marginTop: "var(--space-2)" }), bar("85%", "0.9rem", { marginTop: "var(--space-1)" }), bar("30%", "0.75rem", { marginTop: "var(--space-3)" }));
  const busy = (children) => h("div", { role: "status", "aria-busy": true, "aria-label": "Loading" }, children);
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const Skeleton = {
    grid: (n = 6) => busy(h("div", { style: GRID }, range(n).map((i) => skeletonCard(i)))),
    stack: (n = 5) => busy(h("div", { style: STACK }, range(n).map((i) => skeletonCard(i)))),
    text: () => busy(h("div", { style: { display: "grid", gap: "var(--space-2)" } }, range(8).map((i) => bar(i % 3 === 2 ? "70%" : "100%", "0.9rem", { key: i })))),
    article: () =>
      busy([
        h("div", { key: "t" }, bar("45%", "2rem"), bar("30%", "0.75rem", { marginTop: "var(--space-3)" })),
        h("div", { key: "b", style: { marginTop: "var(--space-6)", display: "grid", gap: "var(--space-2)" } }, range(8).map((i) => bar(i % 3 === 2 ? "70%" : "100%", "0.9rem", { key: i }))),
        h("div", { key: "s", style: { ...STACK, marginTop: "var(--space-6)" } }, range(3).map((i) => skeletonCard(i))),
      ]),
  };

  /** An empty or error state: heading, one sentence, one action, raw detail tucked away. */
  const notice = (title, sentence, act, detail) =>
    h("div", { style: CARD },
      h("h3", { style: { ...TITLE, fontSize: "1rem" } }, title),
      h("p", { style: BODY }, sentence),
      act ? h("div", { style: { marginTop: "var(--space-3)" } }, action(act[0], act[1])) : null,
      detail ? h("details", { style: { ...META, marginTop: "var(--space-3)" } }, h("summary", null, "Details"), h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, detail)) : null,
    );

  function Brain() {
    const session = React.useSyncExternalStore(subscribe, getSession);
    const [settings, setSettings] = React.useState(() => loadSettings(localStorage));
    const found = useAsync(() => discoverRepo(session, BRAIN_CHANNEL).catch(() => null), [session]);
    const repoUrl = found.value ?? settings.repoUrl;
    const store = React.useMemo(() => brainStore(session, found.loading ? "" : repoUrl), [session, repoUrl, found.loading]);
    const [view, setView] = React.useState({ kind: "articles" });
    const [reload, setReload] = React.useState(0);
    const index = useAsync(async () => {
      if (!store.available) return null;
      const snap = await store.read("index.md");
      const data = brainCore.readIndexData(snap.content);
      if (!data) throw new Error("index.md has no data block. Run build-index.mjs in the brain.");
      return { store, data, files: snap.files, head: snap.head };
    }, [store, reload]);
    // Keep the last index on screen while a Refresh reloads it.
    const last = React.useRef(null);
    const fresh = indexFor(index, store);
    if (fresh) last.current = fresh;
    const shown = fresh ?? (last.current && last.current.store === store ? last.current : null);
    const refreshing = !fresh && !!shown && !index.error;

    // Narrow layout: below ~520px the actions fold into a menu.
    const root = React.useRef(null);
    const [narrow, setNarrow] = React.useState(false);
    React.useEffect(() => {
      const el = root.current;
      if (!el || typeof ResizeObserver === "undefined") return undefined;
      const ro = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 520));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const open = (url) => {
      if (!url.startsWith(LINK_BASE)) return false;
      const [kind, id] = url.slice(LINK_BASE.length).split("/");
      if (kind === "wiki") setView({ kind: "article", slug: decodeURIComponent(id) });
      if (kind === "src") setView({ kind: "source", id });
      return true;
    };
    const tab = view.kind === "article" ? "articles" : view.kind === "source" ? "sources" : view.kind;
    const tabs = h(
      "nav",
      { "aria-label": "Brain", style: { display: "inline-flex", flexWrap: "wrap", gap: 2, padding: 2, borderRadius: "var(--radius-pill)", background: "var(--surface-inset)" } },
      [["articles", "Articles"], ["sources", "Sources"], ["log", "Log"], ["search", "Search"]].map(([k, label]) =>
        h(Pressable, {
          key: k,
          "aria-current": tab === k ? "page" : undefined,
          onActivate: () => setView({ kind: k }),
          style: {
            padding: "var(--space-1) var(--space-3)",
            borderRadius: "var(--radius-pill)",
            whiteSpace: "nowrap",
            fontWeight: 500,
            background: tab === k ? "var(--surface-control-selected)" : "transparent",
            color: tab === k ? "var(--text-control-selected)" : "var(--text-secondary)",
          },
          hoverStyle: tab === k ? null : { color: "var(--text-primary)" },
        }, label),
      ),
    );
    const acts = [
      ["Export", () => setView({ kind: "export" })],
      ["Refresh", () => setReload((n) => n + 1)],
      ["Settings", () => setView({ kind: "settings" })],
    ];
    const actions =
      narrow && ui?.Menu
        ? h(ui.Menu, { label: "More", align: "end", items: acts.map(([label, onSelect]) => ({ label, onSelect })) })
        : h("div", { style: { display: "flex", flexWrap: "wrap", gap: "var(--space-1)" } }, acts.map(([label, fn]) => action(label, fn)));
    const meta =
      refreshing ? "Refreshing…"
      : shown ? brainSummary(shown.data)
      : null;

    let body;
    if (view.kind === "settings")
      body = h(Settings, {
        settings,
        resolved: found.loading ? null : { url: repoUrl, discovered: !!found.value },
        save: (next) => {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
          setSettings(next);
          setView({ kind: "articles" });
        },
      });
    else if (!found.loading && !store.configured) body = notice("No brain repository", "Set the brain's repository URL in Settings.", ["Settings", () => setView({ kind: "settings" })]);
    else if (!found.loading && !store.available)
      body = notice("This Buzz can't read the brain", "It can't read relay repositories here. Update Buzz, or export from a clone.");
    else if (index.error && !shown)
      body = notice("Couldn't load the brain", "Reading the brain's index failed.", ["Try again", () => setReload((n) => n + 1)], index.error);
    else if (!shown)
      body = view.kind === "article" ? Skeleton.article() : view.kind === "sources" || view.kind === "log" ? Skeleton.stack() : Skeleton.grid();
    else {
      const ctxProps = { store, repoUrl, index: shown, open, setView, session, narrow };
      body =
        view.kind === "article" ? h(Article, { ...ctxProps, slug: view.slug })
        : view.kind === "source" ? h(Source, { ...ctxProps, id: view.id })
        : view.kind === "sources" ? h(Sources, ctxProps)
        : view.kind === "log" ? h(Log, ctxProps)
        : view.kind === "search" ? h(Search, ctxProps)
        : view.kind === "export" ? h(Export, { ...ctxProps, settings })
        : h(Articles, ctxProps);
    }
    return h("div", { ref: root, style: { padding: "var(--space-panel-inset)", overflow: "auto", height: "100%" } },
      h("header", { style: { marginBottom: "var(--space-4)" } },
        h("h1", { style: { margin: 0 } }, "Organizational brain"),
        h("div", { style: { ...META, marginTop: "var(--space-1)", minHeight: "1.3em" } }, meta ?? (index.error ? null : bar("40%", "0.85rem", { maxWidth: 320 }))),
      ),
      h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)", marginBottom: "var(--space-4)" } }, tabs, actions),
      index.error && shown
        ? h("div", { role: "alert", style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-4)" } },
            h("span", { style: { ...META, margin: 0, color: "var(--text-danger)", flex: "1 1 16rem" }, title: index.error }, "Refresh failed. You're seeing the brain as it was before."),
            action("Retry", () => setReload((n) => n + 1)),
          )
        : null,
      body,
    );
  }

  function Settings({ settings, resolved, save }) {
    const [url, setUrl] = React.useState(settings.repoUrl ?? "");
    const ok = (!url || REPO.test(url.trim())) && !ABANDONED_REPOS.has(url.trim());
    const problem = ok ? null : ABANDONED_REPOS.has(url.trim()) ? "That is the abandoned afb-brain draft repository." : "Not a relay repository URL.";
    const input = ui?.Input && ui?.Field
      ? h(ui.Field, { label: "Fallback repository URL", error: problem ?? undefined }, h(ui.Input, { value: url, onValueChange: setUrl }))
      : h("label", null, "Fallback repository URL", h("input", { value: url, onChange: (e) => setUrl(e.target.value), style: { width: "100%" } }), problem ? h("p", { style: { ...META, color: "var(--text-danger)" } }, problem) : null);
    return h("div", { style: CARD },
      h("h2", { style: { ...TITLE, marginBottom: "var(--space-2)" } }, "Settings"),
      h("p", { style: BODY }, `The brain is the Git repository bound to the afb-org-brain channel (${BRAIN_CHANNEL}). Buzz reads it as you. The repository URL is used only when that lookup finds no single repository.`),
      h("div", { style: { marginTop: "var(--space-4)" } }, input),
      resolved ? h("p", { style: META }, `In use: ${resolved.url || "none"} (${resolved.discovered ? "found from the channel" : "fallback URL"})`) : null,
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", marginTop: "var(--space-4)" } },
        ui?.Button
          ? h(ui.Button, { variant: "prominent", disabled: !ok, onClick: () => save({ repoUrl: url.trim() }) }, "Save")
          : h("button", { type: "button", disabled: !ok, onClick: () => save({ repoUrl: url.trim() }) }, "Save"),
        action("Use the default", () => setUrl(DEFAULT_REPO)),
      ),
    );
  }

  function ArticleCard({ index, article, setView, narrow }) {
    const linked = index.data.articles.filter((x) => x.slug !== article.slug && x.links.includes(article.slug)).length;
    const meta = [`Updated ${ago(article.updated)}`, plural(article.sources.length, "source"), linked ? `linked from ${linked}` : null].filter(Boolean);
    return h(Pressable, {
      as: "a",
      href: `#${encodeURIComponent(article.slug)}`,
      "aria-label": article.title,
      onActivate: () => setView({ kind: "article", slug: article.slug }),
      style: CARD,
      hoverStyle: HOVER,
    },
      h("h3", { style: TITLE }, article.title),
      article.summary ? h("p", { style: { ...BODY, ...clamp(2) } }, firstSentence(article.summary)) : null,
      h("p", { style: META, title: utc(article.updated) }, meta.join(" · ")),
    );
  }

  function Articles({ index, setView, narrow }) {
    const { start, rest } = orderArticles(index.data.articles);
    const cards = (list) => h("div", { style: GRID }, list.map((a) => h(ArticleCard, { key: a.slug, index, article: a, setView, narrow })));
    if (!index.data.articles.length) return notice("No articles yet", "Articles appear here once agents file and write them.");
    return h("div", null,
      start.length ? h("h2", { style: { ...SECTION, marginTop: 0 } }, "Start here") : null,
      start.length ? cards(start) : null,
      rest.length ? h("h2", { style: start.length ? SECTION : { ...SECTION, marginTop: 0 } }, start.length ? "All articles" : "Articles") : null,
      rest.length ? cards(rest) : null,
      index.data.wanted.length
        ? h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-1)", marginTop: "var(--space-4)" } },
            h("span", { style: { ...META, margin: 0 } }, "Not written yet:"),
            index.data.wanted.map((w) => h("span", { key: w, style: { ...PILL, background: "transparent", border: "1px dashed var(--border-standard)", color: "var(--text-tertiary)" } }, w)),
          )
        : null,
    );
  }

  function render(markdown, open, session) {
    return Markdown
      ? h(Markdown, { content: markdown, session, scale: "document", openLink: open })
      : h("pre", { style: { whiteSpace: "pre-wrap" } }, markdown);
  }

  /**
   * Host Markdown drops link titles and draws every link the same, so after it
   * renders: citation links become pills with the source title as tooltip, and
   * tables wrap instead of scrolling (a "When" column stays on one line).
   */
  function useDecorate(ref, titleOf, isWritten, deps) {
    React.useEffect(() => {
      const root = ref.current;
      if (!root) return undefined;
      const run = () => {
        for (const a of root.querySelectorAll(`a[href^="${LINK_BASE}src/"]`)) {
          const id = a.getAttribute("href").slice(LINK_BASE.length + 4);
          const title = titleOf(id);
          a.title = title;
          a.setAttribute("aria-label", `Source ${a.textContent}: ${title}`);
          Object.assign(a.style, PILL, { textDecoration: "none", marginLeft: "2px", padding: "0 0.4em", verticalAlign: "0.3em", lineHeight: 1.35, fontSize: "0.7rem", fontWeight: 600, border: "1px solid var(--border-standard)" });
        }
        // A link to an article nobody has written yet looks unfinished.
        for (const a of root.querySelectorAll(`a[href^="${LINK_BASE}wiki/"]`)) {
          const slug = decodeURIComponent(a.getAttribute("href").slice(LINK_BASE.length + 5));
          if (isWritten(slug)) continue;
          a.title = "Not written yet";
          Object.assign(a.style, { color: "var(--text-tertiary)", textDecorationStyle: "dashed" });
        }
        for (const table of root.querySelectorAll("table")) {
          Object.assign(table.style, { display: "table", width: "100%", whiteSpace: "normal", tableLayout: "auto" });
          const first = table.querySelector("th, td");
          const nowrap = first && /^\s*(when|date)\s*$/i.test(first.textContent ?? "");
          for (const row of table.rows) {
            for (const [i, cell] of [...row.cells].entries()) {
              cell.style.overflowWrap = "anywhere";
              if (i === 0 && nowrap) Object.assign(cell.style, { whiteSpace: "nowrap", overflowWrap: "normal" });
            }
          }
        }
      };
      run();
      if (typeof MutationObserver === "undefined") return undefined;
      const mo = new MutationObserver(run);
      mo.observe(root, { childList: true, subtree: true });
      return () => mo.disconnect();
    }, deps);
  }

  /** The viewer badge (docs/BRAIN.md): current blob = filing blob, and for text
   * sha256(bytes) starts with the id. */
  function useBadge(store, index, source, deep = true) {
    return useAsync(async () => {
      if (!source) return "missing";
      const blob = index.files.get(source.path)?.hash;
      if (!blob || blob !== source.filed_blob) return "changed";
      if (!deep) return "blob";
      const snap = await store.read(source.path);
      if (typeof snap.content !== "string") return "export";
      const digest = await sha256(utf8(snap.content));
      return digest.startsWith(source.id.slice(4)) ? "verified" : "changed";
    }, [store, index, source?.id, deep]);
  }

  /** The badge state on screen: an error or a missing result never reads as passed. */
  const badgeState = (state) => (state.value ?? (state.error ? "changed" : "checking"));
  const Badge = ({ state }) => {
    const b = badgeFor(state);
    return h("span", { title: b.title, style: { ...PILL, flex: "none", background: "transparent", padding: 0, color: b.color, fontWeight: 500 } }, b.label);
  };
  const Chip = ({ children }) => h("span", { style: { ...PILL, flex: "none" } }, children);

  function SourceCard({ store, index, repoUrl, id, n, setView, deep = false, showKind = false }) {
    const source = index.data.sources.find((s) => s.id === id);
    const state = useBadge(store, index, source, deep);
    const [hover, setHover] = React.useState(false);
    const [showPath, setShowPath] = React.useState(false);
    const go = () => setView({ kind: "source", id });
    const number = n ? h("span", { style: { ...PILL, flex: "none", fontWeight: 600 } }, String(n)) : null;
    if (!source)
      return h("div", { style: CARD },
        h("div", { style: { display: "flex", gap: "var(--space-2)", alignItems: "baseline" } }, number, h("span", { style: { ...TITLE, fontSize: "1rem", flex: 1, color: "var(--text-secondary)" }, title: id }, "A source that isn't in the brain"), h(Badge, { state: "missing" })),
      );
    const citedBy = index.data.articles.filter((a) => a.sources.includes(id)).length;
    const meta = [source.created ? `Captured ${shortDate(source.created)}` : null, source.author, citedBy ? `cited by ${plural(citedBy, "article")}` : null].filter(Boolean);
    return h("div", {
      onClick: go,
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
      style: { ...CARD, cursor: "pointer", ...(hover ? HOVER : null) },
    },
      h("div", { style: { display: "flex", gap: "var(--space-2)", alignItems: "flex-start" } },
        number,
        h("div", { style: { flex: 1, minWidth: 0 } },
          h(Pressable, { as: "a", href: `#${id}`, title: id, onActivate: go, style: { ...TITLE, fontSize: "1rem" } }, source.title || id),
        ),
        h(Badge, { state: badgeState(state) }),
        moreMenu([
          { label: "Copy source id", onSelect: () => copy(id) },
          { label: "Copy sha256", onSelect: () => copy(source.sha256) },
          { label: showPath ? "Hide file path" : "Show file path", onSelect: () => setShowPath((x) => !x) },
        ], `More for ${source.title || id}`),
      ),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center", marginTop: "var(--space-2)" } },
        showKind ? h(Chip, null, sourceKind(source)) : null,
        h("span", { style: { ...META, margin: 0, flex: "1 1 12rem" }, title: utc(source.created) }, meta.join(" · ")),
      ),
      showPath ? h("p", { style: { ...META, fontFamily: "var(--font-mono, monospace)" } }, source.path) : null,
      IMAGE.test(source.path) ? h(LocalImage, { source, repoUrl, head: index.head, thumb: true }) : null,
    );
  }

  const back = (label, onActivate) =>
    h(Pressable, { as: "a", href: "#", onActivate, style: { color: "var(--text-secondary)", fontSize: "0.9rem" }, hoverStyle: { color: "var(--text-primary)" } }, `← ${label}`);

  function Article({ store, repoUrl, index, slug, open, setView, session, narrow }) {
    const meta = index.data.articles.find((a) => a.slug === slug);
    const text = useAsync(async () => (meta ? (await store.read(meta.path)).content : null), [store, slug, index.head]);
    const body = typeof text.value === "string" ? brainCore.parseFrontMatter(text.value).body : null;
    const articleTitle = (s) => index.data.articles.find((a) => a.slug === s)?.title;
    const cited = React.useMemo(
      () => (body === null ? null : citeify(titleLinks(withoutTitle(body, meta?.title), articleTitle))),
      [body, meta?.title, index],
    );
    const ref = React.useRef(null);
    const titles = new Map(index.data.sources.map((s) => [s.id, s.title || s.id]));
    const written = new Set(index.data.articles.map((a) => a.slug));
    useDecorate(ref, (id) => titles.get(id) ?? "A source that isn't in the brain", (slug) => written.has(slug), [cited, index]);
    const head = back("Articles", () => setView({ kind: "articles" }));
    if (!meta) return h("div", null, head, h("div", { style: { marginTop: "var(--space-4)" } }, notice("Not written yet", `There's no article called "${slug}" yet. It's on the wanted list.`)));
    const backlinks = index.data.articles.filter((a) => a.slug !== slug && a.links.includes(slug));
    // Sources in the order the text first cites them, then any listed but not cited inline.
    const order = cited ? [...cited.order, ...meta.sources.filter((id) => !cited.order.includes(id))] : meta.sources;
    const line = [`Updated ${ago(meta.updated)}`, plural(meta.sources.length, "source"), backlinks.length ? `linked from ${backlinks.length}` : null].filter(Boolean);
    return h("div", null,
      head,
      h("div", { style: { display: "flex", alignItems: "flex-start", gap: "var(--space-2)", marginTop: "var(--space-2)" } },
        h("h1", { style: { margin: 0, flex: 1, minWidth: 0, overflowWrap: "anywhere" } }, meta.title),
        moreMenu([{ label: "Copy file path", onSelect: () => copy(meta.path) }], "More for this article"),
      ),
      h("p", { style: META, title: `${utc(meta.updated)} · ${meta.path}` }, line.join(" · ")),
      text.loading ? h("div", { style: { marginTop: "var(--space-4)" } }, Skeleton.text())
      : body === null ? h("div", { style: { marginTop: "var(--space-4)" } }, notice("Couldn't read this article", `Reading ${meta.path} failed.`, null, text.error))
      : h("div", { ref, style: { marginTop: "var(--space-4)", maxWidth: "48rem" } }, render(linkify(cited.markdown), open, session)),
      order.length ? h("h2", { style: SECTION }, "Sources") : null,
      order.length ? h("div", { style: STACK }, order.map((id, i) => h(SourceCard, { key: id, store, index, repoUrl, id, n: i + 1, setView, showKind: true }))) : null,
      backlinks.length ? h("h2", { style: SECTION }, "Linked from") : null,
      backlinks.length ? h("div", { style: GRID }, backlinks.map((a) => h(ArticleCard, { key: a.slug, index, article: a, setView, narrow }))) : null,
    );
  }

  function Sources({ store, repoUrl, index, setView }) {
    const [q, setQ] = React.useState("");
    const needle = q.trim().toLowerCase();
    const list = index.data.sources.filter((s) => !needle || [s.title, s.id, s.author, sourceKind(s)].some((x) => String(x ?? "").toLowerCase().includes(needle)));
    const kinds = [...new Set(list.map(sourceKind))].sort((a, b) => kindRank(a) - kindRank(b) || a.localeCompare(b));
    const filter = ui?.Input
      ? h(ui.Input, { value: q, onValueChange: setQ, placeholder: "Filter sources", "aria-label": "Filter sources" })
      : h("input", { value: q, onChange: (e) => setQ(e.target.value), placeholder: "Filter sources", "aria-label": "Filter sources", style: { width: "100%" } });
    return h("div", null,
      filter,
      !list.length ? h("div", { style: { marginTop: "var(--space-4)" } }, notice(needle ? "No matching sources" : "No sources yet", needle ? "Nothing matches that filter." : "Sources appear here once agents file them.")) : null,
      kinds.map((k) => {
        const of = sortSources(list.filter((s) => sourceKind(s) === k));
        return h("section", { key: k },
          h("h2", { style: SECTION }, `${k} · ${of.length}`),
          h("div", { style: STACK }, of.map((s) => h(SourceCard, { key: s.id, store, index, repoUrl, id: s.id, setView }))),
        );
      }),
    );
  }

  /** An image from the last verified export, only when that export is of this
   * repo at the commit the index was read at, and the bytes on disk still hash
   * to the source's sha256. Anything else shows the card (or, as a thumbnail, nothing). */
  function LocalImage({ source, repoUrl, head, thumb = false }) {
    const url = useAsync(async () => {
      const copy = copyFor(localStorage, repoUrl, head, source);
      if (!copy || !host?.readFile || !IMAGE.test(source.path) || source.path.split("/").includes("..")) return null;
      const bytes = await host.readFile(`${copy.dir}/${source.path}`);
      if ((await sha256(bytes)) !== source.sha256) return null;
      return URL.createObjectURL(new Blob([bytes], { type: source.mime || "application/octet-stream" }));
    }, [repoUrl, head, source?.path, source?.sha256]);
    React.useEffect(() => () => url.value && URL.revokeObjectURL(url.value), [url.value]);
    if (url.value)
      return h("img", {
        src: url.value,
        alt: source.title || source.path,
        style: thumb ? { display: "block", marginTop: "var(--space-2)", maxWidth: "100%", maxHeight: 160, borderRadius: "var(--radius-chip)", objectFit: "cover" } : { maxWidth: "100%" },
      });
    return thumb ? null : h("p", { style: BODY }, "Image files can't be read from the relay here. Run Export once to keep a local copy, then they show here. The export always contains them.");
  }

  function Source({ store, repoUrl, index, id, setView, open, session }) {
    const source = index.data.sources.find((s) => s.id === id);
    const state = useBadge(store, index, source);
    const content = useAsync(async () => (source ? (await store.read(source.path)).content : null), [store, id, index.head]);
    const head = back("Sources", () => setView({ kind: "sources" }));
    if (!source) return h("div", null, head, h("div", { style: { marginTop: "var(--space-4)" } }, notice("A source that isn't in the brain", `${id} isn't in the brain, so a citation to it is broken.`)));
    const citedBy = index.data.articles.filter((a) => a.sources.includes(id));
    const later = index.data.sources.filter((s) => s.supersedes === id);
    const rows = [
      ["Type", sourceKind(source)], ["Author", source.author],
      ["Created", source.created], ["Filed", source.added], ["File", source.path],
      ["Size", `${source.size} bytes`], ["Source id", source.id], ["sha256", source.sha256],
      ["Supersedes", source.supersedes ?? "—"],
    ];
    return h("div", null,
      head,
      h("div", { style: { display: "flex", alignItems: "flex-start", gap: "var(--space-2)", marginTop: "var(--space-2)" } },
        h("h1", { style: { margin: 0, flex: 1, minWidth: 0, overflowWrap: "anywhere" } }, source.title || id),
        moreMenu([
          { label: "Copy source id", onSelect: () => copy(id) },
          { label: "Copy sha256", onSelect: () => copy(source.sha256) },
        ], "More for this source"),
      ),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "center", marginTop: "var(--space-2)" } },
        h(Chip, null, sourceKind(source)),
        h(Badge, { state: badgeState(state) }),
      ),
      h("details", { style: { ...CARD, marginTop: "var(--space-4)" } },
        h("summary", { style: { cursor: "pointer", color: "var(--text-secondary)" } }, "Filing details"),
        h("dl", { style: { display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", gap: "var(--space-1) var(--space-4)", margin: "var(--space-3) 0 0" } },
          rows.flatMap(([k, v]) => [
            h("dt", { key: `${k}-k`, style: { color: "var(--text-tertiary)" } }, k),
            h("dd", { key: `${k}-v`, style: { margin: 0, color: "var(--text-primary)", overflowWrap: "anywhere" } }, v || "—"),
          ]),
        ),
      ),
      later.length ? h("p", { style: META }, "Superseded by ", later.map((s) => s.title || s.id).join(", ")) : null,
      h("div", { style: { ...CARD, marginTop: "var(--space-2)" } },
        content.loading ? range(6).map((i) => bar(i % 3 === 2 ? "70%" : "100%", "0.9rem", { key: i, marginTop: i ? "var(--space-2)" : 0 }))
        : typeof content.value === "string"
          ? (source.mime === "text/markdown" ? render(linkify(content.value), open, session) : h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, content.value))
          : h(LocalImage, { source, repoUrl, head: index.head }),
      ),
      citedBy.length ? h("h2", { style: SECTION }, "Cited by") : null,
      citedBy.length ? h("div", { style: GRID }, citedBy.map((a) => h(ArticleCard, { key: a.slug, index, article: a, setView }))) : null,
    );
  }

  /** Text with [[slug|label]] links, rendered inline (no Markdown block margins). */
  function inline(text, setView, titleOf = (slug) => slug) {
    const out = [];
    let at = 0;
    for (const m of String(text).matchAll(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g)) {
      if (m.index > at) out.push(text.slice(at, m.index));
      const slug = m[1].trim();
      out.push(h(Pressable, {
        key: m.index,
        as: "a",
        href: `#${encodeURIComponent(slug)}`,
        onActivate: () => setView({ kind: "article", slug }),
        style: { color: "var(--text-link)", textDecoration: "underline", textUnderlineOffset: 2 },
      }, (m[2] || titleOf(slug)).trim()));
      at = m.index + m[0].length;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }

  function Log({ store, index, setView }) {
    const titleOf = (slug) => index.data.articles.find((a) => a.slug === slug)?.title ?? slug;
    const text = useAsync(async () => (await store.read("log.md")).content, [store, index.head]);
    if (text.loading) return Skeleton.stack();
    if (typeof text.value !== "string") return notice("Couldn't read the log", "Reading log.md failed.", null, text.error);
    const entries = parseLog(text.value);
    if (!entries.length) return notice("Nothing logged yet", "Agents add an entry here each time they change the brain.");
    return h("div", { style: STACK }, entries.map((e, i) =>
      h("article", { key: i, style: CARD },
        h("h3", { style: { ...TITLE, fontSize: "1rem" }, title: e.at }, [logWhen(e.at), e.who].filter(Boolean).join(" · ")),
        e.notes.map((n, j) => h("p", { key: j, style: BODY }, inline(n, setView, titleOf))),
        e.rows.length
          ? h("dl", { style: { display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", gap: "var(--space-1) var(--space-4)", margin: "var(--space-3) 0 0" } },
              e.rows.flatMap(([k, v], j) => [
                h("dt", { key: `${j}-k`, style: { color: "var(--text-tertiary)" } }, k),
                h("dd", { key: `${j}-v`, style: { margin: 0, color: "var(--text-primary)", overflowWrap: "anywhere" } }, inline(v, setView, titleOf)),
              ]),
            )
          : null,
      ),
    ));
  }

  function Search({ store, index, setView, narrow }) {
    const [q, setQ] = React.useState("");
    // Article text read for full-text search, kept only for the revision it was read at.
    const [fullAt, setFullAt] = React.useState(null);
    const full = fullAt && fullAt.store === store && fullAt.head === index.head ? fullAt.out : null;
    const [reading, setReading] = React.useState(false);
    const needle = q.trim().toLowerCase();
    const hit = (...xs) => needle && xs.some((x) => String(x ?? "").toLowerCase().includes(needle));
    const arts = index.data.articles.filter((a) => hit(a.title, a.summary, a.slug) || (full?.[a.slug] ?? "").toLowerCase().includes(needle || "\u0000"));
    const srcs = index.data.sources.filter((s) => hit(s.title, s.id, s.author, s.type));
    const field = ui?.Input
      ? h(ui.Input, { value: q, onValueChange: setQ, placeholder: "Search titles and summaries", "aria-label": "Search" })
      : h("input", { value: q, placeholder: "Search titles and summaries", onChange: (e) => setQ(e.target.value), style: { width: "100%" }, "aria-label": "Search" });
    return h("div", null,
      field,
      h("div", { style: { marginTop: "var(--space-2)" } },
        full ? h("span", { style: { ...META, margin: 0 } }, "Searching article text too.")
        : action(reading ? "Reading articles…" : "Also search article text", async () => {
            setReading(true);
            const out = {};
            for (const a of index.data.articles) out[a.slug] = (await store.read(a.path)).content ?? "";
            setFullAt({ store, head: index.head, out });
            setReading(false);
          }, { disabled: reading }),
      ),
      needle ? h("h2", { style: SECTION }, `Articles · ${arts.length}`) : null,
      needle && arts.length ? h("div", { style: GRID }, arts.map((a) => h(ArticleCard, { key: a.slug, index, article: a, setView, narrow }))) : null,
      needle ? h("h2", { style: SECTION }, `Sources · ${srcs.length}`) : null,
      needle && srcs.length ? h("div", { style: STACK }, srcs.map((s) => h(SourceCard, { key: s.id, store, index, id: s.id, setView, showKind: true }))) : null,
    );
  }

  function Export({ store }) {
    const [state, setState] = React.useState({});
    const go = async () => {
      setState({ busy: "Starting…" });
      try {
        const result = await exportBrain(host, store, (busy) => setState({ busy }));
        if (result.errors) return setState({ errors: result.errors });
        // A browser download: Buzz saves it to Downloads under this unique name.
        const href = URL.createObjectURL(new Blob([result.zip], { type: "application/zip" }));
        const a = document.createElement("a");
        a.href = href;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
        rememberCopy(result, localStorage);
        setState({ filename: result.filename, articles: result.articles, sources: result.sources });
      } catch (e) {
        setState({ errors: [String(e?.message ?? e)] });
      }
    };
    return h("div", { style: CARD },
      h("h2", { style: { ...TITLE, marginBottom: "var(--space-2)" } }, "Export zip"),
      h("p", { style: BODY }, "Clones the brain, checks every file against its id and history, then packages exactly those verified bytes into a zip of plain Markdown and original files and downloads it. If any check fails, no zip is made."),
      h("div", { style: { marginTop: "var(--space-4)" } },
        ui?.Button
          ? h(ui.Button, { variant: "prominent", loading: !!state.busy, onClick: go }, state.busy ?? "Export zip")
          : h("button", { type: "button", onClick: go, disabled: !!state.busy }, state.busy ?? "Export zip"),
      ),
      state.filename ? h("p", { style: { ...BODY, color: "var(--text-success)" } }, `Downloaded ${state.filename} (${plural(state.articles, "article")}, ${plural(state.sources, "source")}).`) : null,
      state.errors ? h("div", { style: { marginTop: "var(--space-3)" } }, h("p", { style: { ...BODY, color: "var(--text-danger)" } }, "Export stopped. No zip was made:"), h("ul", { style: BODY }, state.errors.map((e, i) => h("li", { key: i }, e)))) : null,
    );
  }

  ctx.pages.register({ id: "brain", title: "Brain", primary: true, component: Brain });
}
