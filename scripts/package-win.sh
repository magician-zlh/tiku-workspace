#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

PUBLISH="${PUBLISH:-never}"
VERSION="$(node -p "require('./package.json').version")"
EXE="release/TikuWorkspace-${VERSION}-Windows-x64.exe"
ZIP="release/TikuWorkspace-${VERSION}-Windows-x64.zip"
EXE_BLOCKMAP="${EXE}.blockmap"
LATEST="release/latest.yml"

npm run build
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win --x64 --publish never

echo "Windows installer: ${EXE}"
echo "Windows ZIP:       ${ZIP}"
echo "更新元数据:        ${LATEST}"

if [ "$PUBLISH" = "always" ]; then
  bash scripts/publish-release.sh "$EXE" "$ZIP" "$EXE_BLOCKMAP" "$LATEST"
fi
