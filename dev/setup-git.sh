#!/bin/sh
# 一次性配置提交身份与钩子。用法：
#   sh dev/setup-git.sh 266291996+Rachel-Xiang-01@users.noreply.github.com
set -e
email=${1:-}
if [ -z "$email" ]; then
  echo "用法: sh dev/setup-git.sh <你的 GitHub 邮箱或 noreply 地址>"
  echo "noreply 示例: 266291996+Rachel-Xiang-01@users.noreply.github.com"
  exit 1
fi
case "$email" in
  *@*.local|*@localhost|*@*.lan|*@*.home)
    echo "拒绝：$email 是本机地址，GitHub 无法归属。请使用 GitHub 账号邮箱。"
    exit 1
    ;;
esac
name=${2:-}
if [ -n "$name" ]; then git config --local user.name "$name"; fi
git config --local user.email "$email"
git config --local core.hooksPath .githooks
chmod +x .githooks/pre-commit 2>/dev/null || true
echo "已设置："
echo "  user.email   = $email"
echo "  hooksPath    = .githooks（提交时会拦截本机邮箱）"
echo "验证： git config --local --get user.email && git log -1 --format='%an <%ae>'"