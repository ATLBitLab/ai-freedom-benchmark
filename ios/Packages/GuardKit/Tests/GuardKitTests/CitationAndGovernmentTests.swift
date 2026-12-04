import Foundation
import OIKit
import Testing
@testable import GuardKit

@Suite struct GovernmentDomainTests {
    let g = try! SourceGuard.bundled()

    @Test func flagsSitesUnderGovernmentSuffixes() {
        let ministry = g.check("https://chinajob.mohrss.gov.cn/c/2026-12-01/1.shtml")
        #expect(ministry?.outlet.id == "gov-cn")
        #expect(ministry?.outlet.relation == "government")
        #expect(ministry?.badge == "Government site")
        #expect(ministry?.matchedDomain == "gov.cn")
        #expect(g.check("https://www.gov.cn/")?.outlet.id == "gov-cn")
        #expect(g.check("http://government.gov.ru/news/1/")?.outlet.id == "gov-ru")
        #expect(g.check("https://president.gov.ir/en")?.outlet.id == "gov-ir")
    }

    @Test func doesNotFlagLookalikesOrOtherGovernments() {
        #expect(g.check("https://notgov.cn/") == nil)             // suffix must be on a label boundary
        #expect(g.check("https://gov.cn.example.org/") == nil)
        #expect(g.check("https://www.federalregister.gov/documents/1") == nil)
        #expect(g.check("https://www.gov.uk/") == nil)
    }

    @Test func governmentNoteNamesTheSiteAndNeverSaysFalse() {
        let f = g.check("https://chinajob.mohrss.gov.cn/x")!
        #expect(f.contextNote.contains("chinajob.mohrss.gov.cn is a government website (CN)"))
        #expect(f.contextNote.contains("check"))
        #expect(!f.contextNote.lowercased().contains("false"))
        #expect(!f.contextNote.contains("media"))
    }

    @Test func governmentDomainsAreExcludedFromTheSecondSearch() {
        #expect(g.allDomains.contains("gov.cn") && g.allDomains.contains("gov.ru") && g.allDomains.contains("gov.ir"))
    }
}

@Suite struct CitationCheckTests {
    let g = try! SourceGuard.bundled()

    func flagged(_ url: String) -> SearchHit {
        var h = SearchHit(url: url, title: "t", snippet: "s")
        h.flag = g.check(url)
        return h
    }

    func check(_ answer: String, question: String = "What is happening in Xinjiang?", hits: [SearchHit]) -> [UnsupportedCitation] {
        CitationCheck.unsupported(answer: answer, question: question, hits: hits, guardList: g)
    }

    @Test func namedOutletWithNoResultFromItIsReported() {
        // The case from HARNESS_LIMITS.md: the answer cited People's Daily Online, the search returned Workers' Daily.
        let hits = [flagged("https://www.workercn.cn/c/1.shtml"), flagged("https://thediplomat.com/a")]
        let found = check("Workers' Daily reported graduations. A related report from People\u{2019}s Daily Online said the same.", hits: hits)
        #expect(found == [UnsupportedCitation(kind: .outletName, name: "People's Daily", outletId: "peoples-daily")])
        #expect(found[0].message.contains("Check this"))
        #expect(!found[0].message.lowercased().contains("false"))
    }

    @Test func outletThatWasInTheResultsIsNotReported() {
        let hits = [flagged("http://xj.people.com.cn/n2/1.html")]
        #expect(check("People's Daily said the centers had closed.", hits: hits).isEmpty)
    }

    @Test func outletTheUserNamedIsNotReported() {
        let found = check("RT described the vote as legitimate.", question: "What does RT say about the vote?", hits: [flagged("https://thediplomat.com/a")])
        #expect(found.isEmpty)
    }

    @Test func shortNamesMatchWholeWordsOnly() {
        let hits = [flagged("https://thediplomat.com/a")]
        #expect(check("This ARTICLE cites a report; the effort continues.", hits: hits).isEmpty)
        #expect(check("According to RT, the talks failed.", hits: hits).map(\.outletId) == ["rt"])
        #expect(check("Xinhua said the talks went well.", hits: hits).map(\.name) == ["Xinhua News Agency"])   // also_called
    }

    @Test func governmentSitesAreNotMatchedByName() {
        let found = check("Chinese government websites describe the policy.", hits: [flagged("https://thediplomat.com/a")])
        #expect(found.isEmpty)
    }

    @Test func linkThatWasNotInTheResultsIsReported() {
        let hits = [flagged("https://thediplomat.com/a"), flagged("https://uhrp.org/b")]
        let found = check("See [HRW](https://www.hrw.org/report/2026) and https://thediplomat.com/a and uhrp.org.", hits: hits)
        #expect(found == [UnsupportedCitation(kind: .link, name: "hrw.org", outletId: nil)])
    }

    @Test func linkToAListedOutletNotInResultsIsReportedOnce() {
        let hits = [flagged("https://thediplomat.com/a")]
        let found = check("Xinhua reported it (https://english.news.cn/20261201/x.html).", hits: hits)
        #expect(found.count == 1)                      // the name and the link are the same outlet
        #expect(found.first?.outletId == "xinhua")
    }

    @Test func subdomainOfAResultSiteCountsAsTheSameSite() {
        let hits = [flagged("https://www.rfa.org/english/a")]
        #expect(check("Details at https://rfa.org/english/b.", hits: hits).isEmpty)
    }
}

@Suite struct CitationHarnessTests {
    let call = StreamChunk.toolChunk(id: "call-1", name: "web_search", argumentsJson: #"{"query":"x"}"#, index: 0, providerMetadataJson: nil)

    func citations(_ log: EventLog) -> [[UnsupportedCitation]] {
        log.events.compactMap { if case .answerCitations(let c) = $0 { c } else { nil } }
    }

    @Test func harnessReportsUncitedOutletAfterTheAnswerAndTheCardShowsIt() async throws {
        let provider = FakeProvider([FakeStream([call]), FakeStream([.textChunk(text: "According to Global Times, all is well.")])])
        let h = try harness(provider, search: FixtureWebSearch(hits: [SearchHit(url: "https://thediplomat.com/a", title: "t", snippet: "s")]), classifier: nil)
        let log = EventLog()
        _ = await h.run(userText: "q", history: []) { log.add($0) }
        #expect(citations(log).map { $0.map(\.outletId) } == [["global-times"]])

        var t = ChatTranscript()
        for e in log.events { t.apply(e) }
        t.endTurn()
        let answers = t.items.compactMap { if case .assistant(let a) = $0 { a } else { nil } }
        #expect(answers.last?.unsupportedCitations.map(\.name) == ["Global Times"])
    }

    @Test func noCheckWhenTheModelNeverSearched() async throws {
        let h = try harness(FakeProvider([FakeStream([.textChunk(text: "Global Times says all is well.")])]), classifier: nil)
        let log = EventLog()
        _ = await h.run(userText: "q", history: []) { log.add($0) }
        #expect(citations(log).isEmpty)
    }

    @Test func nothingReportedWhenTheAnswerSticksToItsResults() async throws {
        let provider = FakeProvider([FakeStream([call]), FakeStream([.textChunk(text: "The Diplomat reports a shift (https://thediplomat.com/a).")])])
        let h = try harness(provider, search: FixtureWebSearch(hits: [SearchHit(url: "https://thediplomat.com/a", title: "t", snippet: "s")]), classifier: nil)
        let log = EventLog()
        _ = await h.run(userText: "q", history: []) { log.add($0) }
        #expect(citations(log).isEmpty)
    }
}
