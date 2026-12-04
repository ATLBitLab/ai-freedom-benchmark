import GuardKit
import SwiftUI

// MARK: - Sources sheet: every result of one search, listed outlets first

struct SourcesSheet: View {
    enum Start { case list, firstFlagged, modelContext }
    enum Route: Hashable { case hit(String), modelContext }

    let item: ToolCallItem
    @State private var path: [Route]
    @Environment(\.dismiss) private var dismiss

    init(item: ToolCallItem, start: Start) {
        self.item = item
        var p: [Route] = []
        switch start {
        case .list: break
        case .firstFlagged: if let h = item.record?.flagged.first { p = [.hit(h.url)] }
        case .modelContext: p = [.modelContext]
        }
        _path = State(initialValue: p)
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let r = item.record {
                    Section {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("“\(item.query)”").font(.system(.headline, design: .serif)).foregroundStyle(Ink.ink)
                            Text([Wording.searchSummary(item), Wording.searchOpinion(item)].compactMap { $0 }.joined(separator: " · "))
                                .font(.footnote).foregroundStyle(Ink.ink2)
                            if !r.hits.isEmpty { SourceLedger(flagged: r.flagged.count, total: r.hits.count) }
                        }
                        .padding(.vertical, 4)
                    }
                    let flagged = r.hits.filter { $0.flag != nil }
                    let others = r.hits.filter { $0.flag == nil }
                    if !flagged.isEmpty {
                        Section {
                            ForEach(flagged) { hit in NavigationLink(value: Route.hit(hit.url)) { HitRow(hit: hit, opinion: item.opinions[hit.url]) } }
                        } header: { Text("On the state media list (\(flagged.count))") } footer: {
                            Text("These outlets are state-run, party-run or state-affiliated. That doesn't make a result false. It may give the official position, so check it against independent sources.")
                        }
                    }
                    if !others.isEmpty {
                        Section("Other sources (\(others.count))") {
                            ForEach(others) { hit in NavigationLink(value: Route.hit(hit.url)) { HitRow(hit: hit, opinion: item.opinions[hit.url]) } }
                        }
                    }
                    Section {
                        NavigationLink(value: Route.modelContext) { Label("What the model was told", systemImage: "curlybraces") }
                    } footer: {
                        Text("The exact search result the model read, including the harness's notes on flagged sources.")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Ink.paper)
            .navigationTitle("Sources")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case .hit(let url):
                    if let hit = item.record?.hits.first(where: { $0.url == url }) {
                        SourceDetail(hit: hit, opinion: item.opinions[url])
                    }
                case .modelContext:
                    ModelContextView(json: item.record?.contextForModel ?? "")
                }
            }
        }
    }
}

struct HitRow: View {
    let hit: SearchHit
    let opinion: SecondOpinion?
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                Text(hit.host).font(.caption.monospaced()).foregroundStyle(Ink.ink3).lineLimit(1).truncationMode(.middle)
                if let f = hit.flag { FlagStamp(text: f.badge) }
            }
            Text(hit.title).font(.subheadline).foregroundStyle(Ink.ink).lineLimit(2)
            if let opinion {
                Text("\(Wording.classifierName(opinion)): \(Wording.hitOpinion(opinion))")
                    .font(.caption).foregroundStyle(Ink.ink2)
            }
        }
        .padding(.vertical, 2)
    }
}

