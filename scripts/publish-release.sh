#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./package.json').version")"
TAG="v${VERSION}"
GH_BIN="$(command -v gh || true)"
if [ -z "$GH_BIN" ] && [ -x "$HOME/.local/bin/gh" ]; then
  GH_BIN="$HOME/.local/bin/gh"
fi
if [ -z "$GH_BIN" ]; then
  echo "发布需要已登录的 GitHub CLI（gh）" >&2
  exit 1
fi

if [ -z "${GH_TOKEN:-}" ]; then
  GH_TOKEN="$("$GH_BIN" auth token)"
  export GH_TOKEN
fi

if ! "$GH_BIN" release view "$TAG" >/dev/null 2>&1; then
  "$GH_BIN" release create "$TAG" --title "$TAG · 通用刷题" --notes "通用刷题 ${TAG}" --latest
else
  "$GH_BIN" release edit "$TAG" --latest >/dev/null
fi

"$GH_BIN" release upload "$TAG" "$@" --clobber
echo "已发布 GitHub Release ${TAG}"
