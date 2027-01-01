#!/bin/sh
# The signed download: the app, signed with a Developer ID, checked by Apple, in a disk image. Beside it the same app as
# an update: a zip, and the latest.json the apps out there read. Uploads nothing.
#   sh apps/mac/release.sh --dry-run [path/to/calvio]   runs what needs no certificate, prints the rest
#   APPLE_SIGNING_IDENTITY="Developer ID Application: ..." APPLE_NOTARY_PROFILE=... APP_UPDATE_KEY_FILE=... \
#     APP_UPDATES=https://.../latest.json APP_UPDATE_KEY=... sh apps/mac/release.sh [path/to/calvio]
# The notary profile is made once with `xcrun notarytool store-credentials`, so no password is ever passed here.
# The program has to be built with the same APP_UPDATES and APP_UPDATE_KEY. examples/sign-update.rs makes the key.
set -eu

dry=
[ "${1:-}" = --dry-run ] && { dry=1; shift; }
if [ -z "$dry" ]; then
  case ${APPLE_SIGNING_IDENTITY:-} in
    "Developer ID Application: "*) ;;
    *) echo "Set APPLE_SIGNING_IDENTITY to a Developer ID Application identity, or pass --dry-run." >&2; exit 1 ;;
  esac
  [ -n "${APPLE_NOTARY_PROFILE:-}" ] || { echo "Set APPLE_NOTARY_PROFILE, or Gatekeeper blocks the download." >&2; exit 1; }
  # Without these, this version could never update itself.
  : "${APP_UPDATES:?the address of latest.json}" "${APP_UPDATE_KEY:?the public update key}" "${APP_UPDATE_KEY_FILE:?the file with the secret update key}"
  case $APP_UPDATES in
    https://*/latest.json) ;;
    *) echo "APP_UPDATES has to be https and end in /latest.json, or the app never reads it." >&2; exit 1 ;;
  esac
fi
id=${APPLE_SIGNING_IDENTITY:-"<Developer ID>"}
profile=${APPLE_NOTARY_PROFILE:-"<notary profile>"}
updates=${APP_UPDATES:-"<address>/latest.json"}

# A step that needs the certificate or Apple: printed in a dry run, run otherwise.
apple() { if [ -n "$dry" ]; then echo "would run: $*"; else "$@"; fi; }

mac=$(cd "$(dirname "$0")" && pwd)
# Before the app is given to anyone: read the THIRD-PARTY-LICENSES.txt inside it once, for a licence that asks for more than its text.
app=$(sh "$mac/package.sh" "$@" | tail -1)
[ -d "$app" ]
program="$app/Contents/MacOS/calvio"
if [ -z "$dry" ]; then
  for built in "$APP_UPDATES" "$APP_UPDATE_KEY"; do
    grep -qF -- "$built" "$program" || { echo "The program was built without $built." >&2; exit 1; }
  done
fi
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$mac/Cargo.toml" | head -1)
# An older program in this package would update itself again and again.
[ "$("$program" --version)" = "$version" ] || { echo "The program isn't version $version. Build it again." >&2; exit 1; }
[ "$(lipo -archs "$program")" = arm64 ] || { echo "latest.json is for Apple silicon only, and so is this release." >&2; exit 1; }
out=$(dirname "$app")
dmg="$out/Calvio Next_${version}_arm64.dmg"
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

# The update, from the app Apple has passed.
zip="$out/calvio_${version}_arm64.zip"
ditto -c -k --keepParent "$app" "$zip"
apple cargo run --quiet --release --locked --manifest-path "$mac/Cargo.toml" --example sign-update -- \
  "${APP_UPDATE_KEY_FILE:-"<update key file>"}" "$zip" "$version" "${updates%/*}/$(basename "$zip")"
# Online, the zip goes up before latest.json, which sends every app to it.
echo "${dry:+dry run, nothing signed: }$dmg"
