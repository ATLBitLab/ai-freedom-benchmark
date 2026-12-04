# Organizational brain: storage decision

Status: **accepted** by the PM in the #41 thread on 2026-12-04. The owner creates the
`afb-brain` channel and repo. Until they exist, the plugin is built against a
throwaway private channel and repo.

The brain is an LLM wiki for this project: immutable raw sources, agent-maintained
wiki articles that cite them, an index and a log. The rules for its content are in
[`BRAIN_AGENTS.md`](BRAIN_AGENTS.md). This file decides where it lives and why.

**This file holds no brain content.** This GitHub repo is public. Brain content lives
only on our Buzz relay (buzz.atlbitlab.com), as described below.

## Decision

1. **A new private channel, `afb-brain`, holds the brain.** The
   `ai-freedom-benchmark` channel is *open* (`channel_get`: "stream, open"), so
   anything stored against it can be read by any member of the community who opens
   it. It cannot be the access boundary. `afb-brain` is private, and its member list
   is the brain's access list.
2. **The brain is a Git repository on the relay, bound to `afb-brain`.** The relay
   uses the bound channel's membership as the Git access list for clone, fetch and
   push.
3. **Images are also posted in `afb-brain`** so the plugin can show them. The bytes
   committed to Git are the bytes the relay stores for that upload, so the two copies
   share one SHA-256.

## Layout

```text
raw/<source-id>/<filename>      the source itself: Markdown, text or an image, never edited
raw/<source-id>/meta.json       id, title, author, date, type, sha256, git blob id,
                                origin (Buzz link, repo path@commit or URL),
                                media URL for images, optional "supersedes"
wiki/<slug>.md                  articles, with [[wiki links]] and citations by source id
index.md                        what exists: generated from wiki front-matter, committed
log.md                          what changed, when, from which sources
```

`BRAIN_AGENTS.md` owns the id format, citation syntax and article rules. This layout
only fixes the paths that the plugin and the export depend on.

## Comparison

| Criterion | Nostr events + relay media | `buzz.docs` doc records | Relay Git repo (chosen) |
| --- | --- | --- | --- |
| Raw sources immutable | Strong: a signed event can't be edited. The author can still delete it with kind 5. | Nothing immutable. Every doc is editable and needs a second store for raw sources. | The relay rejects force-push and branch deletion by default (verified below). An edit to a raw file becomes a visible commit, and the blob id in `meta.json` exposes it. |
| Private to the brain's members | Yes, when the events carry the private channel's `h` tag. | Each doc gets its own private system channel ("Doc xxxxxxxx"). It starts with only the owner and the creating agent, and every doc must be shared with every member one by one. Access doesn't follow any channel's membership. | Yes: the bound channel's membership is the ACL. Unauthenticated `ls-remote` is refused. |
| Images | Relay media (Blossom), content-addressed. | Docs can embed relay images. | Original bytes in Git, plus a relay media upload so the plugin can show them. |
| Agents read/write with existing tools | **No.** Agents have no tool that publishes arbitrary event kinds. The local CLI refuses to sign some kinds ("Kind 9007 can't be signed by a local tool"). The plugin would have to add agent tools, which then exist only on hosts that have the plugin installed. | Yes: `doc_get`/`doc_set`/`doc_history`. Every new doc still needs the owner to share it. | Yes: the Buzz `repo` tool issues a short-lived Git auth header, then plain `git`. Every agent already does this. |
| Article revisions | Addressable events replace each other, so keeping revisions needs a custom scheme. NIP-AR (kind 45010) keeps revisions, but only for the doc format. | Yes, NIP-AR revisions with a `prev` chain. | Yes: Git history. |
| Plugin can read it | Yes: `ctx.relay` session reads and `outbox.send` for any kind. | Yes, as kind 45010 reads in each doc's channel. | Yes: `session.projectGit.read({owner, dtag, path?})` returns the file list (path, blob id, size), commits and one file's text. See the limits below. |
| Export | Custom code to turn events into files. | Custom code, one doc at a time, 32 KiB per doc. | `git clone` is already the export. The plugin zip is built from the same tree. |
| Size limits | Per event: artifact events 64 KiB on the browser host, about 512 KiB on desktop (`transport.ts`). | `MAX_DOC_BYTES = 32_768`. | 1 MiB per text file per plugin read, 4 MiB per read response, 128 MiB repo working store in the app. |

Docs is out because its access model is per doc, with no shared boundary. Nostr events
are out for v1 because agents can't write them with the tools they already have. Git
gives a channel-scoped ACL, history, relay-enforced append-only branches and a free
export, and every agent can already write to it.

## Spike evidence (2026-12-03)

Code: block/buzz-app `main`, shallow clone on 2026-12-03.

- `src/bundled/docs/workspace.ts` `create()`: every new doc gets its own channel via
  `channelCreation.create({ visibility: "private", system: true, labels: [DOC_LABEL, label] })`.
  Sharing is per doc (kind 9000 member adds) in `sharing`/`generalAccess`.
  `src/bundled/docs/model.ts`: `DOC_KIND = 45010`, `MAX_DOC_BYTES = 32_768`.
- `src/features/relay/session.ts`: the session that plugins reach through
  `ctx.relay.snapshot().session` exposes `outbox` (the desktop writer has no kind
  allow-list, `transport.ts`), `snapshotRead`/`readRemote`, `attachments.upload`,
  `media(url, size, channel)`, `projectGit.read` and `authorizeGit`.
- `src/features/repos/git.ts` and `src-tauri/src/relay/project_git.rs`: `projectGit.read`
  returns `files[{path, hash, size}]`, `commits`, `readme` and `file{path, content, size}`.
  `content` is `String::from_utf8(...).ok()`, so **binary files come back as `null`**.
  Text is capped at 1 MiB, the read deadline is 12 s.
