# COISLE 审计基线（v5.21.0）

本文件记录整改计划 Phase 0 的可复现基线。每次发布前更新，禁止只写“已完成”而无命令输出。

## 当前状态

| 项目 | 值 |
|---|---|
| 线上版本（整改前） | 5.47.0 |
| 本批次目标版本 | 5.48.0 |
| 生产构建 | `npm run build`（Vite 8 / rolldown） |
| 全量测试 | `node --test --test-concurrency=1 --experimental-test-isolation=process dev/*-test.mjs dev/*-test.js` |
| 云端契约测试 | `node dev/cloud-harness.mjs` |
| 站点审计 | `node dev/audit.mjs` |
| API 基址 | `/functions/v1/app` |

## 已知缺陷与整改阶段

| # | 缺陷 | 证据位置 | 阶段 | 状态 |
|---|---|---|---|---|
| 1 | 计时器离开页面即停、不主动考核 | `focus-timer.js`、`GlobalFocusDock.jsx`、`Shell.jsx` | 1–2 | 已修复：全局 store + dock + 完成即出题 |
| 2 | 小测答案随题目提前下发 | `QuizCard`、`GradedProbeCard`、`assessment.mjs` | 1 | 已修复：服务端保管 + 提交后揭示 |
| 3 | 实验室未作答即可揭晓 | `InteractiveLab.jsx` | 2 | 已修复：未选择答案禁用揭晓 |
| 4 | 任务导入只支持文本 | `PlanView.jsx`、`parse-file.js` | 5 | 已修复：图片/PDF/DOCX/PPTX 本机解析 |
| 5 | 思维导图无缩放/平移/AI 生成 | `MindMapView.jsx`、`mindmap.js` | 5 | 已修复：滚轮缩放、拖拽平移、AI 生成、导出 MD/OPML/SVG |
| 6 | 管理员入口暴露、状态可探测 | `SettingsView.jsx`、`routes.mjs`、`AdminPanel.jsx` | 6 | 已修复：`#admin` 深链；未认证 `GET /api/admin/auth` 仅返回 `authenticated:false` |
| 7 | 无逐用户 token 看板 | `UsageDashboard.jsx`、`/api/usage/me` | 6 | 已实现：个人用量 + 站长用户表 |
| 8 | 学习结果不进入掌握度 | `routes.mjs`、`server/index.js` | 2 | 已实现：`/api/assessment/answer` 幂等写一次 mastery |
| 9 | 团队聊天无流式/停止/线程 | `TeamsView.jsx`、`teamchat.mjs` | 3 | 已完成：云端与本地 SSE、停止、线程过滤 |
| 10 | DeepTutor 课本/对抗证据链未全量吸收 | `research.mjs`、`agent-runtime.mjs` | 4 | 已完成主干：课本拆章、个性化教学、三路由对抗核验、解题/可视化模式 |
| 11 | 浏览器存储未按 owner 命名空间 | `owner-scope.js` | 7 | 已完成：计时、课程会话、导图、收藏、主题/侧栏/Agent/个人资料均按 owner 隔离 |
| 12 | 开屏与首包体积偏大 | `index-*.js` ≈ 1.5MB | 7 | 已改善：非对话视图懒加载，首包约 0.89MB |
| 13 | 导图节点拖拽重排与自定义主题色 | `MindMapView.jsx` | 5 | 已完成：拖动改层级 + 5 色分支主题 |
| 14 | DeepTutor 沉浸观看/Book/Partners/CLI 等外围模块 | `PlanView.jsx`、`ai.js` | 4 | 已完成：沉浸观看、课本章节阅读、学习伙伴模式、团队/社区；托管站点以 OpenAPI + 登录会话替代本地 CLI |
| 15 | 长列表虚拟化与图谱布局 memo | 列表页 | 7 | 已完成：闪卡 80 张渐进 + 卡片/树/用户行 content-visibility 惰性渲染；图谱布局 memo |
| 17 | DeepTutor 收藏（Favorites） | `lib/favorites.js` | 4 | 已完成：笔记星标与收藏筛选，按用户隔离 |
| 16 | TeamsView 拆分为独立子组件 | `teams/` | 3 | 已完成主体：List 363 行、TeamChat 444 行、卡片/产出 135 行 |

## 已知一次性事故

- 本地验收时一次空 `PUT /api/canvas` 覆盖了本地画布数据；9 个笔记节点与 32 条自动边已恢复，1 个自定义节点无法恢复。已向用户披露。

## 复现命令

```bash
node dev/audit.mjs
node dev/cloud-harness.mjs
node --test --test-concurrency=1 --experimental-test-isolation=process dev/*-test.mjs dev/*-test.js
npm run build
npm --prefix app audit --omit=dev
git diff --check
```