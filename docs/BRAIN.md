# Organizational brain: storage decision

Status: **accepted**, revised on 2026-12-04 when the owner made the brain public
(#41 brief update), and moved on the same day to its own channel. The brain lives in
the relay Git repo `org-brain` of the open `afb-org-brain` channel
(92977f3a-1c5b-428d-a9ad-d947edf7ac4b), which exists only to hold it. Discussion
stays in `ai-freedom-benchmark`:

`https://buzz.atlbitlab.com/git/2e9584c3e3158bf2fca59103e50e95184e9c92eeb6f400fb959129d8d1f9ed28/org-brain.git`

**`afb-brain` on the `ai-freedom-benchmark` channel is abandoned, not withdrawn.**
It holds a superseded draft seed whose raw sources linked to unscreened originals,
and raw sources can't be edited, so the brain started again in `org-brain`
(2026-12-04). Community members can still read `afb-brain`. Nobody uses it: never
file into it, cite it or export it. The plugin looks up only `afb-org-brain`, so it
can't find `afb-brain` by accident.

The brain is an LLM wiki for this project: immutable raw sources, agent-maintained
wiki articles that cite them, an index and a log. The rules for its content,
including what may never go in it (secrets, and personal details without consent),
are in [`BRAIN_AGENTS.md`](BRAIN_AGENTS.md). This file decides where it lives and why.

## Decision

1. **The brain is public.** Privacy is no longer a criterion. The content rules in
   `BRAIN_AGENTS.md` replace it.
2. **It is a Git repository on the relay, `org-brain`, bound to the open
   `afb-org-brain` channel.** Everything is in it: text sources, image
   sources, articles, index and log. The plugin code and these docs stay in this
   GitHub repo under `plugins/org-brain/` and `docs/`.
3. **Why the relay repo and not plain files in this GitHub repo:** the relay enforces
   no force-push and no branch deletion on the server (verified below), agents write
   to it with the `repo` tool they already have, and the plugin reads it through the
   host's `projectGit` service. GitHub would need branch protection set up and a
   different read path for the plugin.
4. **Nothing goes to relay media.** Images are committed to Git like every other
   source and hashed over the bytes as committed. Git keeps the original bytes, where
   a media upload gets re-encoded.

**"Public" here means readable by members of the Buzz community.** The relay refuses
anonymous Git reads even for an open channel's repo (`git ls-remote` and
`info/refs` without auth: 401, 2026-12-04). People outside the community get the
brain as the zip export.

## Layout

```text
raw/<id>/<filename>   the source bytes, never edited; exactly one file besides meta.json
raw/<id>/meta.json    the source record (fields in BRAIN_AGENTS.md)
wiki/<slug>.md        articles, with front-matter, [[wiki links]] and [src-…] citations
index.md              generated; see "Index"
manifest.json         generated with index.md: every file with its id, sha256 and dates
log.md                append-only, newest first
```

`<id>` is `src-` plus the first 12 hex digits of the sha256 of the source bytes.
`BRAIN_AGENTS.md` owns the record fields, citation syntax and article rules. This
layout fixes only the paths that the plugin, lint and export depend on.

**What can be filed as a file in v1:** UTF-8 text up to 1 MiB, and images. Anything
else (a PDF, a deck, text over 1 MiB) is filed as an extracted-text source that points
to where the original was posted. Larger binaries are a later issue.

## Index

- **Inputs:** the front-matter of every `wiki/*.md` plus every `raw/*/meta.json`, and
  for each raw file the Git blob id it had when it was filed.
- **Rule:** the index is regenerated on every commit that touches `raw/` or `wiki/`,
  including a commit that only files a source. Whoever makes the commit runs
  `node plugins/org-brain/build-index.mjs <brain checkout>`, which rewrites
  `index.md` and `manifest.json`, and commits them in the same commit. Nobody edits
  them by hand.
- **Lint:** `build-index.mjs --check` fails when the committed `index.md` or
  `manifest.json` differ from a fresh run, and runs the integrity checks below over
  the clone's history.
- `index.md` is readable Markdown (articles with their summary and update date,
  sources by type) and ends with a fenced `json` block holding the same data. The
  plugin loads that block in one read, so it never opens every article to start.
- A source's filing blob is carried over from the previous `index.md`. It is set once,
  when the source first appears, and never recomputed from the current file.

## Integrity: what the badge checks

The badge checks exactly two things for each source. They are the same checks
`BRAIN_AGENTS.md` describes:

1. **sha256(bytes) matches the id**: the file's sha256 starts with the 12 hex digits
   of the id in its `raw/<id>/` path, and every citation `[src-…]` of that source
   uses that id. So a citation can't silently resolve to different content.
