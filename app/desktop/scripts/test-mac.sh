#!/bin/bash
# 統合担当の Mac で、登録済みの候補だけを検査する。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[[ $(uname -s) == Darwin && $(node -p 'process.versions.node.split(".")[0]') == 26 ]] ||
  { echo "macOS と Node.js 26 が必要です。" >&2; exit 1; }
repo=repos/tomy5/bluut
sha=$(git rev-parse HEAD)
[[ $(gh api user --jq .login) == tomy5 ]] ||
  { echo "統合担当のアカウントで実行してください。" >&2; exit 1; }
[[ $(gh api "$repo/git/ref/heads/integration/nightly" --jq .object.sha) == "$sha" ]] ||
  { echo "HEAD と夜間統合候補が一致しません。" >&2; exit 1; }

status() {
  gh api "$repo/statuses/$sha" -f context='desktop (local macOS)' -f state="$1" \
    -f description="Mac / Node.js 26 / app/desktop npm test" --silent
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git archive "$sha" app/desktop app/web/package.json app/web/package-lock.json | tar -x -C "$work"
status pending
if (cd "$work/app/desktop" && npm test); then
  status success
else
  status failure
  exit 1
fi
