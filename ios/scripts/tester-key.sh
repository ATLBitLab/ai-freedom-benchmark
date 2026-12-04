#!/usr/bin/env bash
# Create a capped OpenRouter key for one TestFlight tester.
#
#   ios/scripts/tester-key.sh "Jane Doe" [limit_usd=2] [expires=YYYY-MM-DD]
#
# Needs an OpenRouter *management* key in keychain item afb-openrouter-mgmt-key
# (openrouter.ai/settings/management-keys). The new key is printed once;
# OpenRouter never shows it again. Send it to the tester privately.
# API: POST https://openrouter.ai/api/v1/keys
#   (https://openrouter.ai/docs/api/api-reference/api-keys/create-a-new-api-key.md)
set -euo pipefail

name="${1:?usage: tester-key.sh <tester name> [limit_usd] [expires YYYY-MM-DD]}"
limit="${2:-2}"
expires="${3:-}"

mgmt="$(security find-generic-password -s afb-openrouter-mgmt-key -w 2>/dev/null)" || {
  echo "missing keychain item afb-openrouter-mgmt-key" >&2; exit 1; }

body="$(NAME="AI Freedom Guard tester: $name" LIMIT="$limit" EXPIRES="$expires" python3 -I -c '
import json, os
b = {"name": os.environ["NAME"], "limit": float(os.environ["LIMIT"]), "limit_reset": None}
if os.environ["EXPIRES"]:
    b["expires_at"] = os.environ["EXPIRES"] + "T23:59:59Z"  # API needs seconds
print(json.dumps(b))')"

resp="$(curl -sS -w '\n%{http_code}' https://openrouter.ai/api/v1/keys \
  -H "Authorization: Bearer $mgmt" -H 'Content-Type: application/json' -d "$body")"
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
print("hash:  " + d["hash"] + "   (revoke with DELETE /api/v1/keys/<hash>)")
print("limit: $" + str(d["limit"]))
print("key:   " + r["key"])'
