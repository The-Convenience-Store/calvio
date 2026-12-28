#!/bin/sh
# The signed download: the app, signed with a Developer ID, checked by Apple, in a disk image. Uploads nothing.
#   sh apps/mac/release.sh --dry-run [path/to/calvio]   runs what needs no certificate, prints the rest
#   APPLE_SIGNING_IDENTITY="Developer ID Application: ..." APPLE_NOTARY_PROFILE=... sh apps/mac/release.sh [path/to/calvio]
# The notary profile is made once with `xcrun notarytool store-credentials`, so no password is ever passed here.
# shortcut: the app only links to a newer download. Self-update needs an updater inside the app.
set -eu

dry=
[ "${1:-}" = --dry-run ] && { dry=1; shift; }
if [ -z "$dry" ]; then
  case ${APPLE_SIGNING_IDENTITY:-} in
    "Developer ID Application: "*) ;;
    *) echo "Set APPLE_SIGNING_IDENTITY to a Developer ID Application identity, or pass --dry-run." >&2; exit 1 ;;
  esac
  [ -n "${APPLE_NOTARY_PROFILE:-}" ] || { echo "Set APPLE_NOTARY_PROFILE, or Gatekeeper blocks the download." >&2; exit 1; }
fi
id=${APPLE_SIGNING_IDENTITY:-"<Developer ID>"}
profile=${APPLE_NOTARY_PROFILE:-"<notary profile>"}

# A step that needs the certificate or Apple: printed in a dry run, run otherwise.
apple() { if [ -n "$dry" ]; then echo "would run: $*"; else "$@"; fi; }

mac=$(cd "$(dirname "$0")" && pwd)
# Before the app is given to anyone: read the THIRD-PARTY-LICENSES.txt inside it once, for a licence that asks for more than its text.
app=$(sh "$mac/package.sh" "$@" | tail -1)
[ -d "$app" ]
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$mac/Cargo.toml" | head -1)
out=$(dirname "$app")
dmg="$out/Calvio Next_${version}_$(uname -m).dmg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

apple codesign --force --options runtime --timestamp --sign "$id" "$app"
codesign --verify --deep --strict "$app"
apple ditto -c -k --keepParent "$app" "$work/app.zip"
apple xcrun notarytool submit "$work/app.zip" --keychain-profile "$profile" --wait --timeout 30m
# Stapled, so it opens with no network.
apple xcrun stapler staple "$app"

mkdir "$work/image"
cp -R "$app" "$work/image/"
ln -s /Applications "$work/image/Applications"
rm -f "$dmg"
hdiutil create -quiet -volname "Calvio Next" -srcfolder "$work/image" -format UDZO "$dmg"

apple codesign --force --timestamp --sign "$id" "$dmg"
apple xcrun notarytool submit "$dmg" --keychain-profile "$profile" --wait --timeout 30m
apple xcrun stapler staple "$dmg"

# What a new Mac will check. If Apple said no, stapling above already failed.
apple xcrun stapler validate "$app"
apple xcrun stapler validate "$dmg"
apple spctl -a -vv -t install "$dmg"
hdiutil verify -quiet "$dmg"
echo "${dry:+dry run, nothing signed: }$dmg"
