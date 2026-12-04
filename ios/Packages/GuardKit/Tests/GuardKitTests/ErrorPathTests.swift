import Foundation
import OIKit
import Testing
@testable import GuardKit

/// Scripted oi-kit stream: one chunk list per round.
final class FakeStream: ProviderStream, @unchecked Sendable {
    var chunks: [StreamChunk]
    let throwAtEnd: Bool
    init(_ chunks: [StreamChunk], throwAtEnd: Bool = false) {
        self.chunks = chunks; self.throwAtEnd = throwAtEnd
        super.init(noHandle: ProviderStream.NoHandle())
    }
    required init(unsafeFromHandle handle: UInt64) { fatalError("not used") }
    override func nextChunk() async throws -> StreamChunk? {
        if chunks.isEmpty {
            if throwAtEnd { throw GuardError.badResponse("connection reset") }
            return nil
        }
        return chunks.removeFirst()
    }
}

final class FakeProvider: Provider, @unchecked Sendable {
    var rounds: [FakeStream]
    init(_ rounds: [FakeStream]) { self.rounds = rounds; super.init(noHandle: Provider.NoHandle()) }
    required init(unsafeFromHandle handle: UInt64) { fatalError("not used") }
    override func stream(model: ProviderModelConfig, system: String, messages: [ProviderMessage], tools: [ProviderTool]) async throws -> ProviderStream {
        rounds.removeFirst()
    }
}

struct FailingSearch: WebSearchTool {
    func search(_ query: String, excludingDomains: [String]) async throws -> [SearchHit] { throw GuardError.http(502, "bad gateway") }
}

/// Records whether it was asked anything.
final class SpyClassifier: SecondOpinionClassifier, @unchecked Sendable {
    let label = "spy"; let isMock = true
    var finalAnswers: [String] = []
    func assess(_ input: SecondOpinionInput) async throws -> SecondOpinion {
        if input.kind == .finalAnswer { finalAnswers.append(input.text) }
        return try await MockClassifier().assess(input)
    }
}

final class EventLog: @unchecked Sendable {
    private let lock = NSLock()
    private(set) var events: [HarnessEvent] = []
    func add(_ e: HarnessEvent) { lock.lock(); events.append(e); lock.unlock() }
}

let errChunk = StreamChunk.errorChunk(error: OiKitStreamError(kind: .timeout, message: "stream dropped", retryAfterMs: nil, requestId: nil))

func harness(_ provider: Provider, search: WebSearchTool = FixtureWebSearch(hits: []), classifier: SecondOpinionClassifier?) throws -> GuardHarness {
    GuardHarness(provider: provider, search: search, guardList: try SourceGuard.bundled(), classifier: classifier)
}

@Suite struct HarnessErrorPathTests {
    @Test func errorChunkEndsTurnWithoutFinalOpinionOrHistory() async throws {
        let spy = SpyClassifier()
        let h = try harness(FakeProvider([FakeStream([.textChunk(text: "Partial ans"), errChunk, .textChunk(text: "wer")])]), classifier: spy)
        let log = EventLog()
        let prior = [ProviderMessage(role: .user, content: [.text(text: "earlier")])]
        let out = await h.run(userText: "q", history: prior) { log.add($0) }
        #expect(out.count == prior.count, "failed turn must not be saved in history")
        #expect(spy.finalAnswers.isEmpty, "partial text must not be classified as an answer")
        #expect(!log.events.contains { if case .answerFinished = $0 { true } else { false } })
        let interrupted = log.events.compactMap { if case .answerInterrupted(let t, let r) = $0 { (t, r) } else { nil } }
        #expect(interrupted.count == 1)
        #expect(interrupted.first?.0 == "Partial ans")           // stops reading at the error
        #expect(interrupted.first?.1.contains("stream dropped") == true)
    }

    @Test func thrownStreamErrorAlsoInterrupts() async throws {
        let spy = SpyClassifier()
        let h = try harness(FakeProvider([FakeStream([.textChunk(text: "half")], throwAtEnd: true)]), classifier: spy)
        let log = EventLog()
        _ = await h.run(userText: "q", history: []) { log.add($0) }
        #expect(spy.finalAnswers.isEmpty)
        #expect(log.events.contains { if case .answerInterrupted("half", _) = $0 { true } else { false } })
    }

    @Test func failedSearchEmitsToolCallFailedForThatCall() async throws {
        let call = StreamChunk.toolChunk(id: "call-1", name: "web_search", argumentsJson: #"{"query":"x"}"#, index: 0, providerMetadataJson: nil)
        let h = try harness(FakeProvider([FakeStream([call]), FakeStream([.textChunk(text: "Could not search.")])]),
                            search: FailingSearch(), classifier: nil)
        let log = EventLog()
        _ = await h.run(userText: "q", history: []) { log.add($0) }
        #expect(log.events.contains { if case .toolCallFailed("call-1", let m) = $0 { m.contains("502") } else { false } })
        var t = ChatTranscript()
        for e in log.events { t.apply(e) }
        t.endTurn()
        guard case .tool(let card)? = t.items.first else { Issue.record("no card"); return }
        #expect(!card.isPending && card.error?.contains("502") == true)
    }
}

@Suite struct TranscriptTests {
    func answers(_ t: ChatTranscript) -> [AssistantItem] { t.items.compactMap { if case .assistant(let a) = $0 { a } else { nil } } }

    @Test func noticeMidStreamDoesNotSplitTheAnswer() throws {
        var t = ChatTranscript()
        t.apply(.assistantText("Hello "))
        t.apply(.classifierError("timeout"))
        t.apply(.assistantText("world"))
        t.apply(.answerFinished(text: "Hello world"))
        t.endTurn()
        let a = answers(t)
        #expect(a.count == 1)
        #expect(a.first?.text == "Hello world" && a.first?.state == .done)
        #expect(t.items.filter { if case .notice = $0 { true } else { false } }.count == 1)
    }

    @Test func answerOpinionLandsOnTheAnswerAfterLaterNotices() throws {
        var t = ChatTranscript()
        t.apply(.assistantText("A"))
        t.apply(.answerFinished(text: "A"))
        t.apply(.classifierError("hit failed"))
        let op = SecondOpinion(framing: "independent", framingConfidence: 1, framingProbabilities: [:], missingContext: nil,
                               attributesStateSources: nil, classifier: "x", isMock: true, model: nil)
        t.apply(.answerOpinion(op))
        #expect(answers(t).first?.opinion == op)
    }

    @Test func interruptedAnswerIsMarked() {
        var t = ChatTranscript()
        t.apply(.assistantText("Part"))
        t.apply(.answerInterrupted(text: "Part", reason: "network"))
        t.endTurn()
        #expect(answers(t).map(\.state) == [.interrupted("network")])
    }

    @Test func pendingCardIsClosedWhenTurnEnds() {
        var t = ChatTranscript()
        t.apply(.toolCallStarted(id: "c", query: "q"))
        t.endTurn()
        guard case .tool(let card)? = t.items.first else { Issue.record("no card"); return }
        #expect(!card.isPending)
    }
}
