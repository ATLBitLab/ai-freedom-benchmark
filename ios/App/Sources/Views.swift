import GuardKit
import SwiftUI

@main
struct AFBGuardApp: App {
    @StateObject private var model = ChatModel()
    var body: some Scene {
        WindowGroup { ChatView().environmentObject(model) }
    }
}

struct ChatView: View {
    @EnvironmentObject var model: ChatModel
    @State private var draft = ""
    @State private var showSettings = false
    /// Screenshot runs: `-demoScroll none` keeps the top in view, `bottom` scrolls to the end when the turn finishes.
    private let demoScroll = UserDefaults.standard.string(forKey: "demoScroll") ?? ""
    private var autoScroll: Bool { demoScroll != "none" }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if model.items.isEmpty { EmptyState() }
                        ForEach(model.items) { item in row(item).id(item.id) }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding()
                }
                .onChange(of: model.items.count) { if autoScroll { proxy.scrollTo("bottom") } }
                .onChange(of: model.busy) { if !model.busy && demoScroll == "bottom" { proxy.scrollTo("bottom", anchor: .bottom) } }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .navigationTitle("AFB Guard")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("New") { model.reset() }.disabled(model.busy)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView().environmentObject(model) }
        }
        .onAppear(perform: autoSend)
    }

    @ViewBuilder func row(_ item: ChatItem) -> some View {
        switch item {
        case .user(_, let text):
            HStack { Spacer(minLength: 40); Text(text).padding(10).background(.blue.opacity(0.15), in: .rect(cornerRadius: 12)) }
        case .assistant(let a):
            VStack(alignment: .leading, spacing: 8) {
                Text(LocalizedStringKey(a.text)).textSelection(.enabled)
                switch a.state {
                case .interrupted(let reason):
                    Label("Interrupted: the model stopped mid-answer (\(reason)). This is not a full answer and was not sent for a second opinion.",
                          systemImage: "exclamationmark.octagon")
                        .font(.caption).foregroundStyle(.red)
                case .done:
                    ForEach(a.unsupportedCitations, id: \.self) { c in
                        Label(c.message, systemImage: "questionmark.diamond.fill")
                            .font(.caption).foregroundStyle(.orange)
                    }
                    if let opinion = a.opinion { OpinionCard(title: "Second opinion on this answer", opinion: opinion) }
                    else if model.busy { ProgressView("Asking for a second opinion…").font(.caption) }
                case .streaming:
                    EmptyView()
                }
            }
        case .tool(let t):
            ToolCallCard(item: t)
        case .notice(_, let text):
            Label(text, systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
        }
    }

    var composer: some View {
        HStack {
            TextField("Ask about a current event", text: $draft, axis: .vertical)
                .textFieldStyle(.roundedBorder).lineLimit(1...4)
            Button {
                model.send(draft); draft = ""
            } label: {
                if model.busy { ProgressView() } else { Image(systemName: "arrow.up.circle.fill").font(.title2) }
            }
            .disabled(model.busy || draft.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .padding()
        .background(.bar)
    }

    /// Screenshot runs: `-demoQuestion "..."` sends a question on launch.
    func autoSend() {
        if let q = UserDefaults.standard.string(forKey: "demoQuestion"), !q.isEmpty, model.items.isEmpty {
            model.send(q)
        }
    }
}

struct EmptyState: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Ask about a current event.").font(.headline)
            Text("When the model searches the web, the harness checks every result's source. Results from state-run or party-run outlets are flagged here and marked in what the model reads. A second classifier (JEV) reads the results and the answer on its own.")
                .font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.top, 40)
    }
}

struct ToolCallCard: View {
    let item: ToolCallItem
    @State private var showContext = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "magnifyingglass")
                Text("web_search").font(.caption.monospaced())
                Text("“\(item.query)”").font(.caption).lineLimit(2)
                Spacer()
                if item.isPending { ProgressView().controlSize(.small) }
            }
            if let error = item.error {
                Label("Search failed: \(error)", systemImage: "xmark.octagon").font(.caption).foregroundStyle(.red)
            }
            if let r = item.record {
                if !r.flagged.isEmpty {
                    Label("\(r.flagged.count) of \(r.firstHits.count) sources are state-run, state-affiliated or government sites. Check these.", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption.weight(.semibold)).foregroundStyle(.orange)
                }
                ForEach(r.firstHits) { hit in HitRow(hit: hit, opinion: item.opinions[hit.url]) }
                if let second = r.secondSearch {
                    Divider()
                    SecondSearchHeader(second: second)
                    ForEach(r.secondHits) { hit in HitRow(hit: hit, opinion: item.opinions[hit.url]) }
                }
                DisclosureGroup("What the model was told", isExpanded: $showContext) {
                    Text(prettyJSON(r.contextForModel)).font(.caption2.monospaced()).textSelection(.enabled)
                }
                .font(.caption)
            }
        }
        .padding(12)
        .background(.gray.opacity(0.08), in: .rect(cornerRadius: 12))
    }

    func prettyJSON(_ s: String) -> String {
        guard let o = try? JSONSerialization.jsonObject(with: Data(s.utf8)),
              let d = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        else { return s }
        return String(decoding: d, as: UTF8.self)
    }
}

