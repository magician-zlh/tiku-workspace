#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

PUBLISH="${PUBLISH:-never}"
VERSION="$(node -p "require('./package.json').version")"

npm run build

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

CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish "$PUBLISH" --config.electronDist=node_modules/electron/dist

echo "macOS DMG:   release/TikuWorkspace-${VERSION}-macOS-arm64.dmg"
echo "macOS ZIP:   release/TikuWorkspace-${VERSION}-macOS-arm64.zip"
echo "更新元数据: release/latest-mac.yml"
