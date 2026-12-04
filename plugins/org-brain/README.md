# Organizational brain (Buzz plugin)

Read the AI Freedom Benchmark brain inside the Buzz desktop app: wiki articles with
working `[[wiki links]]` and backlinks, the raw sources they cite with an integrity
badge, search, the log, and a verified **Export zip**.

The brain itself isn't in this folder. It lives in the relay Git repo bound to the
`afb-org-brain` channel ([`docs/BRAIN.md`](../../docs/BRAIN.md)). The content
rules are in [`docs/BRAIN_AGENTS.md`](../../docs/BRAIN_AGENTS.md).

## Install (people)

You need the Buzz desktop app, membership of the community, and a checkout of this
repo. Export also needs `git` installed.

1. Clone this repo, or pull it if you already have it.
2. In Buzz, open **Settings → Plugins → Manage plugins**, choose **Add**, then
   **Browse**, and pick the `plugins/org-brain` folder. Choose **Browse**: a folder you
   drag in is copied, and then updates don't reach it.
3. Allow the access it asks for: running `git`, and reading files. Export uses them.
4. Open **Brain** from the navigation. It finds the repo bound to the
   afb-org-brain channel (only that one). Settings has a fallback URL if that lookup ever fails.

**Update:** pull this repo. Buzz picks up the new `plugin.js` when the plugin is
reloaded. If `manifest.json` changed its `host` section, use **Update** on the plugin
in Settings → Plugins.

**Export:** the Export tab clones the brain and checks every file against its id and
the Git history. It then packages exactly those checked bytes into a zip, reads the
zip back to confirm every entry, and downloads it as
`afb-brain-<YYYYMMDD-HHMMSS>-<commit>.zip` (your Downloads folder). If any check
fails, it lists what failed and makes no zip. The zip is plain Markdown and original
files: `wiki/*.md`, `raw/<id>/…`, `index.md`, `manifest.json` and `log.md`.

**Images** can't be read from the relay inside the app, so a source page shows a card
until you've exported. After a successful export, an image shows from that export's
local copy, but only while the brain is still at the exported commit and the file
still matches its sha256. After new commits, export again to see images.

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
