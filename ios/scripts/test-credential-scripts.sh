#!/usr/bin/env bash
# Tests for tester-key.sh and store-asc-key.sh with stubbed `curl` and
# `security` on PATH. No real keychain item and no network request is touched.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
t="$(mktemp -d)"; trap 'rm -rf "$t"' EXIT
mkdir "$t/bin"
fail=0
ok()   { echo "ok   $1"; }
bad()  { echo "FAIL $1"; fail=1; }
expect() { [[ "$2" == "$3" ]] && ok "$1" || bad "$1: want '$3' got '$2'"; }

# --- stubs -------------------------------------------------------------
# security: find-generic-password -> dummy token or stored item; -i -> store from stdin
cat > "$t/bin/security" <<STUB
#!/bin/bash
store="$t/keychain"
case "\$1" in
  -i) line="\$(cat)"; echo "\$line" > "$t/security-i-input"
      v="\${line##* -w }"; printf '%s' "\${v%%\$'\\n'}" > "\$store" ;;
  find-generic-password)
      case "\$*" in
        *afb-openrouter-mgmt-key*) echo "DUMMY-MGMT-TOKEN-XYZ" ;;
        *afb-asc-api-key*) cat "\$store" ;;
        *) exit 44 ;;
      esac ;;
  *) exit 45 ;;
esac
printf '%s\n' "\$@" >> "$t/security-argv"
STUB
# curl: record argv and stdin headers, answer like OpenRouter
cat > "$t/bin/curl" <<STUB
#!/bin/bash
printf '%s\n' "\$@" >> "$t/curl-argv"
cat >> "$t/curl-stdin"
url="\${@: -1}"; echo "\$url" >> "$t/curl-urls"
if [[ " \$* " == *" -X DELETE "* ]]; then printf '{}\n200'; else
printf '{"data":{"hash":"h123","name":"AI Freedom Guard tester: Jane","limit":2},"key":"sk-or-v1-dummy"}\n201'; fi
STUB
chmod +x "$t/bin/"*
export PATH="$t/bin:$PATH"

# --- tester-key.sh -----------------------------------------------------
out="$("$here/tester-key.sh" Jane 2 2027-01-31 2>&1)"; expect "create exits 0" "$?" 0
[[ "$out" == *"key:   sk-or-v1-dummy"* && "$out" == *"hash:  h123"* ]] && ok "create prints key and hash" || bad "create output: $out"
"$here/tester-key.sh" --revoke h123 >/dev/null 2>&1; expect "revoke exits 0" "$?" 0
expect "urls pinned to openrouter.ai" "$(sort -u "$t/curl-urls" | tr '\n' ' ')" "https://openrouter.ai/api/v1/keys https://openrouter.ai/api/v1/keys/h123 "
expect "token never in curl argv" "$(grep -c DUMMY-MGMT "$t/curl-argv")" 0
expect "token sent on stdin both times" "$(grep -c 'Authorization: Bearer DUMMY-MGMT-TOKEN-XYZ' "$t/curl-stdin")" 2
grep -q -- '"expires_at": "2027-01-31T23:59:59Z"' "$t/curl-argv" && ok "body has expires_at with seconds" || bad "body"
AFG_OPENROUTER_API=http://evil.example "$here/tester-key.sh" Jane >/dev/null 2>&1
expect "env cannot redirect the API" "$(grep -c evil "$t/curl-urls")" 0
for a in "--help" "--revoke" "--revoke bad/hash" "Jane abc" "Jane 2 31-01-2027"; do
  "$here/tester-key.sh" $a >/dev/null 2>&1; expect "rejects [$a]" "$?" 2
done

# --- store-asc-key.sh --------------------------------------------------
{ echo "-----BEGIN PRIVATE KEY-----"; head -c 120 /dev/urandom | base64; echo "-----END PRIVATE KEY-----"; } > "$t/AuthKey_T.p8"
: > "$t/security-argv"
AFG_ASC_KEYCHAIN_SERVICE=other "$here/store-asc-key.sh" "$t/AuthKey_T.p8" KEY1 ISS-1 TEAM1 >/dev/null 2>&1
expect "store exits 0" "$?" 0
grep -q -- "-s afb-asc-api-key " "$t/security-i-input" && ok "service pinned to afb-asc-api-key" || bad "service: $(cut -c1-80 "$t/security-i-input")"
expect "p8 not in security argv" "$(grep -c 'BEGIN PRIVATE' "$t/security-argv"; )" 0
[[ -f "$t/AuthKey_T.p8" ]] && ok "p8 left in place" || bad "p8 deleted"
python3 -I -c 'import base64,json,sys; d=json.loads(base64.b64decode(open(sys.argv[1]).read())); sys.exit(base64.b64decode(d["p8_base64"])!=open(sys.argv[2],"rb").read())' "$t/keychain" "$t/AuthKey_T.p8" \
  && ok "stored value decodes to the .p8" || bad "stored value"
for a in "$t/AuthKey_T.p8 'bad id' B C" "$t/missing.p8 A B C" "$t/AuthKey_T.p8 A B"; do
  eval "\"$here/store-asc-key.sh\" $a" >/dev/null 2>&1; expect "store rejects [${a#$t/}]" "$?" 2
done
exit $fail