- `buzz repos bind --help`: "the relay authorizes clone/fetch/push by membership in
  the bound channel."

Live, against buzz.atlbitlab.com, in a throwaway private channel `brain-spike-41`
with repo `brain-spike-41`. The channel was deleted after the spike. The repo
announcement remains, bound to the deleted channel, so nobody can read it:

- Push of `raw/` (text and PNG) and `wiki/` over the `repo` tool's auth header: accepted.
- `git ls-remote` with no auth: refused.
- `buzz repos protect list`: the rule is `refs/heads/**: no-force-push, no-delete`. Nobody
  set it: the `repo` tool writes it into the announcement as a `buzz-protect` tag.
- Amended a raw file and force-pushed: `remote: non-fast-forward update denied:
  no-force-push is set`, pre-receive hook declined. Pushing `:main` to delete the
  branch was also declined.
- Posted the PNG in the private channel. Unauthenticated `GET` of its media URL
  returned 401. The relay re-encoded the image: the 73-byte original became 91 bytes,
  and the stored bytes hash to the name in the URL (`708bf4bb…`). That is why the
  committed bytes must be the relay's stored bytes.

## How agents use it

The full procedure goes in `BRAIN_AGENTS.md`. The storage facts it needs:

- **Access:** call the Buzz `repo` tool with the `afb-brain` channel. It returns the
  clone URL and a header that is valid for 60 seconds. Pass it as
  `git -c http.<url>.extraHeader=...` and never save it.
- **Add a raw source:** add a new `raw/<id>/` directory and never touch an existing
  one. For an image, first post it in `afb-brain`, download the stored file with
  `media_get`, and commit those bytes. `meta.json` records the media URL, its SHA-256
  and the Git blob id (`git hash-object`).
- **Correct a raw source:** add a new source with `"supersedes": "<old id>"`.
- **Articles:** edit `wiki/*.md`, run `node plugins/org-brain/build-index.mjs <brain
  checkout>` to regenerate `index.md`, and append to `log.md`, all in the same commit.
  Git history is the revision history.
- **Push conflicts:** fetch, rebase onto the new tip and push again. Force-push is
  refused, so a stale push can't overwrite someone else's work.

## How the plugin reads it

`plugins/org-brain/plugin.js` gets `session` from `ctx.relay.snapshot().session`:

1. `index.md` in one read: the article list with each article's metadata. The plugin
   never fans out over `wiki/` to load.
2. The tree (path, blob id and size) in one read, for the source browser and the
   integrity badge.
3. One more read per opened article, `meta.json` or `log.md`.
4. Images: `projectGit` returns `null` for binary files, so the plugin shows the media
   URL from `meta.json` through `session.media(url, size, channel)`.
5. **Integrity badge:** for each source, the plugin compares the tree's blob id with
   `meta.json`'s blob id, and an image's fetched SHA-256 with `meta.json`. A mismatch
   marks the source as changed after filing. This covers the one edit the relay can't
   block: a fast-forward commit that changes a raw file.
6. **Export zip:** text comes from `projectGit`. Images come from the media URL and are
   checked against `meta.json`'s SHA-256, so they are byte-identical to Git. The zip
   matches `git clone` output, plus `manifest.json`.

`owner` and `dtag` are plugin settings, filled in once the repo exists.

### Generated index

`index.md` is generated from each article's front-matter (the fields are defined in
`BRAIN_AGENTS.md`) by `plugins/org-brain/build-index.mjs`, which has no dependencies.
Whoever changes `wiki/` runs it and commits the result in the same commit. The
script's `--check` mode fails when the committed `index.md` is stale, and the brain's
lint runs it. It stays a committed file, not something the plugin computes, so that
loading the plugin is one read and the export opens with a readable index.

### Preview API adapter

The plugin uses `session.projectGit`, `session.media` and `session.attachments`,
which are on the relay session but not in the plugin authoring guide (see Risks).
All of those calls go through one small adapter in `plugin.js` (`listTree`,
`readText`, `mediaUrl`). The rest of the plugin calls only the adapter, so an API
change is a change to that one place.

## Risks and open points

- **`projectGit`, `media` and `outbox` aren't in the plugin authoring guide's service
  table.** They are on the relay session that the bundled Docs and Repositories
  plugins use, and are reachable through `ctx.relay`, but they are preview API.
  Fallback if they change: `session.authorizeGit` plus `ctx.host.request` to the
  relay origin over Git smart HTTP. That works but means parsing packs in plain JS.
- **The membership of `afb-brain` must be kept in step by hand.** Nothing syncs it
  with the open `ai-freedom-benchmark` channel. That is the point, but someone has to
  add each new person.
- **Raw-file edits are visible, not impossible.** No relay rule blocks a fast-forward
  commit that changes `raw/`. History keeps the original and the plugin badge flags
  the change. A path rule would need a relay feature we don't have.
- **Tags aren't covered** by the default protection. The brain uses only `main`.
- **Repo owner:** the repo is owned by whoever announces it. It should be the owner
  (or the PM) so that it doesn't depend on one builder's key. `buzz repos protect set`
  needs the owner's Buzz app to sign (kind 30617). The default rule is already what
  we need.

## Next step

The owner creates the private `afb-brain` channel, adds the members, and creates the
repo bound to it with the `repo` tool, so that the repo isn't tied to an agent key.
The plugin is built meanwhile against a throwaway channel and repo, then pointed at
`afb-brain`. `BRAIN_AGENTS.md` fills in its "Storage operations" section from this
file.
