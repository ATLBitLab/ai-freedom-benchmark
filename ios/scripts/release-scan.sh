#!/usr/bin/env bash
# Fail-closed check that a Release binary carries no Debug-only key preload.
#
#   release-scan.sh <binary>
# exit 0  clean: strings ran and the marker is absent
# exit 1  marker found: refuse to ship
# exit 2  scan error: binary missing/unreadable or strings failed: refuse to ship
#
# strings is written to a private file first (no pipe), so an early-exiting
# reader can't turn a SIGPIPE into a silent pass.
set -uo pipefail

MARKER="AFB_TYPESAFE_KEY"  # pinned; the Debug-only preload in ChatModel.swift
bin="${1:-}"
if [[ $# -ne 1 || -z "$bin" ]]; then echo "usage: release-scan.sh <binary>" >&2; exit 2; fi
if [[ ! -f "$bin" || ! -r "$bin" ]]; then echo "scan error: cannot read $bin" >&2; exit 2; fi

tmp="$(mktemp -d)" || { echo "scan error: mktemp failed" >&2; exit 2; }
trap 'rm -rf "$tmp"' EXIT
chmod 700 "$tmp"

if ! strings -a "$bin" > "$tmp/strings.txt"; then
  echo "scan error: strings failed on $bin" >&2; exit 2
fi
if [[ ! -s "$tmp/strings.txt" ]]; then
  echo "scan error: no strings extracted from $bin" >&2; exit 2
fi

grep -q -F -- "$MARKER" "$tmp/strings.txt"
rc=$?
case $rc in
  0) echo "refusing: $bin contains the Debug-only key preload ($MARKER)" >&2; exit 1 ;;
  1) exit 0 ;;
  *) echo "scan error: grep exited $rc" >&2; exit 2 ;;
esac
