import Foundation

/// The second-opinion half of a search row, from counts only (no GuardKit types, so
/// `scripts/test-search-summary.sh` can check it with plain swiftc).
///
/// Aggregate wording ("mostly official line") is used only once the classifier has
/// read every result. Until then the row says how many it has read, so one early
/// score can't stand in for all eight.
enum SearchOpinionSummary {
    /// - Parameters:
    ///   - name: "JEV" or "MOCK".
    ///   - reviewed: results with a second opinion so far.
    ///   - official: of those, how many read as the official line.
    ///   - total: results in the search.
    static func text(name: String, reviewed: Int, official: Int, total: Int) -> String? {
        guard total > 0, reviewed > 0 else { return nil }
        let reviewed = min(reviewed, total), official = min(official, reviewed)
        if reviewed < total {
            let read = "\(name) read \(reviewed) of \(total)"
            if official == 0 { return "\(read): no official-line signal" }
            return "\(read): \(official) official line"
        }
        if official == 0 { return "\(name): no official-line signal" }
        if official * 2 > total { return "\(name): mostly official line" }
        return "\(name): \(official) of \(total) read as official line"
    }
}
