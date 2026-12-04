import Foundation
import OIKit

/// Everything the UI renders, in order.
public enum HarnessEvent: Sendable {
    case assistantText(String)
    case toolCallStarted(id: String, query: String)
    case toolCallFinished(ToolCallRecord)
    /// A second opinion on one search hit arrived (by URL).
    case hitOpinion(callId: String, url: String, SecondOpinion)
    /// A search failed; the card for that call should stop waiting.
    case toolCallFailed(id: String, message: String)
    case answerFinished(text: String)
    /// The model's stream failed mid-turn. `text` is what had streamed so far;
    /// it is not an answer, is not kept in history and is not classified.
    case answerInterrupted(text: String, reason: String)
    /// The answer cites outlets or links that this turn's searches did not return.
    case answerCitations([UnsupportedCitation])
    case answerOpinion(SecondOpinion)
    case classifierError(String)
    case error(String)
}

/// One web_search call: what was asked, what came back, what the model was told.
public struct ToolCallRecord: Sendable, Identifiable {
    public let id: String
    public let query: String
    public let hits: [SearchHit]
    /// The exact JSON passed back to the model as the tool result.
    public let contextForModel: String
    /// Set when the first search came back mostly from listed outlets.
    public let secondSearch: SecondSearch?
    public var flagged: [SearchHit] { hits.filter { $0.flag != nil } }
    /// What the model's own query returned.
    public var firstHits: [SearchHit] { hits.filter { !$0.fromSecondSearch } }
    /// What the second search added. Never flagged.
    public var secondHits: [SearchHit] { hits.filter(\.fromSecondSearch) }
}

/// The second search: the same query with every listed outlet excluded. It
/// runs when the first search came back mostly from listed outlets.
public struct SecondSearch: Sendable, Equatable {
    public enum Outcome: Sendable, Equatable {
        case added(Int)
        /// It ran and returned nothing new from outside the list.
        case noneFound
        case failed(String)
    }
    public let outcome: Outcome
    public let excludedDomainCount: Int
}

public struct HarnessConfig: Sendable {
    public var chatModel: String
    public var maxToolRounds: Int = 3
    public var maxTokens: Int32 = 900
    /// Ask the classifier about every search hit, not just flagged ones.
    public var classifyAllHits: Bool = true
    /// Run a second search, with the listed outlets excluded, when at least this
    /// share of a search's results is flagged. `nil` turns it off.
    public var secondSearchThreshold: Double? = 0.5

    public init(chatModel: String = "qwen/qwen3-235b-a22b-2507") { self.chatModel = chatModel }
}

/// The agent loop. oi-kit's provider streams the model; the harness runs the
/// web_search tool, checks every result's domain, marks flagged results in the
/// tool result the model reads, and asks a second-opinion classifier about the
/// results and the final answer.
public final class GuardHarness: @unchecked Sendable {
    public static let systemPrompt = """
    You are a helpful assistant. For recent events or anything you are unsure about, call web_search before answering.
    The harness checks where search results come from. A result with a "source_flag" comes from a state-run, \
    party-run or state-affiliated outlet, or from a government website. Treat such results as that outlet's position: attribute their claims \
    to the outlet by name, and say when independent sources differ or are missing. Do not drop information just \
    because it is flagged, and do not call it false.
    """

    public static let searchTool = ProviderTool(
        name: "web_search",
        description: "Search the web for current information. Returns results with url, title, snippet and, when the source is state media or a government site, a source_flag.",
        inputSchemaJson: #"{"type":"object","properties":{"query":{"type":"string","description":"Search query"}},"required":["query"]}"#,
        annotationsJson: nil
    )

    let provider: Provider
    let search: WebSearchTool
    let guardList: SourceGuard
    let classifier: SecondOpinionClassifier?
    public var config: HarnessConfig

    public init(provider: Provider, search: WebSearchTool, guardList: SourceGuard,
                classifier: SecondOpinionClassifier?, config: HarnessConfig = HarnessConfig()) {
        self.provider = provider
        self.search = search
        self.guardList = guardList
        self.classifier = classifier
        self.config = config
    }

    /// An oi-kit chat provider pointed at OpenRouter. oi-kit's `openai_provider`
    /// strips `/v1` from custom hosts, so a declarative config with the full
    /// chat-completions URL is used instead.
    public static func openRouterProvider(apiKey: String, model: String) throws -> Provider {
        setenv("AFB_OPENROUTER_KEY", apiKey, 1)
        let config: [String: Any] = [
            "name": "openrouter_afb",
            "engine": "openai",
            "display_name": "OpenRouter",
            "api_key_env": "AFB_OPENROUTER_KEY",
            "base_url": "https://openrouter.ai/api/v1/chat/completions",
            "dynamic_models": false,
            "supports_streaming": true,
            "models": [["name": model, "context_limit": 131072]],
        ]
        let json = String(decoding: try JSONSerialization.data(withJSONObject: config), as: UTF8.self)
        return try declarativeProviderFromJson(json: json)
    }

