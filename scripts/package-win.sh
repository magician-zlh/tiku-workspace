#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npx electron-builder --win --x64 --publish never

echo "Windows installer: release/通用刷题-0.1.0-win-x64.exe"
echo "Windows zip:       release/通用刷题-0.1.0-win-x64.zip"
