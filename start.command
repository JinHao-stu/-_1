#!/bin/bash
# COISLE 一键启动（macOS）
set -e
cd "$(dirname "$0")"
export PATH="$PWD/.tools/node/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 Node。请保留 .tools/node 目录，或安装 Node 18+ 后重试。"
  read -r -p "按回车退出…" _
  exit 1
fi

if [ ! -d app/node_modules ]; then
  echo "首次运行：安装依赖…"
  (cd app && npm install --no-audit --no-fund)
fi

if [ ! -f app/dist/index.html ]; then
  echo "构建前端…"
  (cd app && npm run build)
fi

echo "COISLE 正在启动：http://127.0.0.1:8787"
(cd app && exec node ../server/index.js) &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' INT TERM EXIT
sleep 1.2
open "http://127.0.0.1:8787" >/dev/null 2>&1 || true
wait $SERVER_PID