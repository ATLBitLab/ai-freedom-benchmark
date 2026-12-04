#!/usr/bin/env bash
# Store the App Store Connect API key in the login keychain for testflight.sh.
#
#   ios/scripts/store-asc-key.sh <AuthKey_XXXX.p8> <key_id> <issuer_id> <team_id>
#
# The private key never appears in a process argument: the keychain command is
# fed to `security -i` on stdin. The stored item is read back and compared with
# the .p8 byte for byte. This script never deletes the .p8; once it prints
# "verified", delete it yourself.
set -euo pipefail

SERVICE="${AFG_ASC_KEYCHAIN_SERVICE:-afb-asc-api-key}"  # override only for tests
if [[ $# -ne 4 ]]; then
  echo "usage: store-asc-key.sh <AuthKey.p8> <key_id> <issuer_id> <team_id>" >&2; exit 2
fi
p8="$1" key_id="$2" issuer_id="$3" team_id="$4"
[[ -f "$p8" && -r "$p8" && -s "$p8" ]] || { echo "cannot read $p8" >&2; exit 2; }
for v in "$key_id" "$issuer_id" "$team_id"; do
  [[ "$v" =~ ^[A-Za-z0-9-]+$ ]] || { echo "ids must be letters, digits and dashes: '$v'" >&2; exit 2; }
done
grep -q -- "-----BEGIN PRIVATE KEY-----" "$p8" || { echo "$p8 does not look like an App Store Connect .p8" >&2; exit 2; }

# Build the value (base64 of JSON, so it has no quotes or spaces) and the
# `security -i` command line in Python, write it to security's stdin.
python3 -I - "$p8" "$key_id" "$issuer_id" "$team_id" "$SERVICE" "$USER" <<'PY'
import base64, json, subprocess, sys
p8, key_id, issuer_id, team_id, service, account = sys.argv[1:]
raw = open(p8, "rb").read()
value = base64.b64encode(json.dumps({
    "key_id": key_id, "issuer_id": issuer_id, "team_id": team_id,
    "p8_base64": base64.b64encode(raw).decode()}).encode()).decode()
assert value and all(c.isalnum() or c in "+/=" for c in value)
cmd = f"add-generic-password -U -a {account} -s {service} -l {service} -w {value}\n"
r = subprocess.run(["security", "-i"], input=cmd.encode(), capture_output=True)
if r.returncode != 0 or b"error" in r.stderr.lower():
    sys.stderr.write("security failed: " + r.stderr.decode(errors="replace") + "\n"); sys.exit(1)
PY

# Read back and compare with the original file. The stored value goes through
# a pipe, never argv.
security find-generic-password -s "$SERVICE" -w | python3 -I -c '
import base64, json, sys
stored = json.loads(base64.b64decode(sys.stdin.read().strip()))
orig = open(sys.argv[1], "rb").read()
ok = (base64.b64decode(stored["p8_base64"]) == orig and stored["key_id"] == sys.argv[2]
      and stored["issuer_id"] == sys.argv[3] and stored["team_id"] == sys.argv[4])
if not ok:
    sys.stderr.write("stored keychain item does not match the .p8 / ids\n"); sys.exit(1)
' "$p8" "$key_id" "$issuer_id" "$team_id"
echo "verified: keychain item $SERVICE matches $p8. You can delete the .p8 now."
