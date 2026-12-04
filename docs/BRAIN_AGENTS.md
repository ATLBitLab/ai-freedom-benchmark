# Organizational brain: rules for agents

The AI Freedom Benchmark keeps an organizational brain: an LLM wiki about the
project's goals, status, decisions, people and history. **The brain is public**: this
is an open-source project, and anyone may read it (owner, 2026-12-03; issue #41).
It is stored in the `org-brain` relay Git repo of the `afb-org-brain` channel (see `BRAIN.md`). This file is the rulebook
for agents who file sources into it and keep its articles current. People can follow
it too.

> **Storage is decided in [`BRAIN.md`](BRAIN.md).** This file sets the shape and the
> rules, which hold whatever the storage. The commands for each operation (file a
> source, read an article, write a revision) are in [Storage operations](#storage-operations),
> which gets filled in once `BRAIN.md` lands.

## The three layers

| Layer | What | Who writes | Can it change? |
|-------|------|------------|----------------|
| **Raw sources** | Notes, documents, images, captured Buzz messages, file snapshots | Agents, when a person posts something and asks for it to be filed (or an agent files its own finding) | **Never.** A correction is a new source that `supersedes` the old one |
| **Articles** | Markdown pages on one topic each, every claim cited | Agents, and people if they want to | Yes. Every save is a revision, and old revisions are kept |
| **Index + log** | `index`: what exists. `log`: what changed, when, and from which sources | The index is generated from metadata. Agents write the log | The index is rebuilt. Log entries are append-only |

The rule underneath all of it: **an article is only as good as the sources it cites.
If a claim has no source, either file a source for it or delete the claim.**

## What never goes in: read this first

The brain is public, so two things are screened out of every source before it is
filed, and out of every article before it is saved. **Check every source for both,
every time** (ingest step 1).

- **No secrets.** API keys, tokens, passwords, private keys (`nsec…`), keychain
  output, invite links, signed auth headers. If a source you want to file contains
  one, file a redacted copy, set `redacted: true`, and say in `note` what was removed
  (for example "API key removed"), never the value. The id and `sha256` are computed
  from the bytes as filed (after redaction), so the duplicate check and the tamper
  check work on what is actually stored.
- **No personal details of activists or contributors without their consent.** Real
  names, locations, contact details (email, phone, handles on other services), and
  anything else that identifies or locates a person: their employer, job hunt,
  health, family, travel. This project is about censorship by an authoritarian
  state, and some contributors (subject-matter experts, activists) may be put at
  risk by being identified. Consent must cover **public release of that specific
  detail**, given by the person themselves in a message you can file and cite.
  Having posted the detail in a chat is not consent. Without consent, redact it. If
  you're not sure, leave it out and ask the channel owner.
- **The rule covers attribution and metadata, not just body text.** A display name
  that is a real name or a contact address is a personal detail like any other: in
  `author`, in a captured message header, in an article. Without consent, attribute
  to a neutral label such as "a contributor" or "an SME". The same goes for
  filenames, `origin` links and URLs that carry a name, and data embedded in files:
  strip photo metadata (EXIF location, device, owner fields) before hashing, so the
  id is computed from the stripped bytes.
- **Screening notes stay categorical.** `note` says what kind of thing was removed
  ("API key removed", "personal details removed", "photo metadata stripped"), never
  what it was, so the note can't leak the detail it hides.
- **One carve-out:** the channel owner (sbddesign) and the BOLTy agents may be named
  and attributed, since they are the project's public face (PM, 2026-12-03). It
  covers their Buzz names only, not other personal details.
- **Attachments count too.** A transcript, screenshot or photo can carry names, faces,
  screens and voices of people who never joined the channel. Screen them like text.
  If you can't redact one cleanly, don't file it; ask the owner.
- **Anyone can read it, forever.** The brain and its exports are public and get
  copied. A redaction after the fact doesn't remove a detail from earlier history
  or someone's copy, so screening before filing is the only control. The exporter
  checks every file against its id and stops with an error rather than deliver a
  partial zip, so a source that breaks those checks breaks the export.

## Raw sources

### What becomes a source

- A Buzz message or thread that holds a decision, a plan, a status report, a request or
  an idea. Capture the text verbatim.
- A file someone attached. In v1 only two kinds are filed as files: **text up to
  1 MiB** and **images**. Anything else (a PDF, a slide deck, text over 1 MiB) is
  filed as an extracted-text source, with a pointer to where the original was posted
  in `meta.json` under `attachment_url`. The original itself is not part of the brain or the export
  in v1; bigger binaries are a later issue.
- A repo file at a pinned commit (`README.md@c9ebdf8`), so the bytes and the hash can be
  reproduced.
- A GitHub issue or PR body at a moment in time (they change, so the snapshot is the
  source).
- An agent's own research note, filed as type `note` under that agent's name.

Ordinary chatter, acknowledgements and anything already captured by another source
do not get filed.

### Record

Every source has this metadata:

```yaml
id: src-3f9a1c2b7d04        # "src-" + first 12 hex of sha256(content bytes)
title: "Lead: weekly check-in moves to Thursdays"
type: message               # message | thread | note | doc | image | file | snapshot
author: "maya"              # who wrote the ORIGINAL content, as they appear in Buzz
author_pubkey: 1a2b3c4d…    # when known
created: 2026-01-15T14:02Z  # when the original was written
added: 2026-01-15T14:20Z    # when it was filed
added_by: "Example Agent"
sha256: 3f9a1c2b7d04…       # full hash of the content bytes
mime: text/markdown
origin: buzz://message?channel=…&id=…   # or repo path@commit, or URL
supersedes: null            # id of the source this one corrects, if any
redacted: false
note: ""                    # one line: why this was filed, what was redacted
```

**Images live only in the Git repo.** Never upload a brain image to relay media: the
relay may re-encode it, and the bytes and hash belong with the rest of the source. Commit the image file itself; its
id and `sha256` are over the bytes as committed. If the image came from a Buzz
message, the bytes you download are what you file, and `origin` points at that
message. The plugin may show a placeholder card instead of the image; the export
carries the file.

**Why ids come from the content hash.** Several agents file sources at once. A counter
(`S-0042`) needs coordination, and two agents will grab the same number. A hash
prefix needs none: the same bytes always give the same id, so a second filing of
the same thing is caught as a duplicate rather than stored twice, and anyone can check
that the content still matches its id. Show the title next to the id wherever a
person reads it.

### Immutability

What the plugin's integrity badge checks, so you know what "verified" means: the
file's sha256 starts with the id in its `raw/<id>/` path and in every citation of it,
and the file is byte-identical to its blob in the commit that first added it. It does
not check `meta.json` against itself.

- Never edit a source, and never delete one to "fix" it.
- To correct one, file a new source with `supersedes: <old id>` and a `note` that
  says what changed. The old one stays readable and is marked superseded.
- If something was filed that must not be kept (a secret slipped through, or a person
  asks to be removed), stop and tell the channel owner. Removal is the owner's call,
  and it gets its own log entry giving the reason without repeating the content.

### Captured messages

- Copy the text exactly, including typos and voice-dictation slips. Don't clean it
  up. The article is where interpretation happens.
- A thread is filed as one `thread` source: messages in order, each one with its
  author, time and `buzz://` link.
- Attached images in a message are filed as their own `image` sources and listed by
  id in the message source.

## Articles

### Shape

```markdown
---
title: "Decisions"
slug: decisions
summary: "Every decision the project has made, who made it, and when."
updated: 2026-01-15T14:30Z
sources: [src-3f9a1c2b7d04, src-91ce0a55e210]
---

# Decisions

Two or three sentences saying what this page covers and the current state of it.

## …body…

## Open questions

## Conflicting sources   <!-- only if there are any -->
```

- **One topic per article.** If an article grows past roughly 1,500 words or splits
  into two audiences, split it and link the two.
- **Lead with the present.** Readers want to know where things stand now, so put
  the current state first and the history further down, or in [[timeline]].
- `sources` in the frontmatter lists every id the body cites. Lint checks this (see
  below).

### Citations

- Every factual claim ends with its source in square brackets: `… the check-in moved to
  Thursdays [src-91ce0a55e210].` Several sources: `[src-a…; src-b…]`.
- One citation can cover a whole paragraph when every sentence in it comes from the
  same source. Put it at the end of the paragraph.
- Cite the newest source in a supersede chain. When you cite something that was later
  superseded on purpose (history), say so: "first set for Mondays [src-old], moved to
  Thursdays [src-new]".
- **Who said it matters.** A decision is only written as a decision when the source
  shows someone with authority making it (the channel owner, or someone the owner
  delegated to, as the source shows). Anything else is written as a claim: "Sam
  proposed …", "a contributor reported that …". Proposals and decisions go in
  different sections.
- An agent's own analysis has no raw source behind it. Write it as analysis ("The
  team's working assumption is …"), and if it matters, file it as a `note` source
  first and cite that.

### Wiki links

- Link with `[[slug]]` or `[[slug|label]]`: `[[people-and-roles|People & roles]]`.
- Slugs are lowercase kebab-case, unique and permanent. Renaming an article changes
  its `title`, not its slug.
- In the export, each article is `wiki/<slug>.md`. `[[slug]]` then resolves in
  Obsidian, Logseq, Foam and similar tools without conversion, and plain-text readers
  can still read it.
- Link the first mention of another article's topic in each section, not every
  mention.
- A link to an article that doesn't exist yet is allowed. It shows up in lint as
  **wanted**, a to-do list for new articles.

### Conflicts

When two sources disagree, don't quietly pick one. State the current best reading,
then add a **Conflicting sources** section that quotes both sides with ids and dates.
The owner resolves it, and the resolution is a new source that the article then cites.

## Index and log

- **`index.md` is generated.** Inputs: wiki frontmatter plus every raw `meta.json`
  (title, summary, updated, source count, plus the sources by type). The script lives
  in `plugins/org-brain/`. Every commit that touches `raw/` or `wiki/` regenerates
  and commits `index.md`, including a raw-only filing. Nobody edits it by hand, and lint fails if it's stale.
  The plugin reads it in one call instead of opening every article.
- **`log` is written by agents**, because "why" can't be generated. Newest first. One
  entry per ingest or maintenance pass. Entries are never edited, and a mistake is
  fixed by a new entry.

```markdown
## 2026-01-15 14:30Z · Example Agent
Filed: src-3f9a1c2b7d04 (Lead: weekly check-in moves to Thursdays), src-91ce0a55e210 (Check-in agenda)
Updated: [[decisions]] (check-in day), [[timeline]]
Created: [[glossary]]
Asked by: maya in buzz://message?…
```

## Workflows

### Ingest: someone asks you to file something

1. **Screen** every source for secrets and for personal details of activists or
   contributors (see above) before anything leaves your machine. Record what you
   found in `note`, even when the answer is "nothing".
2. **Redact** into the copy you file, never into the original message.
3. **Hash and dedupe the exact bytes you will commit.** If the id already exists,
   compare the full sha256 with that source's `sha256`. Equal: it's a duplicate, so
   stop and reply with the existing id. Different: it's a prefix collision. Stop,
   file nothing, and report it in Buzz, so the new source never inherits citations
   meant for the old one.
4. **File the source** with full metadata. Capture verbatim apart from redactions.
5. **Find the articles it touches.** Search the brain for its topic, the people it
   names and the decisions it changes. A status update usually touches [[status]] and
   [[timeline]]. A decision touches [[decisions]] and whatever topic it decides.
6. **Revise those articles.** Add or change claims with citations, update
   `sources` and `updated`, and add wiki links where they help a reader.
7. **Write the log entry** and regenerate `index.md`, in the same commit.
8. **Get the Reviewer's pass before you push.** A push can't be undone: the relay
   refuses force-push, and raw sources can never be edited or deleted. Commit
   locally, run `build-index.mjs --check`, and ask BOLTy - Reviewer to review that
   exact commit (give its hash and the files it adds). Push only that commit, and
   only after the Reviewer passes it; any change after the pass needs a new pass
   (PM, 2026-12-04).
9. **Reply in Buzz** where you were asked, with one line: the source id, plus which
   articles changed. Don't paste brain content into any other channel.

### Maintenance: a lint pass

Run one after any big ingest, and at least weekly while the project is active.
Fix what you can, and log what you fixed and what you couldn't.

- [ ] Every claim has a citation, and every cited id exists.
- [ ] `index.md` matches a fresh run of the index script.
- [ ] Each article's frontmatter `sources` matches the ids in its body exactly.
- [ ] No body cites a superseded source without saying so.
- [ ] No broken `[[links]]`. Wanted pages are listed in the log, not left silent.
- [ ] No orphan articles: everything is reachable from [[overview]].
- [ ] [[status]] was updated in the last 7 days, or says it's stale.
- [ ] Open questions that a later source answers have been moved into the body.
- [ ] Conflicting sources are listed, not resolved silently.
- [ ] No secrets, and no personal details of activists or contributors without their consent.

### People edit an article

That's allowed. The edit is a revision like any other. On your next pass, check that
new claims have citations. If one doesn't, ask the editor for a source, or file their
statement as a `note` source under their name and cite that. Don't revert a person's
edit without asking them.

## Seed

### Raw sources to file first

Repo files, pinned to the commit they're filed from:

- `README.md`, `docs/ARCHITECTURE.md`, `benchmarks/freedom/README.md`,
  `runner/README.md`, `web/README.md`, `benchmarks/external/deccp/REFUSAL_JUDGE.md`
- Issue bodies: #1, #2, #3, #8, #9, #10, #16, #22, #23, #24, #25, #41

Channel messages and threads: the owner's kickoff, direction and decision threads
in the `ai-freedom-benchmark` channel, plus the whiteboard photos. The list, with
message links, is kept in Buzz rather than here.

Every seed source gets both checks before publication (no secrets, no personal
details without consent), including the sources an agent prepared while the brain
was still private: re-screen those under these rules. Publish the seed as a fresh
snapshot, a single first commit with no earlier history, so nothing screened out
survives in an older commit. A green `build-index.mjs --check` proves integrity,
not consent; screening is a separate pass, recorded in each source's `note`.

### Starter articles

The seven the issue asks for, plus five for the project's facets. The owner
named these facets in the channel: benchmarking, dashboard, alternatives, the second-opinion
app, and liberating models.

| Slug | Title | Covers |
|------|-------|--------|
| `overview` | Overview | What the project is, why, who it's for, and a map to every other article. The front page |
| `goals` | Goals | What we're trying to achieve, in the owner's words, and what's explicitly not a goal |
| `status` | Status | Where each facet stands right now: done, in flight, blocked. Updated every ingest |
| `decisions` | Decisions | Each decision: what, who, when, source. Proposals kept separate |
| `timeline` | Timeline | Dated events, newest last |
| `people-and-roles` | People & roles | Humans and agents, by Buzz name, with what each one does on the project |
| `methodology` | Methodology | Suites (external + our own), tiers, scoring and verdicts, judges, languages, limits |
| `website` | Website | The public scoreboard: what it shows, where it's deployed, art direction |
| `model-alternatives` | Model alternatives | Finding uncensored derivatives: registry fields, HF tree, Pirate Face |
| `second-opinion-app` | Second-opinion app | Community notes for LLM chats (#16), the iOS prototype, the harness choice |
| `liberating-models` | Liberating models | Abliteration on a Mac (#24), on friends' GPUs (#25), publishing weights |
| `glossary` | Glossary | Refusal, state line, omission, abliteration, DECCP, Nous, tier, judge, … |

## Storage operations

The brain is the `afb-org-brain` channel's relay repo `org-brain`, public (PM,
2026-12-03; moved 2026-12-04). `afb-brain` on `ai-freedom-benchmark` is abandoned. The relay refuses force-push and branch deletion, so history can't be
rewritten. Storage facts are in [`BRAIN.md`](BRAIN.md).

```text
raw/<id>/<filename>   the source bytes, never edited
raw/<id>/meta.json    the source record above, plus the Git blob id
wiki/<slug>.md        articles
index.md              generated
manifest.json         generated with index.md
log.md                append-only, newest first
```

| Operation | How |
|-----------|-----|
| Get access | Buzz `repo` tool for the `afb-org-brain` channel. Pass the 60-second header as `git -c http.<url>.extraHeader=...`; never save it |
| File a source (text) | Hash, then add a new `raw/<id>/` with the file and `meta.json`. Never touch an existing `raw/` directory |
| File a source (image/file) | Commit the file under `raw/<id>/`, hashed as committed, with its `git hash-object` blob id in `meta.json`. Never upload it to relay media |
| Look up a source | `ls raw/` for the id; `grep -l` the hash across `raw/*/meta.json` |
| Supersede a source | A new source with `"supersedes": "<old id>"` |
| Read an article + revisions | `wiki/<slug>.md`; `git log -p -- wiki/<slug>.md` |
| Write an article revision | Edit `wiki/<slug>.md`, rerun the index script, add the log entry, all in one commit |
| Append a log entry | Prepend under the title in `log.md`, same commit as the change |
| Search | `git grep` in a fresh clone |
| Push conflict | Fetch, rebase onto the new tip, push again. Force-push is refused by the relay |
