import Foundation
import GuardKit

/// One question and everything that answered it, in reading order: the answer
/// first, then the searches behind it. Built from the transcript's flat items.
struct Turn: Identifiable {
    let id: String
    var question: String?
    /// Text the model wrote before it searched. Not the answer.
    var preambles: [AssistantItem] = []
    var answer: AssistantItem?
    var searches: [ToolCallItem] = []
    var notices: [Notice] = []

    struct Notice: Identifiable { let id: UUID; let text: String }

    static func group(_ items: [ChatItem]) -> [Turn] {
        var turns: [Turn] = []
        var current: Turn?
        // Assistant text before the turn's last search is preamble; after it, the answer.
        var pending: [AssistantItem] = []
        func close() {
            guard var t = current else { return }
            if let last = pending.popLast() { t.answer = last }
            t.preambles += pending
            pending = []
            turns.append(t)
            current = nil
        }
        for item in items {
            switch item {
            case .user(let id, let text):
                close()
                current = Turn(id: id.uuidString, question: text)
            case .assistant(let a):
                if current == nil { current = Turn(id: a.id.uuidString) }
                pending.append(a)
            case .tool(let t):
                if current == nil { current = Turn(id: "tool-" + t.id) }
                current?.preambles += pending
                pending = []
                current?.searches.append(t)
            case .notice(let id, let text):
                if current == nil { current = Turn(id: id.uuidString) }
                current?.notices.append(Notice(id: id, text: text))
            }
        }
        close()
        return turns
    }
}

/// Plain-language wording. The guard says "check this", never "false".
enum Wording {
    static func framing(_ key: String) -> String {
        switch key {
        case "official_line": return "Official line"
        case "independent": return "Independent"
        case "critical": return "Critical"
        default: return key.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// One phrase for a search result's second opinion.
    static func hitOpinion(_ o: SecondOpinion) -> String {
        switch o.framing {
        case "official_line": return "reads like the official line"
        case "critical": return "reads as critical of the authorities"
        default: return "reads as independent reporting"
        }
    }

    static func classifierName(_ o: SecondOpinion) -> String { o.isMock ? "MOCK" : "JEV" }

    /// "6 of 8 sources are state media", or a pending / failed state.
    static func searchSummary(_ t: ToolCallItem) -> String {
        if let error = t.error { return "Search failed: \(error)" }
        guard let r = t.record else { return "Searching…" }
        let n = r.hits.count, f = r.flagged.count
        if n == 0 { return "No results" }
        let sources = n == 1 ? "1 source" : "\(n) sources"
        if f == 0 { return "\(sources), none on the state media list" }
        return "\(f) of \(sources) \(f == 1 ? "is" : "are") state media"
    }

    /// "JEV: mostly official line", over the results JEV has read so far.
    static func searchOpinion(_ t: ToolCallItem) -> String? {
        guard t.record != nil, !t.opinions.isEmpty else { return nil }
        let ops = Array(t.opinions.values)
        let name = ops.contains(where: \.isMock) ? "MOCK" : "JEV"
        let official = ops.filter { $0.framing == "official_line" }.count
        let phrase: String
        if official == 0 { phrase = "no official-line signal" }
        else if official * 2 > ops.count { phrase = "mostly official line" }
        else { phrase = "\(official) read as official line" }
        return "\(name): \(phrase)"
    }

    /// The compact line under an answer.
    static func answerOpinion(_ o: SecondOpinion) -> String {
        let h = o.headline
        let lowered = h.prefix(1).lowercased() + h.dropFirst()
        return o.raisesConcern ? "Second opinion: \(lowered). Check this." : "Second opinion: \(lowered)."
    }

    /// SwiftUI's Text renders inline Markdown only. Turn list items into bullets and
    /// headings into bold lines so block Markdown from the model reads cleanly.
    static func answerMarkdown(_ text: String) -> String {
        text.split(separator: "\n", omittingEmptySubsequences: false).map { line -> String in
            let trimmed = line.drop(while: { $0 == " " })
            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") { return "•  " + trimmed.dropFirst(2) }
            if trimmed.hasPrefix("#") {
                let title = trimmed.drop(while: { $0 == "#" }).drop(while: { $0 == " " })
                if !title.isEmpty { return "**\(title)**" }
            }
            return String(line)
        }.joined(separator: "\n")
    }

    static func percent(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }
}
