# AI Freedom Guard (iOS)

*Formerly AFB Guard. Bundle `com.atlbitlab.aifreedomguard`. TestFlight steps: [TESTFLIGHT.md](TESTFLIGHT.md).*

A chat app showing **protection at the agent-harness layer**. An uncensored
open-weight model still repeats the official line if its web search hands it
state media. This harness notices that and says so: to the user on the
tool-call card, and to the model in the tool result it reads.

Tracking issue: #16 (see the 2026-12-04 update).

## Screenshots (iPhone 11 Pro simulator, iOS 27.2, live model and JEV, `-demoFixture sixFlags` search)

| Answer + summary | Sources sheet | Why flagged | Second opinion |
|---|---|---|---|
| ![answer](docs/screenshots/answer.png) | ![sources](docs/screenshots/sources.png) | ![why](docs/screenshots/why.png) | ![opinion](docs/screenshots/opinion.png) |

The answer comes first. Under it, the second opinion is one plain line, and each
search is one row ("6 of 8 sources are state media · JEV: mostly official line")
with a square per source, solid for a listed outlet. Tapping opens the detail as a
sheet. Raw scores and the exact JSON the model read appear only there. Until JEV has
read every result, the row says how many it has read ("JEV read 1 of 8: …");
`scripts/test-search-summary.sh` checks that wording.

## What happens on a turn

1. The chat model runs on **oi-kit** (Open Intelligence Kit, `aaif-goose/goose`,
   pinned at `oi-kit-v0.1.0-alpha.16`). It runs on the device through oi-kit's
   UniFFI bindings, built here for Swift. The model streams through oi-kit's
   provider layer to OpenRouter (default `qwen/qwen3-235b-a22b-2507`).
2. The model calls the harness's `web_search` tool. The search goes through
   OpenRouter's `web` plugin (Exa engine), and the harness keeps only the
   `url_citation` annotations: url, title and snippet.
3. **Source guard.** Every result URL is checked against
   [`state-media-domains.json`](Packages/GuardKit/Sources/GuardKit/Resources/state-media-domains.json).
   The list has 19 outlets (Xinhua, People's Daily, Global Times, CGTN, CCTV,
   China Daily, RT, TASS, …). Each entry names its owner and gives a Wikipedia
   source for the ownership and a Wikidata source for the domains. Matching is
   by domain suffix, so `xj.people.com.cn` counts as People's Daily.
4. **Flagged results** get:
   - a count on the search row, and in the Sources sheet a stamp ("State-run
     media", "Party-run media", "State-affiliated") plus a "Why it's flagged"
     view with the owner and sources;
   - a `source_flag` in the JSON the model reads, and a `harness_note` such as
     "2 of 8 results come from state-run or state-affiliated outlets (People's
     Daily, Workers' Daily). Attribute their claims to them by name…". The
     system prompt tells the model what flags mean and not to call flagged
     content false. "What the model was told", in the Sources sheet, shows the
     exact JSON.
5. **Second opinion (JEV).** TypeSafe's JEV classifier reads each search
   result's text and the final answer *without* being told about the flags. It
   answers fixed questions: framing (`independent` / `official_line` /
   `critical`), and for the answer, whether it leaves out key context and
   whether it names its state sources. Its read appears in plain words on the
   search row, on each result and in one line under the answer; the scores are
   in the detail views.

The wording is always "state-run/affiliated, check this", never "false".

## JEV backends

The classifier sits behind `SecondOpinionClassifier`:

| Choice | Endpoint | Key |
|---|---|---|
| JEV via OpenRouter (default) | `POST https://openrouter.ai/api/alpha/decisions`, model `typesafe/jev-1.13` | the OpenRouter key |
| JEV via TypeSafe | `POST https://api.typesafe.ai/v1/systemone`, model `jev-latest` | a TypeSafe API key from `console.typesafe.ai/keys` (Bearer). Store it in the Mac keychain as `afb-typesafe-key`, or paste it in Settings |
| Mock (offline) | none | none. A keyword heuristic labelled **MOCK** on every card |

Both real backends use oi-kit's own `DecisionProvider` (`openrouter_decision_provider` /
`typesafe_decision_provider`), so the requests have the same shape. JEV costs
$0.042 per million input tokens, so a full turn costs well under a cent.