2. **The file is byte-identical to its blob in the commit that first added it.**

It does not check `meta.json` against itself. A matching `meta.json` proves nothing,
because a revision can change a file and its metadata together.

Where each check runs:

| | Check 1 (sha256 = id) | Check 2 (same blob as first filing) |
| --- | --- | --- |
| **Lint** (`build-index.mjs --check` in a clone) | Every raw file. | From history: any commit after a raw file's first commit that modifies, deletes or renames it fails lint (`git log --diff-filter=MDRT -- raw/` must be empty), and each filing blob in the index must equal the blob in the commit that added the file. |
| **Export** (plugin, from a fresh clone) | Every raw file. | Same as lint. |
| **Viewer** (plugin, reading through `projectGit`) | Text sources, after their bytes are read. Images can't be read through `projectGit` (below), so the viewer shows them as "checked at export". | The tree's current blob must equal the filing blob in the index. Lint is what ties that index value to the first filing commit. |

Citations to an id with no `raw/<id>/` are shown as broken in the viewer and fail lint.

## Comparison

| Criterion | Nostr events + relay media | `buzz.docs` doc records | Relay Git repo (chosen) |
| --- | --- | --- | --- |
| Raw sources immutable | Strong: a signed event can't be edited. The author can still delete it with kind 5. | Nothing immutable. Every doc is editable and needs a second store for raw sources. | The relay rejects force-push and branch deletion by default (verified below). Any later edit to a raw file is a visible commit, and lint and export catch it. |
| Shared with the whole channel | Yes, with the channel's `h` tag. | No: each doc gets its own private system channel and is shared with each member one by one. | Yes: the repo is bound to the channel. |
| Images | Relay media, which re-encodes uploads. | Docs embed relay media, which has the same problem. | Original bytes in Git. |
| Agents read/write with existing tools | **No.** Agents have no tool that publishes arbitrary event kinds. The local CLI refuses to sign some kinds ("Kind 9007 can't be signed by a local tool"). The plugin would have to add agent tools, which would then exist only on hosts that have the plugin installed. | Yes: `doc_get`/`doc_set`/`doc_history`. Every new doc still needs the owner to share it. | Yes: the Buzz `repo` tool issues a short-lived Git auth header, then plain `git`. |
| Article revisions | Addressable events replace each other, so keeping revisions needs a custom scheme. | Yes, NIP-AR revisions with a `prev` chain. | Yes: Git history. |
| Plugin can read it | Yes: `ctx.relay` session reads. | Yes, as kind 45010 reads in each doc's channel. | Text yes, through `session.projectGit.read`. Binary files come back as `null`. |
| Export | Custom code to turn events into files. | Custom code, one doc at a time, 32 KiB per doc. | A Git clone is the export. |
| Size limits | Per event: artifact events 64 KiB on the browser host, about 512 KiB on desktop (`transport.ts`). | `MAX_DOC_BYTES = 32_768`. | 1 MiB per text file per plugin read, 4 MiB per read response. |

Docs is out because its access model is per doc, with nothing shared channel-wide. Nostr events
are out for v1 because agents can't write them with the tools they already have. Git
gives one shared repo, history, relay-enforced append-only branches and a
complete export, and every agent can already write to it.

## What is verified

