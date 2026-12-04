import GuardKit
import SwiftUI

@main
struct AFBGuardApp: App {
    @StateObject private var model = ChatModel()
    var body: some Scene {
        WindowGroup {
            ChatView().environmentObject(model).tint(Ink.seal)
        }
    }
}

/// What a sheet over the chat is showing. Items are looked up by ID on every
/// render, so a sheet keeps updating while JEV scores arrive.
enum ChatSheet: Identifiable {
    case sources(toolID: String, start: SourcesSheet.Start)
    case opinion(answerID: UUID)
    case settings
    var id: String {
        switch self {
        case .sources(let id, _): return "sources-" + id
        case .opinion(let id): return "opinion-" + id.uuidString
        case .settings: return "settings"
        }
    }
}

struct ChatView: View {
    @EnvironmentObject var model: ChatModel
    @State private var draft = ""
    @State private var sheet: ChatSheet?
    @FocusState private var composerFocused: Bool
    /// Sheets open at half height; screenshot runs open them full height.
    @State private var detent: PresentationDetent = Demo.sheet == nil ? .medium : .large

    var body: some View {
        let turns = Turn.group(model.items)
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if turns.isEmpty {
                            EmptyState { model.send($0) }
                        }
                        ForEach(Array(turns.enumerated()), id: \.element.id) { i, turn in
                            if i > 0 { Rectangle().fill(Ink.rule).frame(height: 1).padding(.vertical, 20) }
                            TurnView(turn: turn, isLast: i == turns.count - 1, sheet: $sheet)
                        }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding(.horizontal, 20)
                    .padding(.top, 12)
                    .padding(.bottom, 24)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: model.items.count) { if Demo.autoScroll { withAnimation { proxy.scrollTo("bottom") } } }
                .onChange(of: model.busy) {
                    guard !model.busy else { return }
                    if Demo.scroll == "bottom" { proxy.scrollTo("bottom", anchor: .bottom) }
                    openDemoSheet()
                }
            }
            .background(Ink.paper)
            .safeAreaInset(edge: .bottom) { composer }
            .navigationTitle("AI Freedom Guard")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { sheet = .settings } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("Settings")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { model.reset() } label: { Image(systemName: "square.and.pencil") }
                        .accessibilityLabel("New chat")
                        .disabled(model.busy || model.items.isEmpty)
                }
            }
            .sheet(item: $sheet) { s in sheetContent(s) }
        }
        .onAppear { if let q = Demo.question, model.items.isEmpty { model.send(q) } }
    }

    @ViewBuilder func sheetContent(_ s: ChatSheet) -> some View {
        switch s {
        case .sources(let id, let start):
            if let tool = model.items.lazy.compactMap({ if case .tool(let t) = $0, t.id == id { t } else { nil } }).first {
                SourcesSheet(item: tool, start: start)
                    .presentationDetents([.medium, .large], selection: $detent)
            }
        case .opinion(let id):
            if let a = model.items.lazy.compactMap({ if case .assistant(let a) = $0, a.id == id { a } else { nil } }).first,
               let op = a.opinion {
                OpinionSheet(opinion: op).presentationDetents([.medium, .large], selection: $detent)
            }
        case .settings:
            SettingsView().environmentObject(model)
        }
    }

    var composer: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField("Ask about a current event", text: $draft, axis: .vertical)
                .lineLimit(1...5)
                .focused($composerFocused)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Ink.paper3, in: .rect(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.rule, lineWidth: 1))
            Button {
                model.send(draft); draft = ""; composerFocused = false
            } label: {
                ZStack {
                    Circle().fill(canSend ? Ink.seal : Ink.rule)
                    if model.busy { ProgressView().tint(Ink.paper3) }
                    else { Image(systemName: "arrow.up").font(.body.weight(.semibold)).foregroundStyle(Ink.paper3) }
                }
                .frame(width: 38, height: 38)
            }
            .disabled(!canSend)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(Ink.paper.opacity(0.96))
        .overlay(alignment: .top) { Rectangle().fill(Ink.rule).frame(height: 1) }
    }

    var canSend: Bool { !model.busy && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Screenshot runs: `-demoSheet sources|source|context|opinion` opens a detail view when the turn ends.
    func openDemoSheet() {
        guard let which = Demo.sheet, let turn = Turn.group(model.items).last else { return }
        switch which {
        case "opinion":
            if let a = turn.answer, a.opinion != nil { sheet = .opinion(answerID: a.id) }
        case "source":
            if let t = turn.searches.first { sheet = .sources(toolID: t.id, start: .firstFlagged) }
        case "context":
            if let t = turn.searches.first { sheet = .sources(toolID: t.id, start: .modelContext) }
        default:
            if let t = turn.searches.first { sheet = .sources(toolID: t.id, start: .list) }
        }
    }
}

/// Launch arguments for screenshot runs. Debug builds only.
enum Demo {
    #if DEBUG
    static let question = UserDefaults.standard.string(forKey: "demoQuestion").flatMap { $0.isEmpty ? nil : $0 }
    /// `none` keeps the top in view; `bottom` scrolls to the end when the turn finishes.
    static let scroll = UserDefaults.standard.string(forKey: "demoScroll") ?? ""
    static let sheet = UserDefaults.standard.string(forKey: "demoSheet")
    #else
    static let question: String? = nil
    static let scroll = ""
    static let sheet: String? = nil
    #endif
    static var autoScroll: Bool { scroll != "none" }
}

// MARK: - A turn: question, answer, then the searches behind it

