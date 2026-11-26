# COISLE 共屿 · 协作与部署约定

本仓库是 COISLE 的唯一源码入口。多位搭档与 agent 并行修改时，请遵守下面的流程；
Qoder 侧在每次改动或检测到仓库有新提交后，会自动做一次「兼容 + 审计 + 优化 + 部署」。

## 目录职责

- `app/` React 前端（Vite）。UI 组件的 ReactBits 原文副本放在 `app/src/components/bits/`，
  上游参考源码的适配只允许改：导入路径、`motion/react` → `framer-motion`、图标库换成 lucide。
  动效、配色、尺寸参数保持与上游一致，不要自行发挥。
- `functions/` 云端 Function（Qoder Sites，`/functions/v1/app/*`）。`routes.mjs` 是唯一路由入口，
  `agent-runtime.mjs` 是全局 AI、专家团群聊、普通对话共用的模型运行时。
- `server/` 本地降级服务（`?local`）。它必须与 `functions/` 行为一致：改了云端就同步改本地。
- `dev/cloud-harness.mjs` 接口与调度测试（当前 91 项）。新增接口必须补测试。
- `data/` 本机运行数据与密钥，**不进版本库**（只有 `data/vault/` 种子笔记库入库）。

## 每次修改的标准动作

1. `git pull --rebase origin main`（先拿到搭档们的提交，再改）。
2. 改代码；功能变更请递增 `functions/cloud-docs.mjs` 里的 `VERSION`。
3. `node dev/audit.mjs`（或 `npm run audit`）——它会做：
   仓库同步检查、密钥与隐私扫描、前后端路由兼容、数据库表结构、依赖声明、生产构建、91 项测试。
   全部 PASS 才允许推送。
4. `git push origin main`。
5. 通知/触发 Qoder 部署：Qoder 会重新 `prepare_site` → `publish_site`，
   并用 `GET /functions/v1/app/api/health` 的 `version` 校验线上与仓库一致。

## 兼容性红线

- 前端只调用 `functions/routes.mjs` 已声明的路由；新增路由要同时更新 `server/index.js` 与 harness。
- 已发布过的路由路径不得改名；需要废弃就保留旧路径并返回明确错误码。
- 文档型存储的字段变更必须向后兼容：`normalize*` 函数要能读旧数据，缺字段给默认值。
- 专家团调度沿用 openbot 式契约：点名 > @everyone > 主 agent JSON 路由，任何一级失败都要回落到主 agent，
  不允许出现「发了消息但没人回答」。
- 密钥、Token、个人笔记内容不得写入源码、测试数据或提交信息。

## 提交身份（必须）

GitHub 的贡献者统计按提交作者邮箱归属。本机地址（`*@*.local`、`*@localhost`）无法归属到账号，
会导致提交不计入贡献者。

每个新克隆先运行一次：

```bash
sh dev/setup-git.sh <你的 GitHub 邮箱或 noreply 地址>
```

脚本会设置 `user.email` 与 `core.hooksPath=.githooks`；此后含本机邮箱的提交会被
`.githooks/pre-commit` 拒绝。

- 多人协作时每人用自己的邮箱，不要共用。
- 不要用 `git commit --no-verify` 绕过。
- noreply 地址格式：`<id>+<login>@users.noreply.github.com`
  （例：`266291996+Rachel-Xiang-01@users.noreply.github.com`）。