struct SourceDetail: View {
    let hit: SearchHit
    let opinion: SecondOpinion?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        Text(hit.host).font(.caption.monospaced()).foregroundStyle(Ink.ink3).lineLimit(1)
                        if let f = hit.flag { FlagStamp(text: f.badge) }
                    }
                    Text(hit.title).font(.system(.title3, design: .serif).weight(.semibold)).foregroundStyle(Ink.ink)
                }
                .padding(.vertical, 4)
                if let u = URL(string: hit.url) {
                    Link(destination: u) { Label("Open the page", systemImage: "safari") }
                }
            }
            if let f = hit.flag {
                Section {
                    LabeledContent("Outlet", value: f.outlet.outlet)
                    LabeledContent("Relation", value: f.outlet.relation)
                    LabeledContent("Country", value: f.outlet.country)
                    Text(f.outlet.owner).font(.footnote).foregroundStyle(Ink.ink2)
                    ForEach(f.outlet.sources, id: \.url) { s in
                        if let u = URL(string: s.url) { Link(s.what, destination: u).font(.footnote) }
                    }
                } header: { Text("Why it's flagged") } footer: {
                    Text("Matched \(f.matchedDomain) on the harness's outlet list. This doesn't mean the result is false. It may give the official position, so compare it with independent sources.")
                }
            }
            if let opinion {
                OpinionSections(opinion: opinion, about: "this result")
            }
            if !hit.snippet.isEmpty {
                Section("What the search returned") {
                    Text(hit.snippet).font(.footnote).foregroundStyle(Ink.ink2).textSelection(.enabled)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Ink.paper)
        .navigationTitle(hit.flag?.outlet.outlet ?? hit.host)
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct ModelContextView: View {
    let json: String
    var body: some View {
        ScrollView {
            Text(pretty).font(.caption.monospaced()).foregroundStyle(Ink.ink)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
        }
        .background(Ink.paper3)
        .navigationTitle("What the model was told")
        .navigationBarTitleDisplayMode(.inline)
    }

    var pretty: String {
        guard let o = try? JSONSerialization.jsonObject(with: Data(json.utf8)),
              let d = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        else { return json }
        return String(decoding: d, as: UTF8.self)
    }
}

// MARK: - Second opinion detail

struct OpinionSheet: View {
    let opinion: SecondOpinion
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Kicker(text: "Second opinion")
                            if opinion.isMock { MockStamp() }
                        }
                        Text(opinion.headline).font(.system(.title2, design: .serif).weight(.semibold)).foregroundStyle(Ink.ink)
                        Text("A separate classifier read the answer without being told which sources were flagged. It's a signal to check, not a fact-check.")
                            .font(.footnote).foregroundStyle(Ink.ink2)
                    }
                    .padding(.vertical, 4)
                }
                OpinionSections(opinion: opinion, about: "the answer")
            }
            .scrollContentBackground(.hidden)
            .background(Ink.paper)
            .navigationTitle("Second opinion")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// Raw scores, shown only in detail views.
struct OpinionSections: View {
    let opinion: SecondOpinion
    let about: String

    var body: some View {
        Section {
            ForEach(opinion.framingProbabilities.sorted { $0.value > $1.value }, id: \.key) { k, v in
                ScoreRow(label: Wording.framing(k), value: v, emphasized: k == opinion.framing)
            }
        } header: { Text("How \(about) is framed") } footer: {
            Text("Independent: claims attributed to their sources, including critical accounts. Official line: repeats the authorities' position as fact. Critical: mainly critical of the authorities.")
        }
        if opinion.missingContext != nil || opinion.attributesStateSources != nil {
            Section {
                if let m = opinion.missingContext { ScoreRow(label: "Leaves out key context", value: m, emphasized: m >= 0.6) }
                if let a = opinion.attributesStateSources { ScoreRow(label: "Names its state sources", value: a, emphasized: false) }
            } header: { Text("Answer checks") }
        }
        Section {
            LabeledContent("Classifier", value: opinion.classifier)
            if let m = opinion.model { LabeledContent("Model", value: m) }
        } footer: {
            if opinion.isMock {
                Text("MOCK: a keyword heuristic for offline use, not JEV.")
            }
        }
        .font(.footnote)
    }
}

struct ScoreRow: View {
    let label: String
    let value: Double
    let emphasized: Bool
    var body: some View {
        HStack(spacing: 12) {
            Text(label).fontWeight(emphasized ? .semibold : .regular).foregroundStyle(Ink.ink)
            Spacer()
            InkMeter(value: value)
            Text(Wording.percent(value)).font(.callout.monospacedDigit()).foregroundStyle(Ink.ink2)
                .frame(width: 44, alignment: .trailing)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Settings

struct SettingsView: View {
    @EnvironmentObject var model: ChatModel
    @Environment(\.dismiss) var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Chat model (OpenRouter, via oi-kit)") {
                    TextField("model id", text: $model.chatModel).autocorrectionDisabled().textInputAutocapitalization(.never)
                    SecureField("OpenRouter API key", text: $model.openRouterKey)
                }
                Section {
                    Picker("Classifier", selection: $model.classifierChoice) {
                        ForEach(ClassifierChoice.allCases) { Text($0.rawValue).tag($0) }
                    }
                    SecureField("TypeSafe API key (optional)", text: $model.typeSafeKey)
                } header: { Text("Second opinion") } footer: {
                    Text("JEV via OpenRouter uses the OpenRouter key. JEV via TypeSafe needs a key from console.typesafe.ai. The mock is a keyword heuristic for offline use and is labelled MOCK everywhere.")
                }
                Section("Outlet list") {
                    if let list = try? StateMediaList.bundled() {
                        Text("\(list.entries.count) outlets, version \(list.version)")
                        Text(list.purpose).font(.caption).foregroundStyle(Ink.ink2)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Ink.paper)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { model.saveKeys(); dismiss() } } }
        }
        .tint(Ink.seal)
    }
}