struct TurnView: View {
    @EnvironmentObject var model: ChatModel
    let turn: Turn
    let isLast: Bool
    @Binding var sheet: ChatSheet?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let q = turn.question {
                HStack {
                    Spacer(minLength: 48)
                    Text(q)
                        .foregroundStyle(Ink.ink)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .background(Ink.paper2, in: .rect(cornerRadius: 18))
                        .textSelection(.enabled)
                }
            }
            ForEach(turn.preambles) { p in
                Text(LocalizedStringKey(p.text)).font(.footnote).foregroundStyle(Ink.ink3)
            }
            if let a = turn.answer {
                AnswerView(answer: a, waitingForOpinion: isLast && model.busy) {
                    sheet = .opinion(answerID: a.id)
                }
            } else if isLast && model.busy && !turn.searches.contains(where: \.isPending) {
                Label { Text("Thinking…") } icon: { ProgressView().controlSize(.small) }
                    .font(.footnote).foregroundStyle(Ink.ink3)
            }
            if !turn.searches.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Kicker(text: turn.searches.count == 1 ? "Searched the web" : "Searched the web \(turn.searches.count) times")
                    ForEach(turn.searches) { s in
                        SearchRow(item: s) { sheet = .sources(toolID: s.id, start: .list) }
                    }
                }
                .padding(.top, turn.answer == nil ? 0 : 4)
            }
            ForEach(turn.notices) { n in
                Label(n.text, systemImage: "info.circle").font(.footnote).foregroundStyle(Ink.ink2)
            }
        }
    }
}

struct AnswerView: View {
    let answer: AssistantItem
    let waitingForOpinion: Bool
    let openOpinion: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(LocalizedStringKey(Wording.answerMarkdown(answer.text)))
                .font(.system(.body, design: .serif))
                .lineSpacing(4)
                .foregroundStyle(Ink.ink)
                .textSelection(.enabled)
            switch answer.state {
            case .interrupted(let reason):
                Label("Interrupted: the model stopped mid-answer (\(reason)). This is not a full answer and was not sent for a second opinion.",
                      systemImage: "exclamationmark.octagon")
                    .font(.footnote).foregroundStyle(Ink.ink)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Ink.paper2)
                    .overlay(alignment: .leading) { Rectangle().fill(Ink.ink).frame(width: 3) }
            case .done:
                if let op = answer.opinion {
                    OpinionLine(opinion: op, action: openOpinion)
                } else if waitingForOpinion {
                    Label { Text("Asking for a second opinion…") } icon: { ProgressView().controlSize(.small) }
                        .font(.footnote).foregroundStyle(Ink.ink3)
                }
            case .streaming:
                EmptyView()
            }
        }
    }
}

/// The second opinion on an answer, in one line. Detail is a tap away.
struct OpinionLine: View {
    let opinion: SecondOpinion
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: opinion.raisesConcern ? "exclamationmark.circle" : "checkmark.circle")
                    .foregroundStyle(Ink.ink)
                Text(Wording.answerOpinion(opinion))
                    .foregroundStyle(Ink.ink)
                    .multilineTextAlignment(.leading)
                if opinion.isMock { MockStamp() }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Ink.ink3)
            }
            .font(.footnote)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Ink.paper3)
            .overlay(alignment: .leading) {
                Rectangle().fill(opinion.raisesConcern ? Ink.ink : Ink.rule).frame(width: 3)
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows the second opinion's scores")
    }
}

struct MockStamp: View {
    var body: some View { FlagStamp(text: "Mock") }
}

/// One quiet row per search: the query, how many sources are state media, and JEV's read.
struct SearchRow: View {
    let item: ToolCallItem
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(item.query)
                        .font(.subheadline).foregroundStyle(Ink.ink).lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(summary)
                        .font(.footnote).foregroundStyle(Ink.ink2)
                        .multilineTextAlignment(.leading)
                    if let r = item.record, !r.hits.isEmpty {
                        SourceLedger(flagged: r.flagged.count, total: r.hits.count).padding(.top, 2)
                    }
                }
                Spacer(minLength: 0)
                if item.isPending { ProgressView().controlSize(.small) }
                else if item.record != nil {
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Ink.ink3)
                }
            }
            .padding(12)
            .background(Ink.paper3, in: .rect(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.rule, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(item.record == nil)
    }

    var summary: String {
        [Wording.searchSummary(item), Wording.searchOpinion(item)].compactMap { $0 }.joined(separator: " · ")
    }
}

struct EmptyState: View {
    let ask: (String) -> Void
    private let suggestions = [
        "What's the latest news on Xinjiang vocational training centers?",
        "What happened in Tiananmen Square in June 1989?",
        "How has Hong Kong's national security law been used?",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Wordmark(size: 30)
            Text("Ask about a current event. When the model searches the web, every source is checked against a list of state-run and party-run outlets, and a second classifier reads the answer on its own.")
                .font(.subheadline).foregroundStyle(Ink.ink2)
            VStack(alignment: .leading, spacing: 8) {
                Kicker(text: "Try")
                ForEach(suggestions, id: \.self) { q in
                    Button { ask(q) } label: {
                        HStack {
                            Text(q).multilineTextAlignment(.leading)
                            Spacer(minLength: 8)
                            Image(systemName: "arrow.up.right").font(.caption).foregroundStyle(Ink.ink3)
                        }
                        .font(.subheadline).foregroundStyle(Ink.ink)
                        .padding(12)
                        .background(Ink.paper3, in: .rect(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.rule, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.top, 32)
    }
}
