#!/bin/bash
# Usage: pnpm dist:mac TEAM_ID NOTARY_KEYCHAIN_PROFILE
set -euo pipefail
cd "$(dirname "$0")/.."
team=${1:?Apple team ID required}
profile=${2:?notarytool keychain profile required}
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || { echo 'Invalid team ID' >&2; exit 1; }
identity=$(security find-identity -v -p codesigning | awk -v suffix="($team)\"" '
  /"Developer ID Application: / && index($0,suffix) && !/CSSMERR/ {print $2}')
[[ "$identity" =~ ^[A-F0-9]{40}$ ]] || {
  echo "Expected one valid Developer ID Application identity for team $team" >&2
  exit 1
}
unset CSC_LINK CSC_NAME APPLE_ID APPLE_API_KEY APPLE_KEYCHAIN_PROFILE
pnpm --filter @pitter/web build
node scripts/build.mjs
node scripts/node.mjs
node ../../packages/video-engine/scripts/build.mjs
codesign --force --timestamp --options runtime --entitlements build/entitlements.vengine.plist \
  --sign "$identity" ../../packages/video-engine/out/bin/vengine
codesign --force --timestamp --options runtime --sign "$identity" out/native/pitter-control
out=dist/signed
# Build each architecture on its own host so Node, trackpad and vengine match Electron.
arch=$(node -p process.arch)
case "$arch" in
  arm64) app="$out/mac-arm64/Pitter.app" ;;
  x64) app="$out/mac/Pitter.app" ;;
  *) exit 1 ;;
esac
dmg="$out/pitter-mac-$arch.dmg"
pnpm exec electron-builder --mac dir "--$arch" --publish never \
  -c.directories.output="$out" -c.mac.identity="$identity" \
  -c.mac.hardenedRuntime=true -c.mac.notarize=false -c.forceCodeSigning=true
bash scripts/sign-outer.sh "$app" "$identity" --timestamp
codesign --verify --strict --deep "$app"
bash scripts/check-signed.sh "$app"
node ../../scripts/check-independent-artifacts.mjs "$app/Contents/Resources"
info=$(codesign -dv --verbose=4 "$app" 2>&1)
grep -Fx "TeamIdentifier=$team" <<<"$info"
grep -F 'Authority=Developer ID Application:' <<<"$info"
grep -F '(runtime)' <<<"$info"
stage=$(mktemp -d "$out/stage.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
ditto -c -k --keepParent "$app" "$stage/app.zip"
notarize() {
  xcrun notarytool submit "$1" --keychain-profile "$profile" --team-id "$team" --wait
  xcrun stapler staple "$2"
  xcrun stapler validate "$2"
}
notarize "$stage/app.zip" "$app"
spctl --assess --type execute --verbose "$app"
mkdir "$stage/image"
ditto "$app" "$stage/image/Pitter.app"
ln -s /Applications "$stage/image/Applications"
hdiutil create -volname Pitter -srcfolder "$stage/image" -format UDZO "$stage/pitter.dmg"
codesign --timestamp --sign "$identity" "$stage/pitter.dmg"
notarize "$stage/pitter.dmg" "$stage/pitter.dmg"
codesign --verify --strict "$stage/pitter.dmg"
spctl --assess --type open --context context:primary-signature -v "$stage/pitter.dmg"
mv "$stage/pitter.dmg" "$dmg"
shasum -a 256 "$dmg"
