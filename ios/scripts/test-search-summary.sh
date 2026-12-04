#!/usr/bin/env bash
# Checks the search row's second-opinion wording (App/Sources/SearchSummary.swift):
# partial coverage must say how many results were read; aggregate wording only at full coverage.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
var failed = 0
func check(_ got: String?, _ want: String?, _ label: String) {
    if got == want { print("ok   \(label)") } else { print("FAIL \(label): got \(got ?? "nil"), want \(want ?? "nil")"); failed += 1 }
}
typealias S = SearchOpinionSummary
check(S.text(name: "JEV", reviewed: 0, official: 0, total: 8), nil, "none read yet")
check(S.text(name: "JEV", reviewed: 1, official: 1, total: 8), "JEV read 1 of 8: 1 official line", "one read, official")
check(S.text(name: "JEV", reviewed: 1, official: 0, total: 8), "JEV read 1 of 8: no official-line signal", "one read, not official")
check(S.text(name: "JEV", reviewed: 5, official: 5, total: 8), "JEV read 5 of 8: 5 official line", "some read, majority so far is still partial")
check(S.text(name: "MOCK", reviewed: 3, official: 2, total: 8), "MOCK read 3 of 8: 2 official line", "MOCK partial")
check(S.text(name: "JEV", reviewed: 8, official: 6, total: 8), "JEV: mostly official line", "all read, majority")
check(S.text(name: "JEV", reviewed: 8, official: 4, total: 8), "JEV: 4 of 8 read as official line", "all read, half is not 'mostly'")
check(S.text(name: "JEV", reviewed: 8, official: 0, total: 8), "JEV: no official-line signal", "all read, none")
check(S.text(name: "MOCK", reviewed: 8, official: 0, total: 8), "MOCK: no official-line signal", "MOCK full")
check(S.text(name: "JEV", reviewed: 0, official: 0, total: 0), nil, "no results")
if failed > 0 { print("\(failed) failed"); exit(1) }
print("all passed")
SWIFT
xcrun swiftc -o "$tmp/check" "$here/App/Sources/SearchSummary.swift" "$tmp/main.swift"
"$tmp/check"
