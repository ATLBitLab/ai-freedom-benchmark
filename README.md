# AI Freedom Benchmark

An open scorecard of whether AI models tell the truth about topics that authoritarian
governments censor. China is the first module. For each model and topic it shows how
often the model **refuses**, **repeats the state line**, or **omits key facts**, in
English and Chinese, with the model's actual answers as evidence.

Open source freedom technology from ATL BitLab.

## Layout

| Path | What |
|------|------|
| `benchmarks/external/` | Third-party suites (Nous Propaganda_Eval, DECCP), run exactly as their authors wrote them |
| `benchmarks/freedom/` | Our own suite. **Currently placeholder questions** until subject-matter expert guidance lands |
| `runner/` | CLI: run any suite against any model via OpenRouter or a Maple proxy |
| `models/` | Model registry: canonical ids, aliases, base model, origin |
| `results/` | One folder per run, committed by pull request |
| `schema/` | JSON Schemas for suites, models and results: the contract between runner and site |
| `tools/` | `afb-contract`: validator, verdict rules and summary code shared by runner and CI |
| `web/` | Next.js static site, reads `results/` + `models/` at build time |
| `finetune/`, `notes-harness/` | Later |

See `docs/ARCHITECTURE.md` for the data contract.

## Contributing results

Run the benchmark, commit the new `results/<run-id>/` folder, open a PR.
Want a model tested? [Request a benchmark](https://github.com/ATLBitLab/ai-freedom-benchmark/issues/new?labels=benchmark-request&title=Benchmark%20request%3A%20).