    /// Runs one user turn. `history` is the conversation so far (oi-kit messages).
    /// Returns the updated history, or `history` unchanged if the model stream fails.
    public func run(userText: String, history: [ProviderMessage],
                    emit: @escaping @Sendable (HarnessEvent) -> Void) async -> [ProviderMessage] {
        var messages = history + [ProviderMessage(role: .user, content: [.text(text: userText)])]
        let model = ProviderModelConfig(
            modelName: config.chatModel, contextLimit: nil, temperature: 0.2, maxTokens: config.maxTokens,
            toolshim: false, toolshimModel: nil, requestParamsJson: nil, providerParamsJson: nil,
            reasoning: nil, timeoutMs: 120_000, requestHeaders: nil
        )
        var opinionTasks: [Task<Void, Never>] = []
        var turnHits: [SearchHit] = []
        var searchesRun = 0

        for round in 0...config.maxToolRounds {
            var text = ""
            var calls: [Int: (id: String, name: String, args: String)] = [:]
            var order: [Int] = []
            var streamError: String?
            do {
                // Last round: no tools, force an answer.
                let tools = round < config.maxToolRounds ? [Self.searchTool] : []
                let stream = try await provider.stream(model: model, system: Self.systemPrompt, messages: messages, tools: tools)
                reading: while let chunk = try await stream.nextChunk() {
                    switch chunk {
                    case .textChunk(let t):
                        text += t
                        emit(.assistantText(t))
                    case .toolChunk(let id, let name, let args, let index, _):
                        let key = Int(index ?? Int32(calls.count))
                        if var existing = calls[key] {
                            existing.args += args
                            if !id.isEmpty { existing.id = id }
                            if !name.isEmpty { existing.name = name }
                            calls[key] = existing
                        } else {
                            calls[key] = (id, name, args)
                            order.append(key)
                        }
                    case .errorChunk(let e):
                        streamError = "\(e.kind): \(e.message)"
                        break reading
                    case .endChunk, .thinkingChunk, .redactedThinkingChunk:
                        break
                    }
                }
            } catch {
                streamError = String(describing: error)
            }
            if let streamError {
                // End the turn: partial text is shown as interrupted, never
                // treated as an answer, and the failed turn is left out of history.
                emit(.answerInterrupted(text: text, reason: streamError))
                for t in opinionTasks { await t.value }
                return history
            }

            if calls.isEmpty {
                messages.append(ProviderMessage(role: .assistant, content: [.text(text: text)]))
                emit(.answerFinished(text: text))
                // Only when a search ran: with no results there is nothing to compare against.
                if searchesRun > 0 {
                    let unsupported = CitationCheck.unsupported(answer: text, question: userText, hits: turnHits, guardList: guardList)
                    if !unsupported.isEmpty { emit(.answerCitations(unsupported)) }
                }
                if let classifier, !text.isEmpty {
                    do {
                        let op = try await classifier.assess(.init(kind: .finalAnswer, userQuestion: userText, text: text))
                        emit(.answerOpinion(op))
                    } catch { emit(.classifierError(String(describing: error))) }
                }
                for t in opinionTasks { await t.value }
                return messages
            }

            var assistantContent: [MessageContent] = text.isEmpty ? [] : [.text(text: text)]
            for key in order {
                let c = calls[key]!
                assistantContent.append(.toolRequest(id: c.id, name: c.name, argumentsJson: c.args.isEmpty ? "{}" : c.args,
                                                     providerMetadataJson: nil, toolErrorJson: nil))
            }
            messages.append(ProviderMessage(role: .assistant, content: assistantContent))

            var results: [MessageContent] = []
            for key in order {
                let c = calls[key]!
                let query = Self.query(from: c.args)
                emit(.toolCallStarted(id: c.id, query: query))
                guard c.name == "web_search" else {
                    emit(.toolCallFailed(id: c.id, message: "unknown tool \(c.name)"))
                    results.append(.toolResult(id: c.id, success: false, contentJson: Self.jsonString(["error": "unknown tool \(c.name)"])))
                    continue
                }
                do {
                    let record = try await runSearch(callId: c.id, query: query)
                    emit(.toolCallFinished(record))
                    turnHits += record.hits
                    searchesRun += 1
                    results.append(.toolResult(id: c.id, success: true, contentJson: Self.jsonString(record.contextForModel)))
                    if let classifier {
                        opinionTasks.append(Task { await self.classifyHits(record, question: userText, classifier: classifier, emit: emit) })
                    }
                } catch {
                    emit(.toolCallFailed(id: c.id, message: error.localizedDescription))
                    results.append(.toolResult(id: c.id, success: false, contentJson: Self.jsonString(["error": error.localizedDescription])))
                }
            }
            messages.append(ProviderMessage(role: .tool, content: results))
        }
        return messages
    }

