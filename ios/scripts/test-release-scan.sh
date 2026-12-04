#!/usr/bin/env bash
# Tests for release-scan.sh: match, clean miss, scan errors, and a large
# binary where the marker comes early (the old pipe passed that one).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
t="$(mktemp -d)"; trap 'rm -rf "$t"' EXIT
fail=0
check() { # name expected_rc args...
  local name="$1" want="$2"; shift 2
  "$here/release-scan.sh" "$@" >/dev/null 2>&1; local got=$?
  if [[ $got == "$want" ]]; then echo "ok   $name ($got)"; else echo "FAIL $name: want $want got $got"; fail=1; fi
}
printf 'hello world\nAFB_TYPESAFE_KEY\nmore text here\n' > "$t/match"
printf 'hello world\nAFB_OPENROUTER_KEY\nmore text here\n' > "$t/clean"
{ printf 'AFB_TYPESAFE_KEY\n'; for i in $(seq 1 200000); do printf 'filler-string-number-%d\n' "$i"; done; } > "$t/big-match"
: > "$t/empty"
printf 'x' > "$t/unreadable"; chmod 000 "$t/unreadable"
check "marker found"               1 "$t/match"
check "marker found early in big"  1 "$t/big-match"
check "clean miss"                 0 "$t/clean"
AFG_PRELOAD_MARKER=nothing-here check "env cannot change marker" 1 "$t/match"
check "missing file"               2 "$t/nope"
check "unreadable file"            2 "$t/unreadable"
check "no strings (empty)"         2 "$t/empty"
check "no argument"                2
check "two arguments"              2 "$t/clean" "$t/clean"
# strings itself failing
mkdir -p "$t/bin"; printf '#!/bin/sh\nexit 3\n' > "$t/bin/strings"; chmod +x "$t/bin/strings"
PATH="$t/bin:$PATH" check "strings fails"   2 "$t/clean"
chmod 600 "$t/unreadable"
exit $fail
