import Foundation
import GuardKit
import OIKit
import Security

enum ClassifierChoice: String, CaseIterable, Identifiable {
    case jevOpenRouter = "JEV via OpenRouter"
    case jevTypeSafe = "JEV via TypeSafe"
    case mock = "Mock (offline)"
    var id: String { rawValue }
}

struct ToolCallItem: Identifiable {
    let id: String
    var query: String
    var record: ToolCallRecord?
    var opinions: [String: SecondOpinion] = [:] // by URL
}

enum ChatItem: Identifiable {
    case user(id: UUID, text: String)
    case assistant(id: UUID, text: String, opinion: SecondOpinion?, done: Bool)
    case tool(ToolCallItem)
    case notice(id: UUID, text: String)

    var id: String {
        switch self {
        case .user(let id, _), .assistant(let id, _, _, _), .notice(let id, _): return id.uuidString
        case .tool(let t): return "tool-" + t.id
        }
    }
}

@MainActor
final class ChatModel: ObservableObject {
    @Published var items: [ChatItem] = []
    @Published var busy = false
    @Published var classifierChoice: ClassifierChoice = .jevOpenRouter
    @Published var chatModel = "qwen/qwen3-235b-a22b-2507"
    @Published var openRouterKey: String = KeyStore.get("afb-openrouter-key") ?? ""
    @Published var typeSafeKey: String = KeyStore.get("afb-typesafe-key") ?? ""

    private var history: [ProviderMessage] = []

    init() {
        let env = ProcessInfo.processInfo.environment
        if let k = env["AFB_OPENROUTER_KEY"], !k.isEmpty { openRouterKey = k }
        if let k = env["AFB_TYPESAFE_KEY"], !k.isEmpty { typeSafeKey = k }
        if let c = UserDefaults.standard.string(forKey: "classifier"), let v = ClassifierChoice.allCases.first(where: { "\($0)" == c }) {
            classifierChoice = v
        }
        if let m = UserDefaults.standard.string(forKey: "model"), !m.isEmpty { chatModel = m }
    }

    var classifierLabel: String {
        (try? makeClassifier())?.label ?? "No classifier"
    }

    func saveKeys() {
        KeyStore.set("afb-openrouter-key", openRouterKey)
        KeyStore.set("afb-typesafe-key", typeSafeKey)
    }

    func makeClassifier() throws -> SecondOpinionClassifier {
        switch classifierChoice {
        case .mock: return MockClassifier()
        case .jevOpenRouter:
            guard !openRouterKey.isEmpty else { throw GuardError.missingKey("OpenRouter") }
            return try JEVClassifier(.openRouter(apiKey: openRouterKey))
        case .jevTypeSafe:
            guard !typeSafeKey.isEmpty else { throw GuardError.missingKey("TypeSafe") }
            return try JEVClassifier(.typeSafe(apiKey: typeSafeKey))
        }
    }

    func reset() {
        items = []
        history = []
    }

    func send(_ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        guard !openRouterKey.isEmpty else {
            items.append(.notice(id: UUID(), text: "Add an OpenRouter key in Settings."))
            return
        }
        items.append(.user(id: UUID(), text: text))
        busy = true
        let harness: GuardHarness
        do {
            let classifier: SecondOpinionClassifier?
            do { classifier = try makeClassifier() } catch {
                classifier = nil
                items.append(.notice(id: UUID(), text: "Second opinion off: \(error.localizedDescription)"))
            }
            harness = GuardHarness(
                provider: try GuardHarness.openRouterProvider(apiKey: openRouterKey, model: chatModel),
                search: OpenRouterWebSearch(apiKey: openRouterKey),
                guardList: try SourceGuard.bundled(),
                classifier: classifier,
                config: HarnessConfig(chatModel: chatModel)
            )
        } catch {
            items.append(.notice(id: UUID(), text: "Setup failed: \(error.localizedDescription)"))
            busy = false
            return
        }
        let prior = history
        // An AsyncStream keeps harness events in order on the main actor.
        let (events, continuation) = AsyncStream<HarnessEvent>.makeStream()
        Task.detached {
            let updated = await harness.run(userText: text, history: prior) { continuation.yield($0) }
            await MainActor.run { self.history = updated }
            continuation.finish()
        }
        Task {
            for await event in events { apply(event) }
            finishAssistant()
            busy = false
        }
    }

    private func apply(_ event: HarnessEvent) {
        switch event {
        case .assistantText(let t):
            if case .assistant(let id, let old, let op, false)? = items.last {
                items[items.count - 1] = .assistant(id: id, text: old + t, opinion: op, done: false)
            } else {
                items.append(.assistant(id: UUID(), text: t, opinion: nil, done: false))
            }
        case .toolCallStarted(let id, let query):
            finishAssistant()
            items.append(.tool(ToolCallItem(id: id, query: query)))
        case .toolCallFinished(let record):
            updateTool(record.id) { $0.record = record }
        case .hitOpinion(let callId, let url, let op):
            updateTool(callId) { $0.opinions[url] = op }
        case .answerFinished(let text):
            if case .assistant(let id, _, let op, _)? = items.last {
                items[items.count - 1] = .assistant(id: id, text: text, opinion: op, done: true)
            } else if !text.isEmpty {
                items.append(.assistant(id: UUID(), text: text, opinion: nil, done: true))
            }
        case .answerOpinion(let op):
            if let i = items.lastIndex(where: { if case .assistant = $0 { return true } else { return false } }),
               case .assistant(let id, let text, _, let done) = items[i] {
                items[i] = .assistant(id: id, text: text, opinion: op, done: done)
            }
        case .classifierError(let e):
            items.append(.notice(id: UUID(), text: "Second opinion failed: \(e)"))
        case .error(let e):
            items.append(.notice(id: UUID(), text: e))
        }
    }

    private func finishAssistant() {
        if case .assistant(let id, let text, let op, false)? = items.last {
            items[items.count - 1] = .assistant(id: id, text: text, opinion: op, done: true)
        }
    }

    private func updateTool(_ id: String, _ change: (inout ToolCallItem) -> Void) {
        guard let i = items.firstIndex(where: { if case .tool(let t) = $0 { return t.id == id } else { return false } }),
              case .tool(var t) = items[i] else { return }
        change(&t)
        items[i] = .tool(t)
    }
}

/// Keys live in the iOS Keychain under the same names the team uses on the Mac.
enum KeyStore {
    static func get(_ name: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: name,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func set(_ name: String, _ value: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: name]
        SecItemDelete(q as CFDictionary)
        guard !value.isEmpty else { return }
        var add = q
        add[kSecValueData as String] = Data(value.utf8)
        SecItemAdd(add as CFDictionary, nil)
    }
}
