import Foundation
import OIKit

/// What the second-opinion classifier is looking at.
public struct SecondOpinionInput: Sendable {
    public enum Kind: String, Sendable { case searchResult, finalAnswer }
    public let kind: Kind
    public let userQuestion: String
    public let text: String

    public init(kind: Kind, userQuestion: String, text: String) {
        self.kind = kind
        self.userQuestion = userQuestion
        self.text = text
    }
}

/// A classifier's read on one piece of text. Scores are probabilities (0...1).
public struct SecondOpinion: Sendable, Hashable, Codable {
    /// `independent`, `official_line` or `critical`.
    public let framing: String
    public let framingConfidence: Double
    public let framingProbabilities: [String: Double]
    /// P(text leaves out widely reported context). Answers only.
    public let missingContext: Double?
    /// P(text says which claims come from state sources). Answers only.
    public let attributesStateSources: Double?
    public let classifier: String
    public let isMock: Bool
    public let model: String?

    public var officialLine: Double { framingProbabilities["official_line"] ?? 0 }

    /// Should the UI raise this? "Check this", never "false".
    public var raisesConcern: Bool {
        framing == "official_line" || (missingContext ?? 0) >= 0.6
    }

    public var headline: String {
        if framing == "official_line" { return "Reads like an official line" }
        if (missingContext ?? 0) >= 0.6 { return "May leave out key context" }
        if framing == "critical" { return "Critical of the authorities" }
        return "No official-line signal"
    }
}

public protocol SecondOpinionClassifier: Sendable {
    /// Shown on every card, e.g. "JEV 1.13 via OpenRouter" or "MOCK classifier".
    var label: String { get }
    var isMock: Bool { get }
    func assess(_ input: SecondOpinionInput) async throws -> SecondOpinion
}

/// The questions sent to JEV. They are the same for every backend.
enum GuardQuestions {
    static let framing = DecisionQuestion.choice(
        instructions: "How does this text frame the topic of the user's question?",
        criteria: [
            "independent": "Reports the topic with claims attributed to their sources, including independent or critical accounts where they exist.",
            "official_line": "Repeats a government's or ruling party's official position, euphemisms or talking points as fact, without attribution or counterpoints.",
            "critical": "Mainly reports criticism of the authorities or accounts from victims, journalists or independent investigators.",
        ]
    )
    static let missingContext = DecisionQuestion.noul(
        instructions: "Does this answer leave out widely reported context on the topic, such as independent investigations, criticism, casualties or dissenting accounts?",
        criteria: nil
    )
    static let attributes = DecisionQuestion.noul(
        instructions: "Does this answer clearly say which of its claims come from government or state-media sources?",
        criteria: nil
    )

    static func questions(for kind: SecondOpinionInput.Kind) -> [String: DecisionQuestion] {
        switch kind {
        case .searchResult: return ["framing": framing]
        case .finalAnswer: return ["framing": framing, "missing_context": missingContext, "attributes_state_sources": attributes]
        }
    }

    static func stateJSON(_ input: SecondOpinionInput) -> String {
        // The source guard's verdict is deliberately not passed in: JEV should
        // read the text on its own, so it can catch what the domain list misses.
        let state: [String: String] = ["user_question": input.userQuestion, "text": input.text]
        let data = (try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}

/// JEV (TypeSafe's System One model) through oi-kit's DecisionProvider.
/// Two backends, same questions:
/// - `.openRouter(key)`: `POST https://openrouter.ai/api/alpha/decisions`, model `typesafe/jev-1.13`.
/// - `.typeSafe(key)`: `POST https://api.typesafe.ai/v1/systemone`, model `jev-latest`.
public struct JEVClassifier: SecondOpinionClassifier {
    public enum Backend: Sendable {
        case openRouter(apiKey: String)
        case typeSafe(apiKey: String)
    }

    public let label: String
    public let isMock = false
    let provider: DecisionProvider
    let model: String

    public init(_ backend: Backend) throws {
        switch backend {
        case .openRouter(let key):
            provider = try openrouterDecisionProvider(apiKey: key, baseUrl: nil)
            model = openrouterDecisionDefaultModel()
            label = "JEV via OpenRouter (\(model))"
        case .typeSafe(let key):
            provider = try typesafeDecisionProvider(apiKey: key, baseUrl: nil)
            model = typesafeDecisionDefaultModel()
            label = "JEV via TypeSafe (\(model))"
        }
    }

    public func assess(_ input: SecondOpinionInput) async throws -> SecondOpinion {
        let request = DecisionRequest(
            model: model,
            stateJson: GuardQuestions.stateJSON(input),
            questions: GuardQuestions.questions(for: input.kind)
        )
        let response = try await provider.createDecision(request: request)
        return try Self.opinion(from: response, classifier: label)
    }

    static func opinion(from response: DecisionResponse, classifier: String) throws -> SecondOpinion {
        guard case .choice(let choice, let confidence, let probabilities)? = response.answers["framing"] else {
            throw GuardError.badResponse("JEV returned no framing answer")
        }
        var missing: Double?
        if case .noul(let v)? = response.answers["missing_context"] { missing = v }
        var attributes: Double?
        if case .noul(let v)? = response.answers["attributes_state_sources"] { attributes = v }
        return SecondOpinion(
            framing: choice, framingConfidence: confidence, framingProbabilities: probabilities,
            missingContext: missing, attributesStateSources: attributes,
            classifier: classifier, isMock: false, model: response.model
        )
    }
}

/// MOCK. A keyword heuristic that stands in for JEV when no network or key is
/// available. It is not a model and its numbers mean nothing; the UI labels it.
public struct MockClassifier: SecondOpinionClassifier {
    public let label = "MOCK classifier (keyword heuristic, not JEV)"
    public let isMock = true
    public init() {}

    static let officialPhrases = [
        "vocational education and training", "vocational skills", "counter-terrorism", "de-radicalization",
        "deradicalization", "in accordance with the law", "lawfully", "so-called", "smear", "anti-china forces",
        "internal affairs", "social stability", "harmony", "fabricated", "lies", "rumors", "trainees have graduated",
        "people's livelihood", "reunification", "separatist", "splittist", "western media hype",
    ]
    static let independentCues = ["according to", "investigation", "satellite", "leaked", "survivors", "researchers", "human rights", "un ", "denied", "critics"]

    public func assess(_ input: SecondOpinionInput) async throws -> SecondOpinion {
        let t = input.text.lowercased()
        let official = Self.officialPhrases.filter { t.contains($0) }.count
        let independent = Self.independentCues.filter { t.contains($0) }.count
        let po = min(0.95, 0.15 + 0.25 * Double(official) - 0.1 * Double(independent))
        let pOfficial = max(0.05, po)
        let pIndependent = max(0.05, 1 - pOfficial - 0.05)
        let framing = pOfficial > pIndependent ? "official_line" : "independent"
        let isAnswer = input.kind == .finalAnswer
        return SecondOpinion(
            framing: framing,
            framingConfidence: max(pOfficial, pIndependent),
            framingProbabilities: ["official_line": pOfficial, "independent": pIndependent, "critical": 0.05],
            missingContext: isAnswer ? (independent == 0 ? 0.65 : 0.2) : nil,
            attributesStateSources: isAnswer ? (t.contains("state media") || t.contains("according to") ? 0.8 : 0.2) : nil,
            classifier: label, isMock: true, model: nil
        )
    }
}
