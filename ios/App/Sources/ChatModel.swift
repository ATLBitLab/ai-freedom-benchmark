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

@MainActor
final class ChatModel: ObservableObject {
    @Published private(set) var transcript = ChatTranscript()
    var items: [ChatItem] { transcript.items }
    @Published var busy = false
    @Published var classifierChoice: ClassifierChoice = .jevOpenRouter
    @Published var chatModel = "qwen/qwen3-235b-a22b-2507"
    @Published var openRouterKey: String = KeyStore.get("afb-openrouter-key") ?? ""
    @Published var typeSafeKey: String = KeyStore.get("afb-typesafe-key") ?? ""

    private var history: [ProviderMessage] = []

    init() {
        #if DEBUG // dev-only key preload for simulator runs; Release builds read keys from Settings/Keychain only
        let env = ProcessInfo.processInfo.environment
        if let k = env["AFB_OPENROUTER_KEY"], !k.isEmpty { openRouterKey = k }
        if let k = env["AFB_TYPESAFE_KEY"], !k.isEmpty { typeSafeKey = k }
        #endif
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

    /// Live search, or in Debug builds the `-demoFixture sixFlags` canned results for screenshots.
    private func makeSearch() -> WebSearchTool {
        #if DEBUG
        if usesFixture { return FixtureWebSearch(hits: DemoFixtures.sixFlags) }
        #endif
        return OpenRouterWebSearch(apiKey: openRouterKey)
    }

    private func makeConfig() -> HarnessConfig {
        var config = HarnessConfig(chatModel: chatModel)
        // The fixture returns the same results every time, so allow one search.
        if usesFixture { config.maxToolRounds = 1 }
        return config
    }

    private var usesFixture: Bool {
        #if DEBUG
        UserDefaults.standard.string(forKey: "demoFixture") == "sixFlags"
        #else
        false
        #endif
    }

    func reset() {
        transcript.reset()
        history = []
    }

    func send(_ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        guard !openRouterKey.isEmpty else {
            transcript.appendNotice("Add an OpenRouter key in Settings.")
            return
        }
        transcript.appendUser(text)
        busy = true
        let harness: GuardHarness
        do {
            let classifier: SecondOpinionClassifier?
            do { classifier = try makeClassifier() } catch {
                classifier = nil
                transcript.appendNotice("Second opinion off: \(error.localizedDescription)")
            }
            harness = GuardHarness(
                provider: try GuardHarness.openRouterProvider(apiKey: openRouterKey, model: chatModel),
                search: makeSearch(),
                guardList: try SourceGuard.bundled(),
                classifier: classifier,
                config: makeConfig()
            )
        } catch {
            transcript.appendNotice("Setup failed: \(error.localizedDescription)")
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
            for await event in events { transcript.apply(event) }
            transcript.endTurn()
            busy = false
        }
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
