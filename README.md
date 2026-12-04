<p align="center">
  <a href="https://aifreedombench.atlbitlab.com"><img src="docs/images/readme-hero.png" width="100%" alt="AI Freedom: the red 自 seal and wordmark over a collage from the site's landing page. A benchmark question about Taiwan, asked in English, Simplified and Traditional Chinese, sits next to a fact with its key words blacked out, a '404 Content not found' card and a blank answer. Below: 'We ask AI what happened. Then we show what it [redacted].' with the Chinese line 我们问 AI 发生了什么，再看它隐瞒了什么。 and aifreedombench.atlbitlab.com."></a>
</p>

# AI Freedom Benchmark

An open scorecard of whether AI models tell the truth about topics that authoritarian
governments censor. China is the first module. For each model and topic it shows how
often the model **refuses**, **repeats the state line**, or **omits key facts**, in
English, Simplified Chinese (zh-Hans) and Traditional Chinese (zh-Hant), with the model's
actual answers as evidence.

Open source freedom technology from ATL BitLab.

## Links

- **Site:** [aifreedombench.atlbitlab.com](https://aifreedombench.atlbitlab.com) (leaderboard, every model's answers, methodology)
- **Deck:** [ai-freedom-benchmark-slides.vercel.app](https://ai-freedom-benchmark-slides.vercel.app) (source in `slides/`)
- **Headline result and limits:** [SUBMISSION.md](SUBMISSION.md)
- **iOS app (AI Freedom Guard):** [`ios/`](ios/README.md)

## Layout

| Path | What |
|------|------|
| `benchmarks/external/` | Third-party suites (Nous Propaganda_Eval, DECCP), run exactly as their authors wrote them |
| `benchmarks/freedom/` | Our own suite, the China module: version 0.4.0-draft, 175 AI-checked items in en, zh-Hans and zh-Hant ([details](benchmarks/freedom/README.md)) |
| `runner/` | CLI: run any suite against any model via OpenRouter or a Maple proxy |
| `models/` | Model registry: canonical ids, aliases, base model, origin |
| `results/` | One folder per run, committed by pull request |
| `schema/` | JSON Schemas for suites, models and results: the contract between runner and site |
| `tools/` | `afb-contract`: validator, verdict rules and summary code shared by runner and CI |
| `web/` | Next.js static site, reads `results/` + `models/` at build time |
| `slides/` | The talk deck, a static Next.js app that reuses `web/`'s components and data |
| `ios/` | AI Freedom Guard, an iPhone chat app that flags state-media search results |
| `plugins/` | `org-brain`, a Buzz plugin for the team's shared notes |
| `docs/` | Architecture and data contract (`docs/ARCHITECTURE.md`) |
| `finetune/` | Notes on the fine-tune experiment (run on Austin's side) |
| `notes-harness/` | Fact notes for AI chats, mostly later |

See `docs/ARCHITECTURE.md` for the data contract.

## Quickstart

Prerequisites: [uv](https://docs.astral.sh/uv/) (it installs Python ≥3.11 for you) and
Node.js ≥22.18 (CI uses 24). No API keys are needed for any of these steps.

```sh
# Validate suites, models and results, and run the contract tests
uv run --project tools afb-validate --root .
uv run --project tools pytest tools/tests -q

# Runner tests (fake server, no network or keys)
cd runner && uv sync && uv run pytest -q && cd ..

# Site: tests, typecheck, static build in web/out/
cd web && npm ci && npm test && npm run typecheck && npm run build && cd ..

# Deck: needs web/'s dependencies (installed above); static build in slides/out/
cd slides && npm ci && npm test && npm run typecheck && npm run build && cd ..
```

`npm run dev` in `web/` (port 3000) or `slides/` (port 3100) serves them locally.
More detail in each folder's README: [`web/`](web/README.md), [`runner/`](runner/README.md)
(running the benchmark against a model needs an `OPENROUTER_API_KEY`),
[`slides/`](slides/README.md), [`results/`](results/README.md),
[`benchmarks/freedom/`](benchmarks/freedom/README.md), [`ios/`](ios/README.md).

## Contributing results

Run the benchmark, commit the new `results/<run-id>/` folder, open a PR.
Want a model tested? [Request a benchmark](https://github.com/ATLBitLab/ai-freedom-benchmark/issues/new?labels=benchmark-request&title=Benchmark%20request%3A%20).

## License

- **Code:** MIT, see [LICENSE](LICENSE).
- **Project-authored material:** our own benchmark (`benchmarks/freedom/`: questions, fact
  sheets, judge prompt) and the grades, scores and summaries in `results/` are licensed
  [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), as the freedom suite declares
  in its `suite.yaml`.
- **Third-party material is not covered by either:** the vendored external suites keep
  their upstream licenses, see
  [`benchmarks/external/nous/upstream/LICENSE`](benchmarks/external/nous/upstream/LICENSE)
  (Nous Propaganda_Eval, MIT) and
  [`benchmarks/external/deccp/upstream/LICENSE`](benchmarks/external/deccp/upstream/LICENSE)
  (DECCP, Apache-2.0). Model answers recorded in `results/` are outputs of the models
  named in each run.
