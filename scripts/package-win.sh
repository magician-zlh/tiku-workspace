#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

PUBLISH="${PUBLISH:-never}"
VERSION="$(node -p "require('./package.json').version")"

npm run build
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

if [ "$PUBLISH" = "always" ] && [ -z "${GH_TOKEN:-}" ]; then
  GH_BIN="$(command -v gh || true)"
  if [ -z "$GH_BIN" ] && [ -x "$HOME/.local/bin/gh" ]; then
    GH_BIN="$HOME/.local/bin/gh"
  fi
  if [ -z "$GH_BIN" ]; then
    echo "发布需要 GH_TOKEN 或已登录的 GitHub CLI（gh）" >&2
    exit 1
  fi
  GH_TOKEN="$("$GH_BIN" auth token)"
  export GH_TOKEN
fi

npx electron-builder --win --x64 --publish "$PUBLISH"

echo "Windows installer: release/TikuWorkspace-${VERSION}-Windows-x64.exe"
echo "Windows ZIP:       release/TikuWorkspace-${VERSION}-Windows-x64.zip"
echo "更新元数据:        release/latest.yml"
