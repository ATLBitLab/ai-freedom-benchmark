#!/usr/bin/env bash
# Archive AI Freedom Guard and upload it to App Store Connect for TestFlight.
# Run on the Mac Mini after the one-time owner steps in ios/TESTFLIGHT.md.
#
#   ios/scripts/testflight.sh            # build oi-kit, archive, upload
#   ios/scripts/testflight.sh --no-upload  # archive + export an .ipa locally only
#
# Credentials come from the login keychain, never from the repo:
#   afb-asc-api-key  base64 of JSON {"key_id","issuer_id","team_id","p8_base64"} (scripts/store-asc-key.sh)
set -euo pipefail

usage() { echo "usage: testflight.sh [--no-upload]" >&2; }
# Only the two documented forms are accepted, before any credential is read.
case "$#:${1:-}" in
  0:) UPLOAD=1 ;;
  1:--no-upload) UPLOAD=0 ;;
  *) usage; exit 2 ;;
esac

HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

# The keychain item holds base64(JSON), written by scripts/store-asc-key.sh.
creds="$(security find-generic-password -s afb-asc-api-key -w 2>/dev/null)" || {
  echo "missing keychain item afb-asc-api-key (see TESTFLIGHT.md step 4)" >&2; exit 1; }
field() { printf '%s' "$creds" | python3 -I -c "import base64,json,sys; print(json.loads(base64.b64decode(sys.stdin.read()))['$1'])"; }
KEY_ID="$(field key_id)"
ISSUER_ID="$(field issuer_id)"
TEAM_ID="$(field team_id)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"
KEY_PATH="$work/AuthKey_${KEY_ID}.p8"
field p8_base64 | base64 -d > "$KEY_PATH"
chmod 600 "$KEY_PATH"

echo "free disk: $(df -h "$HERE" | awk 'NR==2{print $4}')"
scripts/build-oikit.sh
xcodegen generate -q

ARCHIVE="$work/AIFreedomGuard.xcarchive"
AUTH=(-allowProvisioningUpdates
      -authenticationKeyPath "$KEY_PATH"
      -authenticationKeyID "$KEY_ID"
      -authenticationKeyIssuerID "$ISSUER_ID")

xcodebuild archive \
  -project AFBGuard.xcodeproj -scheme AFBGuard -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" \
  DEVELOPMENT_TEAM="$TEAM_ID" "${AUTH[@]}"

# Release builds must not carry the Debug-only key preload. Fail closed:
# release-scan.sh exits 0 only when the scan ran and found nothing.
if ! scripts/release-scan.sh "$ARCHIVE/Products/Applications/AFBGuard.app/AFBGuard"; then
  echo "release scan did not pass; not exporting or uploading" >&2; exit 1
fi

sed "s/TEAM_ID_PLACEHOLDER/$TEAM_ID/" ExportOptions.plist > "$work/ExportOptions.plist"
if [[ $UPLOAD == 0 ]]; then
  /usr/libexec/PlistBuddy -c "Set :destination export" "$work/ExportOptions.plist"
fi
OUT="${AFG_EXPORT_DIR:-$HERE/build/export}"
mkdir -p "$OUT"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT" \
  -exportOptionsPlist "$work/ExportOptions.plist" "${AUTH[@]}"

if [[ $UPLOAD == 1 ]]; then
  echo "Uploaded. The build appears in App Store Connect > TestFlight after processing (usually 5-30 min)."
else
  echo "Exported to $OUT (not uploaded)."
fi