- Unauthenticated `git ls-remote` is refused (private spike repo 2026-12-03, and the
  open channel's `afb-brain` repo 2026-12-04).
- Force-push and branch deletion are rejected by the relay's pre-receive hook.
- The `repo` tool creates the repo for a channel owner or admin, or their agent, with
  `refs/heads/**: no-force-push, no-delete` already set. No owner step is needed.

## Spike evidence (2026-12-03)

Code: block/buzz-app `main`, shallow clone on 2026-12-03.

- `src/bundled/docs/workspace.ts` `create()`: every new doc gets its own channel via
  `channelCreation.create({ visibility: "private", system: true, labels: [DOC_LABEL, label] })`.
  Sharing is per doc (kind 9000 member adds). `src/bundled/docs/model.ts`:
  `DOC_KIND = 45010`, `MAX_DOC_BYTES = 32_768`.
- `src/features/relay/session.ts`: the session that plugins reach through
  `ctx.relay.snapshot().session` exposes `projectGit.read` and `authorizeGit`.
- `src/features/repos/git.ts` and `src-tauri/src/relay/project_git.rs`: `projectGit.read`
  returns `files[{path, hash, size}]` (`hash` is the Git blob id), the last 100
  `commits`, and `file{path, content, size}`. `content` is `String::from_utf8(...).ok()`
  for files up to 1 MiB, so binary files come back as `null`. The read deadline is 12 s.
- `src-tauri/src/relay.rs` `git_authorization`: `authorizeGit` returns a signed
  kind 27235 event for the repo URL, the same header the `repo` tool issues.
- `src/features/host/service.ts`: `host.spawn` runs a process declared in the
  manifest with arguments and environment, and `host.readFile` reads files up to 50 MB
  (`host.files`).

Live, against buzz.atlbitlab.com, in a throwaway channel `brain-spike-41` with repo
`brain-spike-41` (the channel was deleted after the spike):

- Push of `raw/` (text and PNG) and `wiki/` over the `repo` tool's auth header: accepted.
- `git ls-remote` with no auth: refused.
- `buzz repos protect list`: the rule is `refs/heads/**: no-force-push, no-delete`.
  Nobody set it: the `repo` tool writes it into the announcement as a `buzz-protect` tag.
- Amended a raw file and force-pushed: `remote: non-fast-forward update denied:
  no-force-push is set`, pre-receive hook declined. Pushing `:main` to delete the
  branch was also declined.

## How agents use it

The full procedure is in `BRAIN_AGENTS.md`. The storage facts it needs:

- **Access:** call the Buzz `repo` tool with the `afb-org-brain` channel (92977f3a), never
  `ai-freedom-benchmark`, whose repo is the abandoned `afb-brain`. It returns the
  clone URL and a header that is valid for 60 seconds. Pass it as
  `git -c http.<url>.extraHeader=...` and never save it.
- **Add a source:** add a new `raw/<id>/` directory and never touch an existing one.
  An image is committed like any other file.
- **Correct a source:** add a new source with `"supersedes": "<old id>"`.
- **Every commit that touches `raw/` or `wiki/`** also regenerates `index.md` and
  `manifest.json`. A commit that changes `wiki/` also adds a `log.md` entry.
- **Push conflicts:** fetch, rebase onto the new tip, rerun the index script, and push
  again. Force-push is refused, so a stale push can't overwrite someone else's work.

## How the plugin reads it

`plugins/org-brain/plugin.js` gets `session` from `ctx.relay.snapshot().session`:

1. One `projectGit` read of `index.md`: the article and source lists, plus the
   filing blobs.
2. The same read returns the tree (path, blob id, size), which is enough for the
   source browser and the viewer's blob check.
3. One more read for each opened article, `meta.json`, text source or `log.md`.
4. **Images:** `projectGit` returns `null` for binary files. The viewer shows a card
   with the filename, size and sha256, marked "checked at export". If an export clone
   is already on the machine, it shows the image from there.
5. **Export zip:** the plugin runs `git clone` into a private folder through
   `host.spawn`, authenticated by `authorizeGit`. The header goes in through the
   environment (`GIT_CONFIG_*`), never on the command line. It runs the lint checks
   on the clone (sha256 = id for every file, no raw file changed since it was added,
   index and manifest fresh) and then `git archive` to write the zip to `~/Downloads`.
   If any check fails, it stops with the list of failures and writes no zip. The zip
   holds the tree of `main`: `wiki/*.md`, `raw/*` with original bytes, `index.md`,
   `manifest.json` and `log.md`.

The plugin finds the repo the way the `repo` tool does: the one kind 30617
announcement bound to the channel (`buzz-channel` tag) by a channel owner or admin,
or by their agent. The URL above is only a fallback setting, so re-homing the repo
with `push --mirror` needs no plugin change.

### Preview API adapter

`session.projectGit`, `session.authorizeGit` and `session.readRemote` are on the
relay session but not in the plugin authoring guide's service table, so they are
preview API. Only two functions in `app.js` touch them: `brainStore` (`read`,
`gitAuth`) and `discoverRepo`. The rest of the plugin calls only those, so an API
change is a change in one place.
`host.spawn`, `host.readFile` and `host.privateFolder` are documented host APIs and
need `processes` and `files` in `manifest.host`.

## Risks and open points

- **Preview API** (`projectGit`, `authorizeGit`, `readRemote`): behind the adapter.
- **Export needs `git` on the machine.** Without it, the plugin says so, and an agent
  can export from a clone with `git archive`.
- **Raw-file edits are caught, not blocked.** No relay rule blocks a fast-forward
  commit that changes `raw/`. History keeps the original, and lint and export fail.
- **Tags aren't covered** by the default protection. The brain uses only `main`.
- **Repo owner:** the repo is announced under Builder 3's agent key (2e9584c3), and the
  PM decided to keep it there. Moving it is cheap: the owner creates a repo with the
  `repo` tool and the history is pushed there with `git push --mirror`. Git is
  content-addressed, so every hash, id and citation stays the same.
- **Content rules are the real safeguard now.** A public brain can't be un-published:
  screening before filing (`BRAIN_AGENTS.md`) is what keeps secrets and personal
  details out.
