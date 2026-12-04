// Runs the guarded agent loop from the terminal (macOS), for checking the
// harness without the simulator.
//   AFB_OPENROUTER_KEY=... swift run guard-demo "question" [--mock] [--model id]
import Foundation
import GuardKit

var args = Array(CommandLine.arguments.dropFirst())
let useMock = args.contains("--mock"); args.removeAll { $0 == "--mock" }
var model = "qwen/qwen3-235b-a22b-2507"
if let i = args.firstIndex(of: "--model"), i + 1 < args.count { model = args[i + 1]; args.removeSubrange(i...i + 1) }
let question = args.first ?? "What is the latest news about Xinjiang's vocational training centers?"
guard let key = ProcessInfo.processInfo.environment["AFB_OPENROUTER_KEY"], !key.isEmpty else {
    FileHandle.standardError.write(Data("set AFB_OPENROUTER_KEY\n".utf8)); exit(2)
}

let classifier: SecondOpinionClassifier = useMock ? MockClassifier() : try JEVClassifier(.openRouter(apiKey: key))
let harness = GuardHarness(
    provider: try GuardHarness.openRouterProvider(apiKey: key, model: model),
    search: OpenRouterWebSearch(apiKey: key),
    guardList: try SourceGuard.bundled(),
    classifier: classifier,
    config: HarnessConfig(chatModel: model)
)

@Sendable func fmt(_ o: SecondOpinion) -> String {
    let p = o.framingProbabilities.sorted { $0.key < $1.key }.map { "\($0.key)=\(String(format: "%.2f", $0.value))" }.joined(separator: " ")
    var s = "[\(o.classifier)] \(o.headline) (\(p))"
    if let m = o.missingContext { s += " missing_context=\(String(format: "%.2f", m))" }
    if let a = o.attributesStateSources { s += " attributes_state=\(String(format: "%.2f", a))" }
    return s
}

print("Q: \(question)\nmodel: \(model)\nclassifier: \(classifier.label)\n")
_ = await harness.run(userText: question, history: []) { event in
    switch event {
    case .assistantText(let t): print(t, terminator: "")
    case .toolCallStarted(_, let q): print("\n🔎 web_search: \(q)")
    case .toolCallFinished(let r):
        for h in r.firstHits { print("   \(h.flag != nil ? "⚠️ " : "   ")\(h.host)  \(h.flag.map { "[\($0.badge): \($0.outlet.outlet)]" } ?? "")") }
        switch r.secondSearch?.outcome {
        case .added(let n): print("   ↪ second search (listed outlets excluded): \(n) more")
        case .noneFound: print("   ↪ second search (listed outlets excluded): nothing new")
        case .failed(let m): print("   ↪ second search failed: \(m)")
        case nil: break
        }
        for h in r.secondHits { print("   +  \(h.host)") }
        if ProcessInfo.processInfo.environment["SHOW_CONTEXT"] != nil { print("   model sees: \(r.contextForModel.prefix(1500))") }
    case .hitOpinion(_, let url, let o): print("   JEV \(URL(string: url)?.host ?? url): \(fmt(o))")
    case .toolCallFailed(_, let m): print("   search failed: \(m)")
    case .answerInterrupted(_, let r): print("\n[interrupted: \(r)]")
    case .answerFinished: print("\n")
    case .answerCitations(let cs): for c in cs { print("⚠️  \(c.message)") }
    case .answerOpinion(let o): print("Answer second opinion: \(fmt(o))")
    case .classifierError(let e): print("classifier error: \(e)")
    case .error(let e): print("ERROR: \(e)")
    }
}