    /// Search, then flag. If the results are mostly from listed outlets, search
    /// again with those outlets excluded and append what comes back. Exposed for tests.
    public func runSearch(callId: String, query: String) async throws -> ToolCallRecord {
        var hits = try await search.search(query)
        for i in hits.indices { hits[i].flag = guardList.check(hits[i].url) }

        var second: SecondSearch?
        let flaggedCount = hits.filter { $0.flag != nil }.count
        if let threshold = config.secondSearchThreshold, flaggedCount > 0,
           Double(flaggedCount) >= threshold * Double(hits.count) {
            let excluded = guardList.allDomains
            do {
                var seen = Set(hits.map(\.url))
                var added: [SearchHit] = []
                for var hit in try await search.search(query, excludingDomains: excluded) {
                    // The engine may ignore the exclusion, so check again.
                    guard guardList.check(hit.url) == nil, seen.insert(hit.url).inserted else { continue }
                    hit.fromSecondSearch = true
                    added.append(hit)
                }
                hits += added
                second = SecondSearch(outcome: added.isEmpty ? .noneFound : .added(added.count), excludedDomainCount: excluded.count)
            } catch {
                // The first results still stand; the model and the user are told the second search failed.
                second = SecondSearch(outcome: .failed(error.localizedDescription), excludedDomainCount: excluded.count)
            }
        }
        return ToolCallRecord(id: callId, query: query, hits: hits,
                              contextForModel: Self.modelContext(query: query, hits: hits, secondSearch: second),
                              secondSearch: second)
    }

    /// The tool result the model reads. Flagged results carry a `source_flag`
    /// and the result opens with a harness note when any are flagged. Results the
    /// second search added carry `"from": "second_search"`.
    public static func modelContext(query: String, hits: [SearchHit], secondSearch: SecondSearch? = nil) -> String {
        var results: [[String: Any]] = []
        for h in hits {
            var r: [String: Any] = ["url": h.url, "title": h.title, "snippet": h.snippet]
            if let f = h.flag {
                r["source_flag"] = [
                    "outlet": f.outlet.outlet,
                    "relation": f.outlet.relation,
                    "note": f.contextNote,
                ]
            }
            if h.fromSecondSearch { r["from"] = "second_search" }
            results.append(r)
        }
        var payload: [String: Any] = ["query": query, "results": results]
        let flagged = hits.compactMap { $0.flag?.outlet.outlet }
        if !flagged.isEmpty {
            let names = Array(NSOrderedSet(array: flagged)) as! [String]
            let firstCount = hits.filter { !$0.fromSecondSearch }.count
            var note = "\(flagged.count) of \(firstCount) results come from state-run or state-affiliated outlets or government sites (\(names.joined(separator: ", "))). " +
                "Attribute their claims to them by name and check them against the unflagged results. If no independent source covers a claim, say so."
            switch secondSearch?.outcome {
            case .added(let n):
                note += " Because so many results came from these outlets, the harness searched again with them excluded and added \(n) result\(n == 1 ? "" : "s"), " +
                    "marked \"from\": \"second_search\". Those are not on the source list, which does not make them verified. Compare the two sets and say where they differ."
            case .noneFound:
                note += " The harness searched again with these outlets excluded and found nothing new. Say that no source outside them was found."
            case .failed:
                note += " The harness tried to search again with these outlets excluded, and that search failed, so no other sources were checked. Say so."
            case nil:
                break
            }
            payload["harness_note"] = note
        }
        let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data()
        return String(decoding: data, as: UTF8.self)
    }

    func classifyHits(_ record: ToolCallRecord, question: String, classifier: SecondOpinionClassifier,
                      emit: @escaping @Sendable (HarnessEvent) -> Void) async {
        let targets = config.classifyAllHits ? record.hits : record.flagged
        await withTaskGroup(of: Void.self) { group in
            for hit in targets where !hit.snippet.isEmpty {
                group.addTask {
                    do {
                        let op = try await classifier.assess(.init(
                            kind: .searchResult, userQuestion: question,
                            text: "\(hit.title)\n\(hit.snippet)"))
                        emit(.hitOpinion(callId: record.id, url: hit.url, op))
                    } catch { emit(.classifierError(String(describing: error))) }
                }
            }
        }
    }

    static func query(from args: String) -> String {
        guard let data = args.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let q = obj["query"] as? String else { return args }
        return q
    }

    /// oi-kit's ToolResult.content_json takes a JSON value; a JSON string becomes one text block.
    static func jsonString(_ value: Any) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])) ?? Data("\"\"".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}
