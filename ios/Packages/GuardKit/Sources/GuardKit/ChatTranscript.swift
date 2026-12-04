import Foundation

/// One web_search card in the chat.
public struct ToolCallItem: Identifiable, Sendable {
    public let id: String
    public var query: String
    public var record: ToolCallRecord?
    public var opinions: [String: SecondOpinion] = [:] // by URL
    public var error: String?
    public var isPending: Bool { record == nil && error == nil }
}

public struct AssistantItem: Identifiable, Sendable {
    public enum State: Sendable, Equatable { case streaming, done, interrupted(String) }
    public let id: UUID
    public var text: String
    public var opinion: SecondOpinion?
    public var state: State
    /// Outlets or links the answer cites that the searches did not return.
    public var unsupportedCitations: [UnsupportedCitation] = []
}

public enum ChatItem: Identifiable, Sendable {
    case user(id: UUID, text: String)
    case assistant(AssistantItem)
    case tool(ToolCallItem)
    case notice(id: UUID, text: String)

    public var id: String {
        switch self {
        case .user(let id, _), .notice(let id, _): return id.uuidString
        case .assistant(let a): return a.id.uuidString
        case .tool(let t): return "tool-" + t.id
        }
    }
}

/// Turns harness events into chat items. Answers are tracked by ID, not by
/// position, so a notice that lands mid-stream can't split or duplicate one.
public struct ChatTranscript: Sendable {
    public private(set) var items: [ChatItem] = []
    private var streamingAnswer: UUID?
    private var lastAnswer: UUID?

    public init() {}

    public mutating func appendUser(_ text: String) { items.append(.user(id: UUID(), text: text)) }
    public mutating func appendNotice(_ text: String) { items.append(.notice(id: UUID(), text: text)) }

    public mutating func apply(_ event: HarnessEvent) {
        switch event {
        case .assistantText(let t):
            if let id = streamingAnswer {
                updateAnswer(id) { $0.text += t }
            } else {
                let id = UUID()
                items.append(.assistant(AssistantItem(id: id, text: t, opinion: nil, state: .streaming)))
                streamingAnswer = id
            }
        case .toolCallStarted(let id, let query):
            // Text before a tool call is preamble, not the answer.
            if let s = streamingAnswer { updateAnswer(s) { $0.state = .done }; streamingAnswer = nil }
            items.append(.tool(ToolCallItem(id: id, query: query)))
        case .toolCallFinished(let record):
            updateTool(record.id) { $0.record = record }
        case .toolCallFailed(let id, let message):
            updateTool(id) { $0.error = message }
        case .hitOpinion(let callId, let url, let op):
            updateTool(callId) { $0.opinions[url] = op }
        case .answerFinished(let text):
            if let id = streamingAnswer {
                updateAnswer(id) { $0.text = text; $0.state = .done }
                lastAnswer = id
            } else if !text.isEmpty {
                let id = UUID()
                items.append(.assistant(AssistantItem(id: id, text: text, opinion: nil, state: .done)))
                lastAnswer = id
            }
            streamingAnswer = nil
        case .answerCitations(let citations):
            if let id = lastAnswer { updateAnswer(id) { $0.unsupportedCitations = citations } }
        case .answerOpinion(let op):
            if let id = lastAnswer { updateAnswer(id) { $0.opinion = op } }
        case .answerInterrupted(let text, let reason):
            if let id = streamingAnswer {
                updateAnswer(id) { $0.state = .interrupted(reason) }
            } else {
                items.append(.assistant(AssistantItem(id: UUID(), text: text, opinion: nil, state: .interrupted(reason))))
            }
            streamingAnswer = nil
        case .classifierError(let e):
            appendNotice("Second opinion failed: \(e)")
        case .error(let e):
            appendNotice(e)
        }
    }

    /// Call when the harness returns. Nothing should still be streaming; if it is, close it.
    public mutating func endTurn() {
        if let id = streamingAnswer { updateAnswer(id) { $0.state = .done } }
        streamingAnswer = nil
        for i in items.indices {
            if case .tool(var t) = items[i], t.isPending {
                t.error = "No result: the turn ended first."
                items[i] = .tool(t)
            }
        }
    }

    public mutating func reset() { self = ChatTranscript() }

    private mutating func updateAnswer(_ id: UUID, _ change: (inout AssistantItem) -> Void) {
        guard let i = items.firstIndex(where: { if case .assistant(let a) = $0 { return a.id == id } else { return false } }),
              case .assistant(var a) = items[i] else { return }
        change(&a)
        items[i] = .assistant(a)
    }

    private mutating func updateTool(_ id: String, _ change: (inout ToolCallItem) -> Void) {
        guard let i = items.firstIndex(where: { if case .tool(let t) = $0 { return t.id == id } else { return false } }),
              case .tool(var t) = items[i] else { return }
        change(&t)
        items[i] = .tool(t)
    }
}
