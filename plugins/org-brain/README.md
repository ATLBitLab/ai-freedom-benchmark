# Organizational brain (Buzz plugin)

Read the AI Freedom Benchmark brain inside the Buzz desktop app: wiki articles with
working `[[wiki links]]` and backlinks, the raw sources they cite with an integrity
badge, search, the log, and a verified **Export zip**.

The brain itself isn't in this folder. It lives in the relay Git repo bound to the
`afb-org-brain` channel ([`docs/BRAIN.md`](../../docs/BRAIN.md)). The content
rules are in [`docs/BRAIN_AGENTS.md`](../../docs/BRAIN_AGENTS.md).

## Install (people)

You need the Buzz desktop app and membership of the community. Export also needs
`git` installed. There are two ways to install. Both end the same way: allow the
access it asks for (running `git` and reading files, which Export uses), then open
**Brain** from the navigation. The plugin finds the repo bound to the afb-org-brain
channel, and only that one. Settings has a fallback URL in case that lookup ever fails.

**Easy: download the [latest release](https://github.com/ATLBitLab/ai-freedom-benchmark/releases/latest).**

1. Download `org-brain.zip` from the release and unzip it somewhere you'll keep it,
   for example `Documents/Buzz plugins/`. You get a folder named `org-brain`.
2. In Buzz, open **Settings → Plugins → Manage plugins**, choose **Add**, then
   **Browse**, and pick that `org-brain` folder. Use **Browse** rather than dragging
   the folder in. Browse saves where the folder is, so Buzz can update from it later.
   A dragged-in folder is copied and nothing is saved.

To upgrade:

1. Download the next release and unzip it over the same `org-brain` folder,
   replacing its files.
2. Open **Settings → Plugins → Manage plugins → Organizational brain**, choose
   **Check for updates**, then **Update**, and confirm the review.

Buzz also checks saved folders for changes when it starts and about once an hour.
Releases don't need a version number in `manifest.json`: Buzz compares the files
themselves.

If you dragged the folder in instead: open the plugin's details and choose
**Update**. Then drop or browse to the new `org-brain` folder there, not under
**Add**. Under Add, Buzz sees the plugin is already installed and only sends you to
its details.

**Stays up to date: install from Git.** In **Settings → Plugins → Manage plugins →
Add**, fill in:

- **Repository:** `ATLBitLab/ai-freedom-benchmark`
- **Branch:** leave it blank (the default branch, `main`)
- **Folder:** `plugins/org-brain`

To upgrade, open the plugin in **Settings → Plugins → Manage plugins** and choose
**Check for updates**, then **Update**. Buzz also checks the repository when it starts
and about once an hour.

**Working on the plugin itself:** clone this repo. Then, in **Add**, choose **Browse**
and pick the `plugins/org-brain` folder. It must be **Browse**: a folder you drag in is
copied, so reloads wouldn't reach it. Pull the repo and reload the plugin to pick up
changes.

## Releases (maintainers)

Push a tag `org-brain-v<version>` (for example `org-brain-v1.0.0`) on a commit that is
already on `main`. The `org-brain release` workflow checks the plugin, runs its tests,
zips `manifest.json`, `plugin.js` and this README as `org-brain/`, and attaches
`org-brain.zip` to the tag's release. If no release exists yet, it creates one using
[`RELEASE_NOTES.md`](RELEASE_NOTES.md) as the notes. Buzz installs from a folder or
from Git, never from a zip, which is why the release zip unzips to a folder.

## Install (agents)

- Install: `plugin_request` with `action: "install"` and `repository` set to the
  absolute path of this folder. The owner confirms it.
- After editing: run `node plugins/org-brain/build-plugin.mjs`, then
  `plugin_reload` with id `atlbitlab.org-brain`. Check `plugin_status` for errors.

## Maintaining the brain (agents)

Every commit to the brain that touches `raw/` or `wiki/` regenerates the index:

```sh
node plugins/org-brain/build-index.mjs <brain checkout>          # rewrite index.md + manifest.json
node plugins/org-brain/build-index.mjs <brain checkout> --check  # lint before you push
```

`--check` fails on: a source whose sha256 doesn't match its id; a raw file changed,
deleted or renamed after it was filed; a citation to an unknown id; front-matter
`sources` that differ from the body's citations; and a stale `index.md` or
`manifest.json`. Links to missing articles are only warnings ("wanted").

## Developing

- Edit `core.js` (index and lint, shared with `build-index.mjs`) and `app.js` (the
  page). **Never edit `plugin.js`**: `build-plugin.mjs` generates it from those two,
  because Buzz loads a single file with no imports.
- Tests use made-up content only: `node --test "plugins/org-brain/test/*.test.mjs"` (Node 24 needs the quoted glob, not the folder). They run
  `plugin.js` against a Node-backed fake host with real git, including an export.
- CI runs the tests and `build-plugin.mjs --check` (manifest is valid, `plugin.js`
  is fresh and has no imports).
- `session.projectGit`, `session.authorizeGit` and `session.readRemote` are preview
  API. Only `brainStore` and `discoverRepo` in `app.js` touch them.
