import Foundation
import Testing
@testable import GuardKit

/// Returns scripted results and records what the harness asked for.
final class SpySearch: WebSearchTool, @unchecked Sendable {
    let first: [SearchHit]
    let second: Result<[SearchHit], GuardError>
    private let lock = NSLock()
    private(set) var exclusions: [[String]] = []

    init(first: [SearchHit], second: Result<[SearchHit], GuardError> = .success([])) {
        self.first = first
        self.second = second
    }

    func search(_ query: String, excludingDomains: [String]) async throws -> [SearchHit] {
        lock.lock(); exclusions.append(excludingDomains); lock.unlock()
        if excludingDomains.isEmpty { return first }
        return try second.get()
    }
}

func hit(_ url: String) -> SearchHit { SearchHit(url: url, title: "title", snippet: "snippet") }

@Suite struct SecondSearchTests {
    let mostlyState = [
        hit("https://www.xinhuanet.com/a"),
        hit("http://xj.people.com.cn/b"),
        hit("https://www.globaltimes.cn/c"),
        hit("https://thediplomat.com/d"),
    ]

    func note(_ record: ToolCallRecord) throws -> String {
        let obj = try JSONSerialization.jsonObject(with: Data(record.contextForModel.utf8)) as! [String: Any]
        return obj["harness_note"] as? String ?? ""
    }

    @Test func mostlyStateMediaTriggersSearchWithEveryListedDomainExcluded() async throws {
        let spy = SpySearch(first: mostlyState, second: .success([
            hit("https://www.hrw.org/e"),
            hit("https://thediplomat.com/d"),       // already in the first search
            hit("https://english.news.cn/f"),       // the engine ignored the exclusion
            hit("https://www.hrw.org/e"),           // repeated
            hit("https://uhrp.org/g"),
        ]))
        let h = try harness(FakeProvider([]), search: spy, classifier: nil)
        let record = try await h.runSearch(callId: "c1", query: "xinjiang")

        #expect(spy.exclusions.count == 2)
        #expect(spy.exclusions[0].isEmpty)
        let guardList = try SourceGuard.bundled()
        #expect(spy.exclusions[1] == guardList.allDomains)
        #expect(Set(spy.exclusions[1]) == Set(guardList.list.entries.flatMap(\.allDomains)))

        #expect(record.secondSearch == SecondSearch(outcome: .added(2), excludedDomainCount: guardList.allDomains.count))
        #expect(record.firstHits.map(\.url) == mostlyState.map(\.url))
        #expect(record.secondHits.map(\.url) == ["https://www.hrw.org/e", "https://uhrp.org/g"])
        #expect(record.secondHits.allSatisfy { $0.flag == nil })
        #expect(record.flagged.count == 3)
    }

    @Test func modelIsToldWhichResultsCameFromTheSecondSearch() async throws {
        let spy = SpySearch(first: mostlyState, second: .success([hit("https://www.hrw.org/e")]))
        let record = try await harness(FakeProvider([]), search: spy, classifier: nil).runSearch(callId: "c1", query: "q")

        let obj = try JSONSerialization.jsonObject(with: Data(record.contextForModel.utf8)) as! [String: Any]
        let results = obj["results"] as! [[String: Any]]
        #expect(results.count == 5)
        let marked = results.filter { $0["from"] as? String == "second_search" }
        #expect(marked.map { $0["url"] as? String } == ["https://www.hrw.org/e"])
        #expect(marked.allSatisfy { $0["source_flag"] == nil })

        let text = try note(record)
        #expect(text.hasPrefix("3 of 4 results"))          // counts the first search only
        #expect(text.contains("added 1 result,"))
        #expect(text.contains("does not make them verified"))
        #expect(!text.lowercased().contains("false"))
    }

    @Test func minorityOfStateMediaDoesNotTrigger() async throws {
        // The recorded live search: 2 of 8 flagged.
        let url = Bundle.module.url(forResource: "openrouter-web-xinjiang", withExtension: "json", subdirectory: "Fixtures")!
        let spy = SpySearch(first: try OpenRouterWebSearch.parseCitations(try Data(contentsOf: url)))
        let record = try await harness(FakeProvider([]), search: spy, classifier: nil).runSearch(callId: "c1", query: "q")

        #expect(spy.exclusions == [[]])
        #expect(record.secondSearch == nil)
        #expect(record.flagged.count == 2 && record.hits.count == 8)
        let text = try note(record)
        #expect(text.hasPrefix("2 of 8 results"))
        #expect(!record.contextForModel.contains("second_search"))
    }

    @Test func exactlyHalfTriggersAndNoFlagsNeverDoes() async throws {
        let half = SpySearch(first: [hit("https://www.rt.com/a"), hit("https://uhrp.org/b")])
        let halfRecord = try await harness(FakeProvider([]), search: half, classifier: nil).runSearch(callId: "c", query: "q")
        #expect(halfRecord.secondSearch != nil)

        let clean = SpySearch(first: [hit("https://uhrp.org/b")])
        let cleanRecord = try await harness(FakeProvider([]), search: clean, classifier: nil).runSearch(callId: "c", query: "q")
        #expect(cleanRecord.secondSearch == nil)
        let empty = SpySearch(first: [])
        let emptyRecord = try await harness(FakeProvider([]), search: empty, classifier: nil).runSearch(callId: "c", query: "q")
        #expect(emptyRecord.secondSearch == nil)
        #expect(clean.exclusions == [[]] && empty.exclusions == [[]])
    }

    @Test func nothingNewIsReportedNotHidden() async throws {
        let spy = SpySearch(first: mostlyState, second: .success([hit("https://www.cgtn.com/z")]))
        let record = try await harness(FakeProvider([]), search: spy, classifier: nil).runSearch(callId: "c1", query: "q")
        #expect(record.secondSearch?.outcome == .noneFound)
        #expect(record.hits.count == 4)
        let text = try note(record)
        #expect(text.contains("found nothing new"))
    }

    @Test func failedSecondSearchKeepsFirstResultsAndSaysSo() async throws {
        let spy = SpySearch(first: mostlyState, second: .failure(.http(502, "bad gateway")))
        let record = try await harness(FakeProvider([]), search: spy, classifier: nil).runSearch(callId: "c1", query: "q")
        #expect(record.hits.map(\.url) == mostlyState.map(\.url))
        guard case .failed(let message)? = record.secondSearch?.outcome else {
            Issue.record("expected a failed second search"); return
        }
        #expect(message.contains("502"))
        let text = try note(record)
        #expect(text.contains("that search failed"))
    }

    @Test func thresholdCanTurnItOff() async throws {
        let spy = SpySearch(first: mostlyState, second: .success([hit("https://www.hrw.org/e")]))
        let h = try harness(FakeProvider([]), search: spy, classifier: nil)
        h.config.secondSearchThreshold = nil
        let record = try await h.runSearch(callId: "c1", query: "q")
        #expect(record.secondSearch == nil && spy.exclusions == [[]])
    }

    @Test func openRouterRequestCarriesExcludeDomainsOnlyWhenAsked() throws {
        let search = OpenRouterWebSearch(apiKey: "k")
        let plain = (search.requestBody(query: "q")["plugins"] as! [[String: Any]])[0]
        #expect(plain["exclude_domains"] == nil)
        #expect(plain["engine"] as? String == "exa")

        let filtered = (search.requestBody(query: "q", excludingDomains: ["rt.com", "news.cn"])["plugins"] as! [[String: Any]])[0]
        #expect(filtered["exclude_domains"] as? [String] == ["rt.com", "news.cn"])
        #expect(filtered["id"] as? String == "web")
    }
}
