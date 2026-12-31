#!/bin/bash
# Builds Tack.app and Tack.dmg into mac/build. Needs Apple's command line tools: xcode-select --install
set -euo pipefail
cd "$(dirname "$0")"
OUT=build; APP="$OUT/Tack.app"; rm -rf "$OUT"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web"
for ARCH in arm64 x86_64; do swiftc -O -swift-version 5 ${SWIFT_FLAGS:-} -target "$ARCH-apple-macos13.0" main.swift -o "$OUT/Tack-$ARCH"; done
lipo -create "$OUT/Tack-arm64" "$OUT/Tack-x86_64" -output "$APP/Contents/MacOS/Tack"; strip "$APP/Contents/MacOS/Tack"; rm "$OUT"/Tack-*
cp Info.plist "$APP/Contents/"
[ -z "${VERSION:-}" ] || { plutil -replace CFBundleVersion -string "$VERSION" "$APP/Contents/Info.plist"; plutil -replace CFBundleShortVersionString -string "1.0.$VERSION" "$APP/Contents/Info.plist"; }
rsync -a --exclude vendor/web-llm.js --exclude sw.js --exclude _headers ../public/ "$APP/Contents/Resources/web/"
SET="$OUT/Tack.iconset"; mkdir "$SET"
for S in 16 32 128 256 512; do sips -z $S $S ../public/icons/512.png --out "$SET/icon_${S}x$S.png" >/dev/null; D=$((S * 2)); [ $D -le 512 ] && sips -z $D $D ../public/icons/512.png --out "$SET/icon_${S}x$S@2x.png" >/dev/null || true; done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/Tack.icns"; rm -r "$SET"
# SIGN_ID is a paid Apple "Developer ID Application" certificate. Without one the app is signed for local use only.
if [ -n "${SIGN_ID:-}" ]; then codesign --force --options runtime --timestamp --sign "$SIGN_ID" "$APP"; else codesign --force --sign - "$APP"; fi
codesign --verify --strict "$APP"
mkdir "$OUT/dmg"; cp -R "$APP" "$OUT/dmg/"; ln -s /Applications "$OUT/dmg/Applications"
hdiutil create -quiet -volname Tack -srcfolder "$OUT/dmg" -format UDZO "$OUT/Tack.dmg"; rm -r "$OUT/dmg"
if [ -n "${SIGN_ID:-}" ] && [ -n "${NOTARY_PROFILE:-}" ]; then xcrun notarytool submit "$OUT/Tack.dmg" --keychain-profile "$NOTARY_PROFILE" --wait; xcrun stapler staple "$OUT/Tack.dmg"; fi
du -sh "$APP" "$OUT/Tack.dmg"
echo "Built mac/build/Tack.app. Drag it to Applications, or run: open mac/build"
