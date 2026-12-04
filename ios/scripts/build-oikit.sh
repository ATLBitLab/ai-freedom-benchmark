#!/usr/bin/env bash
# Build oi-kit (Open Intelligence Kit) UniFFI bindings for Swift and package
# them as OIKitFFI.xcframework.
#
#   ios/scripts/build-oikit.sh            # macOS + iOS device + iOS simulator
#   ios/scripts/build-oikit.sh --macos    # macOS slice only (no Xcode license needed)
#
# Output (gitignored):
#   ios/OIKit/OIKitFFI.xcframework
#   ios/Packages/GuardKit/Sources/OIKit/oi_kit.swift
#
# oi-kit is alpha, so the version is pinned. Bump OIKIT_TAG deliberately.
set -euo pipefail

OIKIT_REPO="https://github.com/aaif-goose/goose"
OIKIT_TAG="oi-kit-v0.1.0-alpha.16"
OIKIT_COMMIT="766923df7a16679ee430eac43c9fc9c73caf4b33"

HERE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${OIKIT_SRC:-$HERE/.oikit-src}"
OUT="$HERE/OIKit"
GEN_SWIFT="$HERE/Packages/GuardKit/Sources/OIKit"

MACOS_ONLY=0
[[ "${1:-}" == "--macos" ]] && MACOS_ONLY=1

if [[ ! -d "$SRC/.git" ]]; then
  git clone --filter=blob:none "$OIKIT_REPO" "$SRC"
fi
git -C "$SRC" rev-parse -q --verify "refs/tags/$OIKIT_TAG" >/dev/null || git -C "$SRC" fetch --quiet --tags origin
git -C "$SRC" checkout --quiet "$OIKIT_TAG"
actual="$(git -C "$SRC" rev-parse HEAD)"
echo "oi-kit $OIKIT_TAG at $actual"
if [[ "$actual" != "$OIKIT_COMMIT" ]]; then
  echo "tag $OIKIT_TAG moved: expected $OIKIT_COMMIT" >&2; exit 1
fi

echo "free disk: $(df -h "$SRC" | awk 'NR==2{print $4}')"

targets=(aarch64-apple-darwin)
if [[ $MACOS_ONLY == 0 ]]; then
  targets+=(aarch64-apple-ios aarch64-apple-ios-sim)
  export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
  export IPHONEOS_DEPLOYMENT_TARGET="${IPHONEOS_DEPLOYMENT_TARGET:-17.0}"
fi
rustup target add "${targets[@]}" >/dev/null
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-14.0}"

for t in "${targets[@]}"; do
  echo "building $t"
  (cd "$SRC" && cargo build -q -p oi-kit-bindings --features uniffi --release --target "$t")
done

# Swift bindings from the host library (the FFI surface is the same on every target).
(cd "$SRC" && cargo build -q -p oi-kit-bindings --features uniffi --release --bin oi-kit-uniffi-bindgen)
tmp="$(mktemp -d)"
# uniffi-bindgen runs `cargo metadata`, so it must run inside the oi-kit workspace.
(cd "$SRC" && ./target/release/oi-kit-uniffi-bindgen generate \
  --library "$SRC/target/aarch64-apple-darwin/release/liboi_kit_bindings.dylib" \
  --language swift --out-dir "$tmp")
mkdir -p "$GEN_SWIFT"
cp "$tmp/oi_kit.swift" "$GEN_SWIFT/oi_kit.swift"

# Assemble the xcframework by hand so the macOS slice can be built without
# xcodebuild. Each slice: a static lib + Headers/{oi_kitFFI.h,module.modulemap}.
rm -rf "$OUT/OIKitFFI.xcframework"
mkdir -p "$OUT/OIKitFFI.xcframework"
plist_libs=""
slice() { # target identifier platform variant
  local t="$1" id="$2" platform="$3" variant="$4"
  local d="$OUT/OIKitFFI.xcframework/$id"
  mkdir -p "$d/Headers"
  cp "$SRC/target/$t/release/liboi_kit_bindings.a" "$d/liboi_kit_bindings.a"
  cp "$tmp/oi_kitFFI.h" "$d/Headers/"
  printf 'module oi_kitFFI {\n    header "oi_kitFFI.h"\n    export *\n}\n' > "$d/Headers/module.modulemap"
  local v=""
  [[ -n "$variant" ]] && v="<key>SupportedPlatformVariant</key><string>$variant</string>"
  plist_libs+="<dict><key>HeadersPath</key><string>Headers</string><key>LibraryIdentifier</key><string>$id</string><key>LibraryPath</key><string>liboi_kit_bindings.a</string><key>SupportedArchitectures</key><array><string>arm64</string></array><key>SupportedPlatform</key><string>$platform</string>$v</dict>"
}
slice aarch64-apple-darwin macos-arm64 macos ""
if [[ $MACOS_ONLY == 0 ]]; then
  slice aarch64-apple-ios ios-arm64 ios ""
  slice aarch64-apple-ios-sim ios-arm64-simulator ios simulator
fi
cat > "$OUT/OIKitFFI.xcframework/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>AvailableLibraries</key><array>$plist_libs</array>
<key>CFBundlePackageType</key><string>XFWK</string>
<key>XCFrameworkFormatVersion</key><string>1.0</string>
</dict></plist>
PLIST
echo "$OIKIT_TAG $actual" > "$OUT/VERSION"
rm -rf "$tmp"
echo "done: $OUT/OIKitFFI.xcframework"
