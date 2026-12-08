#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./package.json').version")"
APP="release/mac-arm64/通用刷题.app"
STAGE="release/dmg-stage"
DMG="release/通用刷题-${VERSION}-arm64.dmg"
ZIP="release/通用刷题-${VERSION}-arm64.zip"

npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir --config.electronDist=node_modules/electron/dist

if [ ! -d "$APP" ]; then
  echo "未找到打包后的应用：$APP" >&2
  exit 1
fi

rm -rf "$STAGE"
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/通用刷题.app"
ln -s /Applications "$STAGE/Applications"

rm -f "$DMG" "$ZIP"
hdiutil create -volname "通用刷题" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"
rm -rf "$STAGE"

echo "DMG: $DMG"
echo "ZIP: $ZIP"
