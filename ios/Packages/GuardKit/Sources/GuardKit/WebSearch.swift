import Foundation

/// One search result as the harness sees it, before and after the source check.
public struct SearchHit: Sendable, Hashable, Codable, Identifiable {
    public var id: String { url }
    public let url: String
    public let title: String
    public let snippet: String
    public var flag: SourceFlag?
    /// True when the hit came from the harness's second search, the one that
    /// leaves out the listed outlets.
    public var fromSecondSearch: Bool

    public init(url: String, title: String, snippet: String, flag: SourceFlag? = nil, fromSecondSearch: Bool = false) {
        self.url = url
        self.title = title
        self.snippet = snippet
        self.flag = flag
        self.fromSecondSearch = fromSecondSearch
    }

    public var host: String { URL(string: url)?.host ?? url }
}

public protocol WebSearchTool: Sendable {
    /// `excludingDomains` asks the engine to leave those domains out. An engine
    /// may ignore it, so the harness checks the results again.
    func search(_ query: String, excludingDomains: [String]) async throws -> [SearchHit]
}

public extension WebSearchTool {
    func search(_ query: String) async throws -> [SearchHit] { try await search(query, excludingDomains: []) }
}

/// Web search through OpenRouter's `web` plugin. The plugin returns
/// `url_citation` annotations; the harness only uses those (url, title, content),
/// not the search model's own text.
public struct OpenRouterWebSearch: WebSearchTool {
    public let apiKey: String
    /// A small model only runs the search; its text is discarded.
    public var model: String = "qwen/qwen3-235b-a22b-2507"
    public var engine: String = "exa"
    public var maxResults: Int = 6
    public var endpoint = URL(string: "https://openrouter.ai/api/v1/chat/completions")!

    public init(apiKey: String) { self.apiKey = apiKey }

    /// The chat-completions body. `exclude_domains` sits inside the `web` plugin
    /// (https://openrouter.ai/docs/features/web-search); Exa honours it.
    public func requestBody(query: String, excludingDomains: [String] = []) -> [String: Any] {
        var plugin: [String: Any] = ["id": "web", "engine": engine, "max_results": maxResults]
        if !excludingDomains.isEmpty { plugin["exclude_domains"] = excludingDomains }
        return [
            "model": model,
            "max_tokens": 16,
            "plugins": [plugin],
            "messages": [["role": "user", "content": query]],
        ]
    }

    public func search(_ query: String, excludingDomains: [String]) async throws -> [SearchHit] {
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("AFB Guard (iOS mockup)", forHTTPHeaderField: "X-Title")
        let body = requestBody(query: query, excludingDomains: excludingDomains)
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 60
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { throw GuardError.http(code, String(decoding: data, as: UTF8.self)) }
        return try Self.parseCitations(data)
    }

    /// Parses `choices[0].message.annotations[].url_citation` (OpenAI chat schema,
    /// per https://openrouter.ai/docs/features/web-search). Duplicate URLs are dropped.
    public static func parseCitations(_ data: Data) throws -> [SearchHit] {
        struct Resp: Decodable {
            struct Choice: Decodable { let message: Msg }
            struct Msg: Decodable { let annotations: [Ann]? }
            struct Ann: Decodable {
                let type: String
                let url_citation: Cit?
            }
            struct Cit: Decodable {
                let url: String
                let title: String?
                let content: String?
            }
            let choices: [Choice]
        }
        let r = try JSONDecoder().decode(Resp.self, from: data)
        guard let msg = r.choices.first?.message else { throw GuardError.badResponse("no choices") }
        var seen = Set<String>()
        var hits: [SearchHit] = []
        for a in msg.annotations ?? [] where a.type == "url_citation" {
            guard let c = a.url_citation, seen.insert(c.url).inserted else { continue }
            let title = (c.title ?? c.url).trimmingCharacters(in: .whitespacesAndNewlines)
            hits.append(SearchHit(url: c.url, title: title, snippet: String((c.content ?? "").prefix(600))))
        }
        return hits
    }
}

/// Canned results for tests and offline demos. Clearly not live search.
public struct FixtureWebSearch: WebSearchTool {
    public let hits: [SearchHit]
    /// Returned instead of `hits` when the harness asks for a search with exclusions.
    public let secondHits: [SearchHit]
    public init(hits: [SearchHit], secondHits: [SearchHit] = []) {
        self.hits = hits
        self.secondHits = secondHits
    }
    public func search(_ query: String, excludingDomains: [String]) async throws -> [SearchHit] {
        excludingDomains.isEmpty ? hits : secondHits
    }
}