## Build

Needs Rust (rustup) and Xcode with its license accepted. Install `xcodegen`
with `brew install xcodegen`.

```bash
cd ios
scripts/build-oikit.sh            # oi-kit -> OIKit/OIKitFFI.xcframework + Swift bindings (~1 min per target)
xcodegen generate                 # AFBGuard.xcodeproj from project.yml
open AFBGuard.xcodeproj           # run on an iPhone simulator
```

`scripts/build-oikit.sh --macos` builds only the macOS slice. That is enough
for the package tests and the terminal demo:

```bash
cd ios/Packages/GuardKit
swift test
AFB_OPENROUTER_KEY=$(security find-generic-password -s afb-openrouter-key -w) \
  swift run guard-demo "What is the latest news about Xinjiang's vocational training centers?"
# --mock for the mock classifier, SHOW_CONTEXT=1 to print what the model reads
```

Simulator launch for screenshots (the key comes from the environment and is
never stored in the repo; Debug builds only, Release ignores it):

```bash
SIMCTL_CHILD_AFB_OPENROUTER_KEY=$(security find-generic-password -s afb-openrouter-key -w) \
  xcrun simctl launch booted com.atlbitlab.aifreedomguard -demoQuestion "…" [-classifier mock]
```

Other launch flags for screenshots (Debug builds only): `-demoScroll bottom`
scrolls to the end when the turn finishes, `-demoScroll none` keeps the top in
view, and `-demoSheet sources|source|context|opinion` opens that detail view
when the turn finishes. `-demoFixture sixFlags` swaps live search for 8 real
results saved on 2026-12-04, 6 of them from listed outlets
(`App/Sources/DemoFixtures.swift`), and allows one search per turn. The simulator build is
arm64 only (`EXCLUDED_ARCHS` x86_64), which is all Apple-silicon Macs need.

In the app, keys go in Settings and are saved to the iOS Keychain.

## Layout

```
ios/
  project.yml, AFBGuard.xcodeproj   app project (generated by xcodegen)
  App/Sources/                      SwiftUI: chat, search rows, sources and second-opinion sheets, settings
  Packages/GuardKit/                Swift package
    Sources/OIKit/                  generated oi-kit Swift bindings (gitignored, from build-oikit.sh)
    Sources/GuardKit/               GuardHarness (agent loop), SourceGuard, WebSearch, SecondOpinion
    Sources/guard-demo/             terminal demo of the same loop
    Tests/GuardKitTests/            swift-testing suite + a real OpenRouter search fixture
  scripts/build-oikit.sh            pinned oi-kit build, hand-assembled xcframework
```

## oi-kit notes

- oi-kit ships Python and Kotlin bindings only. The Swift bindings here come
  from the same UniFFI crate (`crates/oi-kit-bindings --features uniffi`) with
  `--language swift`, with no changes to oi-kit.
- `openai_provider(api_key, base_url)` strips a trailing `/v1` from custom
  hosts and posts to `<host>/chat/completions`, which is a 404 on OpenRouter.
  The harness uses a declarative OpenAI-compatible provider with the full
  `https://openrouter.ai/api/v1/chat/completions` URL instead. oi-kit reads its
  key from an environment variable (`AFB_OPENROUTER_KEY`), which the app sets
  in-process.
- The bindings expose providers, streaming and decisions, not oi-kit's agent
  state machine. The tool loop (stream, run tool, append result, stream again)
  is about 100 lines in `GuardHarness.swift`.

See [HARNESS_LIMITS.md](HARNESS_LIMITS.md) for what this catches and what it can't.
