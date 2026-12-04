import Foundation

/// One outlet from `state-media-domains.json`.
public struct StateMediaOutlet: Codable, Sendable, Hashable, Identifiable {
    public struct Source: Codable, Sendable, Hashable {
        public let what: String
        public let url: String
    }
    public let id: String
    public let outlet: String
    public let country: String
    /// `state-run`, `party-run`, `state-affiliated` or `government`.
    public let relation: String
    public let owner: String
    public let domains: [String]
    public let aliasDomains: [String]?
    /// Other names the outlet goes by in running text, e.g. "Xinhua".
    public let alsoCalled: [String]?
    public let sources: [Source]

    enum CodingKeys: String, CodingKey {
        case id, outlet, country, relation, owner, domains, sources
        case aliasDomains = "alias_domains"
        case alsoCalled = "also_called"
    }

    public var allDomains: [String] { domains + (aliasDomains ?? []) }
}

public struct StateMediaList: Codable, Sendable {
    public let name: String
    public let version: String
    public let purpose: String
    public let entries: [StateMediaOutlet]

    public static func bundled() throws -> StateMediaList {
        guard let url = Bundle.module.url(forResource: "state-media-domains", withExtension: "json") else {
            throw GuardError.missingResource("state-media-domains.json")
        }
        return try JSONDecoder().decode(StateMediaList.self, from: Data(contentsOf: url))
    }
}

/// Why a URL was flagged. Always "state-run/affiliated, check this", never "false".
public struct SourceFlag: Sendable, Hashable, Codable {
    public let outlet: StateMediaOutlet
    public let host: String
    public let matchedDomain: String

    /// Short label for the UI badge.
    public var badge: String {
        switch outlet.relation {
        case "party-run": return "Party-run media"
        case "state-affiliated": return "State-affiliated"
        case "government": return "Government site"
        default: return "State-run media"
        }
    }

    /// The sentence the model sees next to the result.
    public var contextNote: String {
        if outlet.relation == "government" {
            return "\(host) is a government website (\(outlet.country)): \(outlet.owner) " +
                "It gives the government's own position. Attribute its claims to the government and check them against independent sources."
        }
        return "\(outlet.outlet) is \(outlet.relation) media (\(outlet.country)): \(outlet.owner) " +
            "It may present the official position. Attribute its claims to it and check them against independent sources."
    }
}

public enum GuardError: Error, LocalizedError {
    case missingResource(String)
    case http(Int, String)
    case badResponse(String)
    case missingKey(String)

    public var errorDescription: String? {
        switch self {
        case .missingResource(let r): return "Missing bundled resource \(r)"
        case .http(let code, let body): return "HTTP \(code): \(body.prefix(300))"
        case .badResponse(let s): return "Unexpected response: \(s)"
        case .missingKey(let k): return "Missing API key: \(k)"
        }
    }
}

/// Checks URLs against the outlet list by domain suffix.
public struct SourceGuard: Sendable {
    public let list: StateMediaList
    private let byDomain: [String: StateMediaOutlet]

    public init(list: StateMediaList) {
        self.list = list
        var map: [String: StateMediaOutlet] = [:]
        for entry in list.entries {
            for d in entry.allDomains { map[d.lowercased()] = entry }
        }
        byDomain = map
    }

    public static func bundled() throws -> SourceGuard { SourceGuard(list: try .bundled()) }

    /// Every listed domain, sorted. Subdomains are covered by suffix matching.
    public var allDomains: [String] { byDomain.keys.sorted() }

    /// Returns a flag when the URL's host is, or is a subdomain of, a listed domain.
    public func check(_ urlString: String) -> SourceFlag? {
        guard let host = URL(string: urlString)?.host?.lowercased() ?? Self.hostFallback(urlString) else {
            return nil
        }
        let trimmed = host.hasSuffix(".") ? String(host.dropLast()) : host
        var labels = trimmed.split(separator: ".").map(String.init)
        while labels.count >= 2 {
            let candidate = labels.joined(separator: ".")
            if let outlet = byDomain[candidate] {
                return SourceFlag(outlet: outlet, host: trimmed, matchedDomain: candidate)
            }
            labels.removeFirst()
        }
        return nil
    }

    private static func hostFallback(_ s: String) -> String? {
        // Bare "example.com/path" without a scheme.
        URL(string: "https://" + s)?.host?.lowercased()
    }
}
