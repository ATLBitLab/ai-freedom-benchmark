#!/usr/bin/env bash
# Create or revoke a capped OpenRouter key for one TestFlight tester.
#
#   ios/scripts/tester-key.sh "Jane Doe" [limit_usd=2] [expires=YYYY-MM-DD]
#   ios/scripts/tester-key.sh --revoke <hash>
#
# Needs an OpenRouter *management* key in keychain item afb-openrouter-mgmt-key
# (openrouter.ai/settings/management-keys). The management key is passed to
# curl on stdin (`-H @-`), never as a command-line argument. A created key is
# printed once; OpenRouter never shows it again. Send it to the tester privately.
# API: https://openrouter.ai/docs/api/api-reference/api-keys/create-a-new-api-key.md
set -euo pipefail

API="https://openrouter.ai/api/v1"  # pinned: the management key must only ever go here
usage() { echo 'usage: tester-key.sh "<tester name>" [limit_usd] [expires YYYY-MM-DD] | --revoke <hash>' >&2; }

mode=create
case "${1:-}" in
  --revoke)
    [[ $# -eq 2 && "$2" =~ ^[A-Za-z0-9]+$ ]] || { usage; exit 2; }
    mode=revoke; hash="$2" ;;
  ""|-*) usage; exit 2 ;;
  *)
    [[ $# -ge 1 && $# -le 3 ]] || { usage; exit 2; }
    name="$1"; limit="${2:-2}"; expires="${3:-}"
    [[ "$limit" =~ ^[0-9]+(\.[0-9]+)?$ ]] || { echo "limit must be a number of USD" >&2; exit 2; }
    [[ -z "$expires" || "$expires" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "expires must be YYYY-MM-DD" >&2; exit 2; }
    ;;
esac

mgmt="$(security find-generic-password -s afb-openrouter-mgmt-key -w 2>/dev/null)" || {
  echo "missing keychain item afb-openrouter-mgmt-key" >&2; exit 1; }
[[ -n "$mgmt" ]] || { echo "afb-openrouter-mgmt-key is empty" >&2; exit 1; }

# printf is a shell builtin, so the token only travels through the pipe.
auth_curl() { printf 'Authorization: Bearer %s\n' "$mgmt" | curl -sS -H @- "$@"; }

if [[ $mode == revoke ]]; then
  resp="$(auth_curl -w '\n%{http_code}' -X DELETE "$API/keys/$hash")"
  code="${resp##*$'\n'}"
  [[ "$code" == "200" || "$code" == "204" ]] || { echo "OpenRouter returned HTTP $code: ${resp%$'\n'*}" >&2; exit 1; }
  echo "revoked $hash"
  exit 0
fi

body="$(NAME="AI Freedom Guard tester: $name" LIMIT="$limit" EXPIRES="$expires" python3 -I -c '
import json, os
b = {"name": os.environ["NAME"], "limit": float(os.environ["LIMIT"]), "limit_reset": None}
if os.environ["EXPIRES"]:
    b["expires_at"] = os.environ["EXPIRES"] + "T23:59:59Z"  # API needs seconds
print(json.dumps(b))')"

resp="$(auth_curl -w '\n%{http_code}' -H 'Content-Type: application/json' -d "$body" "$API/keys")"
code="${resp##*$'\n'}"
json="${resp%$'\n'*}"
if [[ "$code" != "200" && "$code" != "201" ]]; then
  echo "OpenRouter returned HTTP $code: $json" >&2; exit 1
fi
printf '%s' "$json" | python3 -I -c '
import json, sys
r = json.load(sys.stdin)
d = r["data"]
print("name:  " + d["name"])
print("hash:  " + d["hash"] + "   (revoke: ios/scripts/tester-key.sh --revoke <hash>)")
print("limit: $" + str(d["limit"]))
print("key:   " + r["key"])'
