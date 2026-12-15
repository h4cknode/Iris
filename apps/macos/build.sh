#!/bin/sh
# Build Iris.app, the menu-bar minder of the hearth for macOS (Iris.swift), from this checkout.
#
#   sh apps/macos/build.sh                  builds ~/Applications/Iris.app
#   sh apps/macos/build.sh /some/Iris.app  builds it there instead
#
# It needs the Swift compiler that comes with the Xcode command line tools, and nothing else.
# The app is told where this checkout and Bun are, so it is built again when either moves.
#
# What macOS grants an app holds for as long as its signature stays the same. Signed with a
# developer identity from your keychain, when there is one, what you granted survives the next
# build. Signed by nobody ("ad hoc"), every build is a new app to macOS and is asked again.
# SIGN names the identity to use; SIGN=- forces the ad hoc one.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
app=${1:-"$HOME/Applications/Iris.app"}
bun=${BUN:-$(command -v bun || true)}

if [ ! -x "$bun" ]; then
  echo "bun was not found: give its path in BUN" >&2
  exit 1
fi
if pgrep -f "$app/Contents/MacOS/Iris" > /dev/null; then
  echo "$app is running: quit Iris from its menu, then build again" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
made="$work/Iris.app"
mkdir -p "$made/Contents/MacOS"
swiftc -O -o "$made/Contents/MacOS/Iris" "$here/Iris.swift"

# What the app is, and where it finds the keeper. LSUIElement keeps it out of the Dock.
plist="$made/Contents/Info.plist"
plutil -create xml1 "$plist"
put() {
  plutil -insert "$1" "-$2" "$3" "$plist"
}
put CFBundleIdentifier string app.iris.Iris
put CFBundleName string Iris
put CFBundleExecutable string Iris
put CFBundleIconFile string Iris.icns
mkdir -p "$made/Contents/Resources"
install -m 644 "$here/Resources/Iris.icns" "$made/Contents/Resources/Iris.icns"
put CFBundlePackageType string APPL
put CFBundleShortVersionString string 0.1
put CFBundleVersion string 1
put LSMinimumSystemVersion string 13.0
put LSUIElement bool YES
put NSHighResolutionCapable bool YES
put NSAppleEventsUsageDescription string \
  "Your agents control other apps on this Mac when you ask them to: music, windows, pages."
put IrisBun string "$bun"
put IrisSettingsProtocol string 1
put IrisCLI string "$repo/apps/terminal/cli/cli.ts"
put IrisObserver string "$repo/apps/observer/observer.ts"

# A developer identity when the keychain has one. It is given a moment: a keychain that wants to
# be unlocked by hand must not leave this waiting, and the ad hoc signature always works.
identity=${SIGN:-$(security find-identity -v -p codesigning 2>/dev/null |
  sed -n 's/.*"\(Apple Development[^"]*\)".*/\1/p' | head -n 1)}
signed="ad hoc: macOS asks again for what you granted after every build"
if [ -n "$identity" ] && [ "$identity" != "-" ] &&
  perl -e 'alarm 30; exec @ARGV' codesign --force --sign "$identity" "$made" 2> /dev/null; then
  signed="by a developer identity from your keychain: what you grant stays after a new build"
else
  codesign --force --sign - "$made"
fi

rm -rf "$app"
mkdir -p "$(dirname "$app")"
mv "$made" "$app"
echo "Built $app"
echo "Signed $signed."
echo "Open it, then give Iris what it needs from its menu: Permissions."
