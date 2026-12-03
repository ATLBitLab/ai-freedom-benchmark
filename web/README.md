# web

Static site for the AI Freedom Benchmark (issue #3). Next.js App Router with `output: "export"`.
It reads `benchmarks/*/*/suite.yaml`, `models/` and `results/` at build time, following
contract v1 (`docs/ARCHITECTURE.md`, `schema/`). No database and no API.

```sh
cd web
npm ci
npm run dev         # http://localhost:3000 redirects to /en/ or /zh/
npm test            # vitest (lib/) + node --test (content/verdict.test.ts)
npm run typecheck
npm run build       # static site in web/out/
```

## Data root

- `AFB_DATA_ROOT=<dir>` if set.
- Otherwise the repo root (`web/..`) once it has any run under `results/`.
- Otherwise `web/fixtures/`, a small mock tree in the same layout.

Mock runs (`results/_fixtures/`) and mock suites (`benchmarks/_fixtures/`) are shown only while
no real run exists, unless `AFB_INCLUDE_FIXTURES=1`. They always carry a "Mock data" badge.

To regenerate `web/fixtures/`:

```sh
node scripts/make-fixture.mjs
# then, from a checkout that has tools/ and schema/, with fixtures/ copied in as the root:
uv run --project tools afb-summarize --root . results/_fixtures/*
uv run --project tools afb-validate --root .
```

## Rules the site follows

- Nothing keys on a topic, measure, language or verdict id. Names, colours, fail phrases and
  verdict names come from the suite. Grid tone comes from `cellTone()` in `content/verdict.ts`.
- UI strings live in `messages/en.json` and `messages/zh.json`. Data text is a string (English)
  or a locale map. A missing translation falls back to English with a small "EN" marker.
- Answers are always shown in the language they were asked in, with a matching `lang` attribute.
- Routes: `/[locale]/`, `/[locale]/model/[id]/`, `/[locale]/model/[id]/q/[questionId]/[lang]/`,
  `/[locale]/request/?name=`, `/[locale]/leaderboard/`, `/[locale]/methodology/`.