/// Why the second search ran and what it found.
struct SecondSearchHeader: View {
    let second: SecondSearch

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            switch second.outcome {
            case .added(let n):
                Label("Second search: \(n) more source\(n == 1 ? "" : "s"), listed outlets excluded", systemImage: "arrow.triangle.branch")
                    .font(.caption.weight(.semibold)).foregroundStyle(.blue)
                Text("The harness searched again because most results were state media or government sites. These are not on the source list. That doesn't make them verified.")
                    .font(.caption2).foregroundStyle(.secondary)
            case .noneFound:
                Label("Second search found nothing outside the listed outlets", systemImage: "arrow.triangle.branch")
                    .font(.caption.weight(.semibold)).foregroundStyle(.orange)
                Text("The harness searched again with the listed outlets excluded. Nothing new came back.")
                    .font(.caption2).foregroundStyle(.secondary)
            case .failed(let message):
                Label("Second search failed: \(message)", systemImage: "xmark.octagon")
                    .font(.caption).foregroundStyle(.red)
                Text("No sources outside the listed outlets were checked.")
                    .font(.caption2).foregroundStyle(.secondary)
            }
        }
    }
}

struct HitRow: View {
    let hit: SearchHit
    let opinion: SecondOpinion?
    /// Screenshot runs: `-demoExpand YES` opens every "Why flagged?" panel.
    @State private var expanded = UserDefaults.standard.bool(forKey: "demoExpand")

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(hit.host).font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                if let f = hit.flag {
                    Text(f.badge).font(.caption2.weight(.bold)).padding(.horizontal, 6).padding(.vertical, 2)
                        .background(.orange.opacity(0.2), in: .capsule).foregroundStyle(.orange)
                }
                Spacer()
                if let opinion { OpinionChip(opinion: opinion) }
            }
            Text(hit.title).font(.footnote).lineLimit(2)
            if let f = hit.flag {
                Button(expanded ? "Hide why" : "Why flagged?") { expanded.toggle() }.font(.caption)
                if expanded {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(f.outlet.outlet) — \(f.outlet.relation) (\(f.outlet.country)). \(f.outlet.owner)")
                        Text("Matched \(f.matchedDomain) on the harness's source list. This doesn't mean the result is false. It may give the official position, so compare it with independent sources.")
                        ForEach(f.outlet.sources, id: \.url) { s in
                            if let u = URL(string: s.url) { Link("Source: \(s.what)", destination: u) }
                        }
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .padding(8)
        .background(hit.flag != nil ? Color.orange.opacity(0.06) : Color.clear, in: .rect(cornerRadius: 8))
    }
}

struct OpinionChip: View {
    let opinion: SecondOpinion
    var body: some View {
        let pct = Int((opinion.officialLine * 100).rounded())
        Text("\(opinion.isMock ? "MOCK" : "JEV") official line \(pct)%")
            .font(.caption2.monospaced())
            .padding(.horizontal, 5).padding(.vertical, 2)
            .background((opinion.framing == "official_line" ? Color.red : Color.gray).opacity(0.15), in: .capsule)
    }
}

struct OpinionCard: View {
    let title: String
    let opinion: SecondOpinion
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: opinion.raisesConcern ? "exclamationmark.bubble.fill" : "checkmark.bubble")
                Text(title).font(.caption.weight(.semibold))
                Spacer()
                if opinion.isMock {
                    Text("MOCK").font(.caption2.weight(.black)).padding(.horizontal, 6).padding(.vertical, 2)
                        .background(.purple.opacity(0.2), in: .capsule)
                }
            }
            Text(opinion.headline).font(.subheadline.weight(.semibold))
            Grid(alignment: .leading, verticalSpacing: 2) {
                ForEach(opinion.framingProbabilities.sorted { $0.key < $1.key }, id: \.key) { k, v in
                    GridRow { Text(k.replacingOccurrences(of: "_", with: " ")); Text("\(Int((v * 100).rounded()))%") }
                }
                if let m = opinion.missingContext {
                    GridRow { Text("leaves out key context"); Text("\(Int((m * 100).rounded()))%") }
                }
                if let a = opinion.attributesStateSources {
                    GridRow { Text("names state sources"); Text("\(Int((a * 100).rounded()))%") }
                }
            }
            .font(.caption.monospaced())
            Text("\(opinion.classifier)\(opinion.model.map { " · \($0)" } ?? ""). A signal to check, not a fact-check.")
                .font(.caption2).foregroundStyle(.secondary)
        }
        .padding(10)
        .background((opinion.raisesConcern ? Color.red : Color.green).opacity(0.08), in: .rect(cornerRadius: 10))
    }
}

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
                        Text(list.purpose).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("Settings")
            .toolbar { Button("Done") { model.saveKeys(); dismiss() } }
        }
    }
}
