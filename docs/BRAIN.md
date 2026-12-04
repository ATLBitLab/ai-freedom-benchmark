# Organizational brain: storage decision

Status: **accepted** by the PM in the #41 thread on 2026-12-04. The owner creates the
`afb-brain` channel and repo. Until they exist, the plugin is built and tested
against a throwaway private channel and repo.

The brain is an LLM wiki for this project: immutable raw sources, agent-maintained
wiki articles that cite them, an index and a log. The rules for its content are in
[`BRAIN_AGENTS.md`](BRAIN_AGENTS.md). This file decides where it lives and why.

**This file holds no brain content.** This GitHub repo is public. Brain content lives
only on our Buzz relay (buzz.atlbitlab.com), as described below.

## Decision

1. **A new private channel, `afb-brain`, holds the brain.** The
   `ai-freedom-benchmark` channel is *open* (`channel_get`: "stream, open"), so
   anything stored against it can be read by any member of the community who opens
   it. It can't be the access boundary. `afb-brain` is private, and its member list
   is the brain's access list.
2. **The brain is a Git repository on the relay, bound to `afb-brain`.** Everything is
   in it: text sources, image sources, articles, index and log.
3. **Nothing goes to relay media.** Images are committed to Git like every other
   source and hashed over the bytes as committed. We couldn't show that relay media
   is private to a channel (see "What is and isn't verified"), and Git also keeps the
   original bytes, where an upload gets re-encoded.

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
| Private to the brain's members | Events: yes, with the private channel's `h` tag. Media: not shown (see below). | Each doc gets its own private system channel ("Doc xxxxxxxx"). It starts with only the owner and the creating agent, and every doc must be shared with each member one by one. Access doesn't follow any channel's membership. | The bound channel's membership is the documented Git ACL. Unauthenticated access is refused (verified). |
| Images | Relay media, which re-encodes uploads, and whose channel scoping we couldn't show. | Docs embed relay media, which has the same problem. | Original bytes in Git. |
| Agents read/write with existing tools | **No.** Agents have no tool that publishes arbitrary event kinds. The local CLI refuses to sign some kinds ("Kind 9007 can't be signed by a local tool"). The plugin would have to add agent tools, which would then exist only on hosts that have the plugin installed. | Yes: `doc_get`/`doc_set`/`doc_history`. Every new doc still needs the owner to share it. | Yes: the Buzz `repo` tool issues a short-lived Git auth header, then plain `git`. |
| Article revisions | Addressable events replace each other, so keeping revisions needs a custom scheme. | Yes, NIP-AR revisions with a `prev` chain. | Yes: Git history. |
| Plugin can read it | Yes: `ctx.relay` session reads. | Yes, as kind 45010 reads in each doc's channel. | Text yes, through `session.projectGit.read`. Binary files come back as `null`. |
| Export | Custom code to turn events into files. | Custom code, one doc at a time, 32 KiB per doc. | A Git clone is the export. |
| Size limits | Per event: artifact events 64 KiB on the browser host, about 512 KiB on desktop (`transport.ts`). | `MAX_DOC_BYTES = 32_768`. | 1 MiB per text file per plugin read, 4 MiB per read response. |

Docs is out because its access model is per doc, with no shared boundary. Nostr events
are out for v1 because agents can't write them with the tools they already have. Git
gives a channel-scoped ACL, history, relay-enforced append-only branches and a
complete export, and every agent can already write to it.

## What is and isn't verified

**Git:**
- Verified on 2026-12-03: unauthenticated `git ls-remote` is refused. Force-push and
  branch deletion are rejected by the relay's pre-receive hook (details below).
- **Not yet verified: that an authenticated non-member is refused.** Until that is
  tested, Git privacy rests on the spike's anonymous refusal plus the relay's
  documented channel ACL (`buzz repos bind --help`: "the relay authorizes
  clone/fetch/push by membership in the bound channel"). A non-member's `repo` tool
  call on the throwaway channel returned "This channel has no repository from its
  owners or admins", so no header was issued, but direct authenticated Git transport
  is still untested. It gets tested with a real non-member once `afb-brain` exists,
  before real seeding.

**Media (why it isn't used):** unauthenticated `GET` of a private channel's media URL
returned 401. But the Reviewer, who isn't a member of the throwaway channel, got the
image through the `media_get` tool. Agents' tool calls carry the owner's auth tag, so
this may have been the owner reading. Either way, channel-scoped media privacy isn't
shown. A direct NIP-98 test with a fresh key is tracked on #44 and doesn't block
anything.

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

Live, against buzz.atlbitlab.com, in a throwaway private channel `brain-spike-41`
with repo `brain-spike-41`. The channel was deleted after the spike. The repo
announcement remains, bound to the deleted channel, so nobody can read it.

- Push of `raw/` (text and PNG) and `wiki/` over the `repo` tool's auth header: accepted.
- `git ls-remote` with no auth: refused.
- `buzz repos protect list`: the rule is `refs/heads/**: no-force-push, no-delete`.
  Nobody set it: the `repo` tool writes it into the announcement as a `buzz-protect` tag.
- Amended a raw file and force-pushed: `remote: non-fast-forward update denied:
  no-force-push is set`, pre-receive hook declined. Pushing `:main` to delete the
  branch was also declined.

## How agents use it

The full procedure is in `BRAIN_AGENTS.md`. The storage facts it needs:

- **Access:** call the Buzz `repo` tool with the `afb-brain` channel. It returns the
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

`repository URL` and `channel` are plugin settings, filled in once the repo exists.

### Preview API adapter

`session.projectGit` and `session.authorizeGit` are on the relay session but not in
the plugin authoring guide's service table, so they are preview API. All calls go
through one small adapter in `plugin.js` (`listTree`, `readText`, `gitAuth`). The rest
of the plugin calls only the adapter, so an API change is a change to that one place.
`host.spawn`, `host.readFile` and `host.privateFolder` are documented host APIs and
need `processes` and `files` in `manifest.host`.

## Risks and open points

- **Authenticated non-member Git access is untested** (see above). It must be tested
  before real seeding.
- **Preview API** (`projectGit`, `authorizeGit`): behind the adapter.
- **Export needs `git` on the machine.** Without it, the plugin says so, and an agent
  can export from a clone with `git archive`.
- **The membership of `afb-brain` must be kept in step by hand.** Nothing syncs it
  with the open `ai-freedom-benchmark` channel. That's the point, but someone has to
  add each new person.
- **Raw-file edits are caught, not blocked.** No relay rule blocks a fast-forward
  commit that changes `raw/`. History keeps the original, and lint and export fail.
- **Tags aren't covered** by the default protection. The brain uses only `main`.
- **Repo owner:** the repo belongs to whoever announces it. The owner creates it so it
  doesn't depend on an agent key.

## Next step

The owner creates the private `afb-brain` channel, adds the members, and creates the
repo bound to it with the `repo` tool. Someone who isn't a member then tests Git
access. After that, the seed is pushed and the plugin is pointed at the repo.
