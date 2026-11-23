#!/bin/bash
# COISLE 开发模式（Vite 热更新 + 本地 API）
cd "$(dirname "$0")"
export PATH="$PWD/.tools/node/bin:$PATH"
if [ ! -d app/node_modules ]; then
  (cd app && npm install --no-audit --no-fund)
fi
echo "开发模式：http://127.0.0.1:5173"
cd app
exec npm run dev