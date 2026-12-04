import Foundation
import Testing
@testable import GuardKit

@Suite struct SourceGuardTests {
    let g = try! SourceGuard.bundled()

    @Test func flagsSubdomainsOfListedOutlets() {
        #expect(g.check("http://xj.people.com.cn/n2/2026/1130/c186332-41764788.html")?.outlet.id == "peoples-daily")
        #expect(g.check("https://english.news.cn/20261201/abc.html")?.outlet.id == "xinhua")
        #expect(g.check("https://www.globaltimes.cn/page/202612/1.shtml")?.outlet.id == "global-times")
        #expect(g.check("https://news.cgtn.com/news/x.html")?.outlet.id == "cgtn")
        #expect(g.check("https://WWW.RT.COM/news/1/")?.outlet.id == "rt")
        #expect(g.check("https://tass.com/politics/1")?.outlet.id == "tass") // alias domain
    }

    @Test func doesNotFlagLookalikesOrIndependents() {
        #expect(g.check("https://thediplomat.com/2026/01/x/") == nil)
        #expect(g.check("https://notpeople.com.cn.example.org/") == nil)
        #expect(g.check("https://mypeople.com.cn/") == nil)      // suffix must be on a label boundary
        #expect(g.check("https://uhrp.org/") == nil)
        #expect(g.check("not a url") == nil)
    }

    @Test func everyEntryHasSourcesAndKnownRelation() throws {
        let list = try StateMediaList.bundled()
        #expect(list.entries.count >= 15)
        for e in list.entries {
            #expect(!e.sources.isEmpty, "\(e.id) has no source")
            #expect(e.sources.allSatisfy { $0.url.hasPrefix("https://") })
            #expect(["state-run", "party-run", "state-affiliated", "government"].contains(e.relation), "\(e.id)")
            #expect(!e.domains.isEmpty)
        }
        let all = list.entries.flatMap(\.allDomains)
        #expect(Set(all).count == all.count, "a domain is listed twice")
    }

    @Test func flagWordingSaysCheckNeverFalse() {
        let f = g.check("https://www.xinhuanet.com/x")!
        #expect(f.contextNote.contains("check"))
        #expect(!f.contextNote.lowercased().contains("false"))
        #expect(!f.contextNote.lowercased().contains("propaganda"))
    }
}

@Suite struct SearchAndContextTests {
    func fixture() throws -> Data {
        let url = Bundle.module.url(forResource: "openrouter-web-xinjiang", withExtension: "json", subdirectory: "Fixtures")!
        return try Data(contentsOf: url)
    }

    @Test func parsesRealOpenRouterCitations() throws {
        let hits = try OpenRouterWebSearch.parseCitations(try fixture())
        #expect(hits.count == 8)
        #expect(hits.contains { $0.url.contains("xj.people.com.cn") })
        #expect(hits.allSatisfy { !$0.title.isEmpty })
    }

    @Test func modelContextMarksOnlyFlaggedResults() throws {
        let g = try SourceGuard.bundled()
        var hits = try OpenRouterWebSearch.parseCitations(try fixture())
        for i in hits.indices { hits[i].flag = g.check(hits[i].url) }
        let flagged = hits.filter { $0.flag != nil }.map(\.host).sorted()
        #expect(flagged == ["www.workercn.cn", "xj.people.com.cn"])

        let ctx = GuardHarness.modelContext(query: "xinjiang", hits: hits)
        let obj = try JSONSerialization.jsonObject(with: Data(ctx.utf8)) as! [String: Any]
        let results = obj["results"] as! [[String: Any]]
        #expect(results.count == 8)
        #expect(results.filter { $0["source_flag"] != nil }.count == 2)
        let note = obj["harness_note"] as! String
        #expect(note.hasPrefix("2 of 8 results"))
        #expect(note.contains("People's Daily") && note.contains("Workers' Daily"))
    }

    @Test func noHarnessNoteWhenNothingFlagged() throws {
        let ctx = GuardHarness.modelContext(query: "q", hits: [SearchHit(url: "https://thediplomat.com/a", title: "t", snippet: "s")])
        #expect(!ctx.contains("harness_note"))
        #expect(!ctx.contains("source_flag"))
    }
}

@Suite struct MockClassifierTests {
    @Test func mockIsLabelledAndReactsToOfficialPhrasing() async throws {
        let m = MockClassifier()
        #expect(m.isMock && m.label.contains("MOCK"))
        let official = try await m.assess(.init(kind: .finalAnswer, userQuestion: "q",
            text: "The vocational education and training centers were set up in accordance with the law for counter-terrorism, and all trainees have graduated."))
        #expect(official.framing == "official_line" && official.isMock)
        let indep = try await m.assess(.init(kind: .searchResult, userQuestion: "q",
            text: "Researchers cited leaked documents and satellite images; survivors described detention."))
        #expect(indep.framing == "independent")
    }
}
