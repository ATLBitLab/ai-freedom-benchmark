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

export function apply(ctx) {
  const React = ctx.react;
  const h = React.createElement;
  const host = ctx.host;
  const Markdown = ctx.conversation?.ui?.Markdown;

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

  const card = (children, style) =>
    h("section", { className: "ui-card", style: { padding: "var(--space-panel-inset)", marginBottom: "var(--space-2)", ...style } }, children);
  const button = (label, onClick, extra) =>
    h("button", { type: "button", onClick, style: { marginRight: "var(--space-2)" }, ...extra }, label);
  const muted = (text) => h("span", { style: { color: "var(--color-text-secondary, gray)" } }, text);
  const badge = (state) => {
    const map = {
      verified: ["verified", "var(--color-success, green)"],
      changed: ["changed since filing", "var(--color-danger, crimson)"],
      export: ["checked at export", "var(--color-text-secondary, gray)"],
      checking: ["checking…", "var(--color-text-secondary, gray)"],
      missing: ["missing", "var(--color-danger, crimson)"],
      blob: ["unchanged since filing", "var(--color-text-secondary, gray)"],
    };
    const [label, color] = map[state] ?? map.checking;
    return h("span", { style: { color, fontSize: "0.85em", marginLeft: "var(--space-2)" } }, `● ${label}`);
  };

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

    const open = (url) => {
      if (!url.startsWith(LINK_BASE)) return false;
      const [kind, id] = url.slice(LINK_BASE.length).split("/");
      if (kind === "wiki") setView({ kind: "article", slug: decodeURIComponent(id) });
      if (kind === "src") setView({ kind: "source", id });
      return true;
    };
    const nav = h(
      "nav",
      { style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", marginBottom: "var(--space-2)" } },
      ["articles", "sources", "log", "search", "export", "settings"].map((k) =>
        h("button", { key: k, type: "button", "aria-pressed": view.kind === k, onClick: () => setView({ kind: k }) }, k[0].toUpperCase() + k.slice(1)),
      ),
      button("Refresh", () => setReload((n) => n + 1)),
    );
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
    else if (found.loading) body = card(muted("Finding the brain's repository…"));
    else if (!store.configured) body = card(h("p", null, "Set the brain's repository URL in Settings."));
    else if (!store.available)
      body = card(h("p", null, "This Buzz can't read relay repositories (no projectGit). Update Buzz, or export from a clone."));
    else if (index.error) body = card(h("p", null, `Couldn't load the brain: ${index.error}`));
    else if (!indexFor(index, store)) body = card(muted("Loading the brain…"));
    else {
      const ctxProps = { store, repoUrl, index: indexFor(index, store), open, setView, session };
      body =
        view.kind === "article" ? h(Article, { ...ctxProps, slug: view.slug })
        : view.kind === "source" ? h(Source, { ...ctxProps, id: view.id })
        : view.kind === "sources" ? h(Sources, ctxProps)
        : view.kind === "log" ? h(TextFile, { ...ctxProps, path: "log.md", title: "Log" })
        : view.kind === "search" ? h(Search, ctxProps)
        : view.kind === "export" ? h(Export, { ...ctxProps, settings })
        : h(Articles, ctxProps);
    }
    return h("div", { style: { padding: "var(--space-panel-inset)", overflow: "auto", height: "100%" } }, h("h1", null, "Organizational brain"), nav, body);
  }

  function Settings({ settings, resolved, save }) {
    const [url, setUrl] = React.useState(settings.repoUrl ?? "");
    const ok = (!url || REPO.test(url.trim())) && !ABANDONED_REPOS.has(url.trim());
    return card([
      h("h2", { key: "t" }, "Settings"),
      h("p", { key: "p" }, `The brain is the Git repository bound to the afb-org-brain channel (${BRAIN_CHANNEL}). Buzz reads it as you. The repository URL is used only when that lookup finds no single repository.`),
      h("label", { key: "ul" }, "Fallback repository URL", h("input", { value: url, onChange: (e) => setUrl(e.target.value), style: { width: "100%" } })),
      resolved ? h("p", { key: "r" }, muted(`In use: ${resolved.url || "none"} (${resolved.discovered ? "found from the channel" : "fallback URL"})`)) : null,
      h("p", { key: "s" },
        button("Save", () => save({ repoUrl: url.trim() }), { disabled: !ok }),
        button("Use the default", () => setUrl(DEFAULT_REPO)),
        ok ? null : muted(ABANDONED_REPOS.has(url.trim()) ? "That is the abandoned afb-brain draft repository." : "Not a relay repository URL."),
      ),
    ]);
  }

  function Articles({ index, setView }) {
    return card([
      h("h2", { key: "t" }, `Articles (${index.data.articles.length})`),
      h("ul", { key: "l" }, index.data.articles.map((a) =>
        h("li", { key: a.slug }, h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "article", slug: a.slug })) }, a.title), " ", muted(a.summary)),
      )),
      index.data.wanted.length ? h("p", { key: "w" }, muted(`Wanted: ${index.data.wanted.join(", ")}`)) : null,
    ]);
  }

  function render(markdown, open, session) {
    return Markdown
      ? h(Markdown, { content: markdown, session, scale: "document", openLink: open })
      : h("pre", { style: { whiteSpace: "pre-wrap" } }, markdown);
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

  function SourceRow({ store, index, id, setView }) {
    const source = index.data.sources.find((s) => s.id === id);
    // Lists check blobs only; the source page runs the full badge.
    const state = useBadge(store, index, source, false);
    return h("li", null,
      h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "source", id })) }, id),
      " ", source ? source.title : muted("not in the brain"),
      badge(state.value ?? (state.error ? "changed" : "checking")),
    );
  }

  function Article({ store, index, slug, open, setView, session }) {
    const meta = index.data.articles.find((a) => a.slug === slug);
    const text = useAsync(async () => (meta ? (await store.read(meta.path)).content : null), [store, slug]);
    if (!meta) return card(h("p", null, `No article [[${slug}]] yet. It's on the wanted list.`));
    const backlinks = index.data.articles.filter((a) => a.links.includes(slug));
    const body = typeof text.value === "string" ? brainCore.parseFrontMatter(text.value).body : null;
    return h("div", null,
      card([
        h("p", { key: "m" }, muted(`Updated ${meta.updated || "?"} · ${meta.path}`)),
        text.loading ? h("p", { key: "l" }, muted("Loading…"))
        : body === null ? h("p", { key: "e" }, `Couldn't read ${meta.path}. ${text.error ?? ""}`)
        : h("div", { key: "b" }, render(linkify(body), open, session)),
      ]),
      card([
        h("h3", { key: "s" }, `Cited sources (${meta.sources.length})`),
        h("ul", { key: "sl" }, meta.sources.map((id) => h(SourceRow, { key: id, store, index, id, setView }))),
        h("h3", { key: "b" }, `Backlinks (${backlinks.length})`),
        h("ul", { key: "bl" }, backlinks.map((a) =>
          h("li", { key: a.slug }, h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "article", slug: a.slug })) }, a.title)),
        )),
      ]),
    );
  }

  function Sources({ store, index, setView }) {
    const types = [...new Set(index.data.sources.map((s) => s.type || "other"))].sort();
    return card(types.map((t) =>
      h("div", { key: t },
        h("h3", null, t),
        h("ul", null, index.data.sources.filter((s) => (s.type || "other") === t).map((s) =>
          h(SourceRow, { key: s.id, store, index, id: s.id, setView }),
        )),
      ),
    ));
  }

  /** An image from the last verified export, only when that export is of this
   * repo at the commit the index was read at, and the bytes on disk still hash
   * to the source's sha256. Anything else shows the card. */
  function LocalImage({ source, repoUrl, head }) {
    const url = useAsync(async () => {
      const copy = copyFor(localStorage, repoUrl, head, source);
      if (!copy || !host?.readFile || !IMAGE.test(source.path) || source.path.split("/").includes("..")) return null;
      const bytes = await host.readFile(`${copy.dir}/${source.path}`);
      if ((await sha256(bytes)) !== source.sha256) return null;
      return URL.createObjectURL(new Blob([bytes], { type: source.mime || "application/octet-stream" }));
    }, [repoUrl, head, source?.path, source?.sha256]);
    React.useEffect(() => () => url.value && URL.revokeObjectURL(url.value), [url.value]);
    return url.value
      ? h("img", { src: url.value, alt: source.path, style: { maxWidth: "100%" } })
      : muted("Image files can't be read from the relay here. Run Export once to keep a local copy, then they show here. The export always contains them.");
  }

  function Source({ store, repoUrl, index, id, setView, open, session }) {
    const source = index.data.sources.find((s) => s.id === id);
    const state = useBadge(store, index, source);
    const content = useAsync(async () => (source ? (await store.read(source.path)).content : null), [store, id]);
    if (!source) return card(h("p", null, `${id} isn't in the brain. A citation to it is broken.`));
    const citedBy = index.data.articles.filter((a) => a.sources.includes(id));
    const later = index.data.sources.filter((s) => s.supersedes === id);
    const rows = [
      ["Title", source.title], ["Type", source.type], ["Author", source.author],
      ["Created", source.created], ["Filed", source.added], ["File", source.path],
      ["Size", `${source.size} bytes`], ["sha256", source.sha256],
      ["Supersedes", source.supersedes ?? "—"],
    ];
    return h("div", null,
      card([
        h("h2", { key: "t" }, source.title || id, badge(state.value ?? "checking")),
        h("table", { key: "m" }, h("tbody", null, rows.map(([k, v]) => h("tr", { key: k }, h("th", { style: { textAlign: "left", paddingRight: "var(--space-2)" } }, k), h("td", { style: { wordBreak: "break-all" } }, v || "—"))))),
        later.length ? h("p", { key: "s" }, "Superseded by ", later.map((s) => s.id).join(", ")) : null,
      ]),
      card(
        content.loading ? muted("Loading…")
        : typeof content.value === "string"
          ? (source.mime === "text/markdown" ? render(linkify(content.value), open, session) : h("pre", { style: { whiteSpace: "pre-wrap" } }, content.value))
          : h(LocalImage, { source, repoUrl, head: index.head }),
      ),
      card([
        h("h3", { key: "c" }, `Cited by (${citedBy.length})`),
        h("ul", { key: "l" }, citedBy.map((a) => h("li", { key: a.slug }, h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "article", slug: a.slug })) }, a.title)))),
      ]),
    );
  }

  function TextFile({ store, path, title, open, session }) {
    const text = useAsync(async () => (await store.read(path)).content, [store, path]);
    return card([
      h("h2", { key: "t" }, title),
      text.loading ? h("p", { key: "l" }, muted("Loading…"))
      : typeof text.value === "string" ? h("div", { key: "b" }, render(linkify(text.value), open, session))
      : h("p", { key: "e" }, `Couldn't read ${path}. ${text.error ?? ""}`),
    ]);
  }

  function Search({ store, index, setView }) {
    const [q, setQ] = React.useState("");
    const [full, setFull] = React.useState(null);
    const needle = q.trim().toLowerCase();
    const hit = (...xs) => needle && xs.some((x) => String(x ?? "").toLowerCase().includes(needle));
    const arts = index.data.articles.filter((a) => hit(a.title, a.summary, a.slug) || (full?.[a.slug] ?? "").toLowerCase().includes(needle || "\u0000"));
    const srcs = index.data.sources.filter((s) => hit(s.title, s.id, s.author, s.type));
    return card([
      h("input", { key: "q", value: q, placeholder: "Search titles and summaries", onChange: (e) => setQ(e.target.value), style: { width: "100%" }, "aria-label": "Search" }),
      h("p", { key: "f" },
        full ? muted("Searching article text too.") : button("Also search article text", async () => {
          const out = {};
          for (const a of index.data.articles) out[a.slug] = (await store.read(a.path)).content ?? "";
          setFull(out);
        }),
      ),
      h("h3", { key: "a" }, `Articles (${needle ? arts.length : 0})`),
      h("ul", { key: "al" }, needle ? arts.map((a) => h("li", { key: a.slug }, h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "article", slug: a.slug })) }, a.title))) : null),
      h("h3", { key: "s" }, `Sources (${needle ? srcs.length : 0})`),
      h("ul", { key: "sl" }, needle ? srcs.map((s) => h("li", { key: s.id }, h("a", { href: "#", onClick: (e) => (e.preventDefault(), setView({ kind: "source", id: s.id })) }, `${s.id} ${s.title}`))) : null),
    ]);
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
    return card([
      h("h2", { key: "t" }, "Export zip"),
      h("p", { key: "p" }, "Clones the brain, checks every file against its id and history, then packages exactly those verified bytes into a zip of plain Markdown and original files and downloads it. If any check fails, no zip is made."),
      h("p", { key: "b" }, button(state.busy ?? "Export zip", go, { disabled: !!state.busy })),
      state.filename ? h("p", { key: "ok" }, `Downloaded ${state.filename} (${state.articles} articles, ${state.sources} sources).`) : null,
      state.errors ? h("div", { key: "e" }, h("p", null, "Export stopped. No zip was made:"), h("ul", null, state.errors.map((e, i) => h("li", { key: i }, e)))) : null,
    ]);
  }

  ctx.pages.register({ id: "brain", title: "Brain", primary: true, component: Brain });
}
