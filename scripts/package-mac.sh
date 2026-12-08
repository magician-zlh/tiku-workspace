#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

PUBLISH="${PUBLISH:-never}"
VERSION="$(node -p "require('./package.json').version")"
DMG="release/TikuWorkspace-${VERSION}-macOS-arm64.dmg"
ZIP="release/TikuWorkspace-${VERSION}-macOS-arm64.zip"
DMG_BLOCKMAP="${DMG}.blockmap"
ZIP_BLOCKMAP="${ZIP}.blockmap"
LATEST="release/latest-mac.yml"

npm run build

# 先本地生成安装包和更新元数据，再由 publish-release.sh 单线程上传，
# 避免 electron-builder 多文件并发创建 GitHub Release 时的冲突。
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish never --config.electronDist=node_modules/electron/dist

echo "macOS DMG:   ${DMG}"
echo "macOS ZIP:   ${ZIP}"
echo "更新元数据: ${LATEST}"

if [ "$PUBLISH" = "always" ]; then
  bash scripts/publish-release.sh "$DMG" "$ZIP" "$DMG_BLOCKMAP" "$ZIP_BLOCKMAP" "$LATEST"
fi
