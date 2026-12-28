#!/bin/sh
# Makes "Calvio Next.app" from the built program, beside it, signed for this Mac only. Nothing is installed or sent.
# The new app keeps its own id and name, so it never replaces the Calvio in /Applications.
#   sh apps/mac/package.sh [path/to/calvio]   (default: apps/mac/target/release/calvio)
set -eu

mac=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$mac/../.." && pwd)
bin=${1:-$mac/target/release/calvio}
[ -x "$bin" ] || { echo "No built program at $bin. Build it first: cargo build --release --locked" >&2; exit 1; }
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$mac/Cargo.toml" | head -1)

app="$(cd "$(dirname "$bin")" && pwd)/Calvio Next.app"
rm -rf "$app"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res"
cp "$bin" "$app/Contents/MacOS/calvio"
cp "$repo/apps/desktop/src-tauri/icons/icon.icns" "$res/icon.icns"
# The fonts are inside the program. Their licences, and everyone else's, travel here.
cp "$repo/LICENSE" "$repo/THIRD_PARTY_NOTICES.md" "$mac/LICENCES.md" "$res/"
cp "$mac/ui/assets/fonts/InterTight-OFL.txt" "$mac/ui/assets/fonts/Newsreader-OFL.txt" "$res/"
python3 -I "$mac/licences.py" "$mac" > "$res/THIRD-PARTY-LICENSES.txt"

cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ai.theconveniencestore.booking.next</string>
<key>CFBundleName</key><string>Calvio Next</string>
<key>CFBundleDisplayName</key><string>Calvio Next</string>
<key>CFBundleExecutable</key><string>calvio</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>11.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
plutil -lint "$app/Contents/Info.plist" > /dev/null

# "-" is a signature with no Apple account. It changes with every build, so a new build signs in again.
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
