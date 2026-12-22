#!/bin/sh
# 日本語の売上データ編。VOICEVOXを起動し、app/web から sh tools/media/video/build-sales.sh を実行。
# 現行の日英の公開用ファイルとは別にプレビューを作成する。
set -eu
curl -fsS http://127.0.0.1:50021/version
npm run build
node_modules/.bin/vite preview --port 4189 --strictPort &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
python3 tools/media/video/voice-sales.py
kill -0 "$server"
for name in overview products sales million advanced; do
  SCENE=$name npx playwright test -c tools/media/video/sales.config.ts
done
node tools/media/video/frames-sales.mjs
python3 tools/media/video/render-sales.py
mkdir -p ../../out
for ext in mp4 srt; do
  cp "test-results/intro-sales/intro-ja.$ext" "../../out/Bluut-intro-ja-v4.$ext"
done
