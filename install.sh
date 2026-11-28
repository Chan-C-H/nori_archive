#!/bin/bash
# Builds Nori.app from this folder and installs it. Run with: npm run app
set -e
cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
echo "1/5  Quitting Nori if she's running..."
pkill -x Nori 2>/dev/null || true
pkill -f "nori-desktop/node_modules/electron" 2>/dev/null || true
sleep 1
echo "2/5  Building Nori $VERSION..."
rm -rf dist
npx --yes @electron/packager . Nori --overwrite --out=dist --app-bundle-id=com.nori.desktopcat \
  --extend-info=extra.plist --ignore='^/dist' --ignore='^/install\.sh' --quiet
APP="dist/Nori-darwin-$(uname -m)/Nori.app"
echo "3/5  Signing..."
codesign --force --deep --sign - "$APP"
echo "4/5  Installing..."
DEST="/Applications/Nori.app"
if ! rm -rf "$DEST" 2>/dev/null || [ -e "$DEST" ]; then
  DEST="$HOME/Applications/Nori.app"
  mkdir -p "$HOME/Applications"
  rm -rf "$DEST"
  echo "     (macOS didn't allow replacing /Applications/Nori.app, so Nori goes to ~/Applications instead)"
fi
ditto "$APP" "$DEST"
echo "5/5  Starting Nori..."
open "$DEST"
echo "Done! Installed Nori $VERSION at $DEST"
echo "Right-click Nori: the last line of her menu should say Version $VERSION."
