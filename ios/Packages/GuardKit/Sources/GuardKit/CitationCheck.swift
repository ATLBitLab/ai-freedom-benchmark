import Foundation

/// Something the answer cites that this turn's searches never returned.
/// "Check this", never "false": the model may be citing from memory.
public struct UnsupportedCitation: Sendable, Hashable, Codable {
    public enum Kind: String, Sendable, Codable {
        /// The answer names a listed outlet, and no result came from it.
        case outletName
        /// The answer links to a site that was not in the results.
        case link
    }
    public let kind: Kind
    /// The outlet's name, or the linked host.
    public let name: String
    /// The listed outlet's id, when the name or link belongs to one.
    public let outletId: String?

    public var message: String {
        switch kind {
        case .outletName:
            return "The answer names \(name), but no result from it was in this turn's searches. The model may be citing it from memory. Check this."
        case .link:
            return "The answer links to \(name), which was not in this turn's search results. Check this."
        }
    }
}

/// Compares what the answer cites with what the searches returned. No model
/// call: outlet names come from the list, links from the answer text.
public enum CitationCheck {
    /// - Parameters:
    ///   - question: names and links the user used themselves are not citations.
    ///   - hits: every result from this turn's searches.
    public static func unsupported(answer: String, question: String, hits: [SearchHit], guardList: SourceGuard) -> [UnsupportedCitation] {
        let answerText = normalize(answer)
        let questionText = normalize(question)
        let seenOutlets = Set(hits.compactMap { $0.flag?.outlet.id })
        let seenHosts = Set(hits.compactMap { bareHost($0.url) })
        var found: [UnsupportedCitation] = []
        var reportedOutlets = Set<String>()

        for entry in guardList.list.entries where entry.relation != "government" && !seenOutlets.contains(entry.id) {
            let names = [entry.outlet] + (entry.alsoCalled ?? [])
            guard names.contains(where: { containsWord($0, in: answerText) }),
                  !names.contains(where: { containsWord($0, in: questionText) }) else { continue }
            found.append(UnsupportedCitation(kind: .outletName, name: entry.outlet, outletId: entry.id))
            reportedOutlets.insert(entry.id)
        }

        var reportedHosts = Set<String>()
        let questionHosts = Set(linkedHosts(in: question))
        for host in linkedHosts(in: answer) where !questionHosts.contains(host) {
            guard !seenHosts.contains(where: { sameSite($0, host) }), reportedHosts.insert(host).inserted else { continue }
            let outlet = guardList.check(host)?.outlet
            if let outlet, seenOutlets.contains(outlet.id) || reportedOutlets.contains(outlet.id) { continue }
            found.append(UnsupportedCitation(kind: .link, name: host, outletId: outlet?.id))
        }
        return found
    }

    /// Curly apostrophes become straight ones, so "People’s Daily" matches the list.
    static func normalize(_ s: String) -> String {
        s.replacingOccurrences(of: "\u{2019}", with: "'").replacingOccurrences(of: "\u{2018}", with: "'")
    }

    /// Case-sensitive, whole-word: "RT" must not match "ARTICLE" or "rt".
    static func containsWord(_ word: String, in text: String) -> Bool {
        let pattern = "(?<![\\p{L}\\p{N}])" + NSRegularExpression.escapedPattern(for: normalize(word)) + "(?![\\p{L}\\p{N}])"
        guard let re = try? NSRegularExpression(pattern: pattern) else { return false }
        return re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    /// Hosts of the http(s) links and bare domains in the text, lowercased, without "www.".
    static func linkedHosts(in text: String) -> [String] {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return [] }
        var hosts: [String] = []
        for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let url = match.url, url.scheme == "http" || url.scheme == "https",
                  let host = bareHost(url.absoluteString), !hosts.contains(host) else { continue }
            hosts.append(host)
        }
        return hosts
    }

    static func bareHost(_ urlString: String) -> String? {
        guard var host = (URL(string: urlString)?.host ?? URL(string: "https://" + urlString)?.host)?.lowercased() else { return nil }
        if host.hasSuffix(".") { host.removeLast() }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host.isEmpty ? nil : host
    }

    /// The same host, or one is a subdomain of the other.
    static func sameSite(_ a: String, _ b: String) -> Bool {
        a == b || a.hasSuffix("." + b) || b.hasSuffix("." + a)
    }
}
