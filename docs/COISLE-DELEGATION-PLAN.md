# COISLE 委派清单（2026-12-01 · v6.0.0）

## 0. 当前状态（已核实）

- 线上 <https://coisle-3b1z9etuvpl.qoder.zone> = 仓库 `main` `e31ddf9`；`/api/health` → `version: 6.0.0`。
- 向锐钰这批 17 个提交（v14 → v17.1，+5401 行）已发布上线，含知栖 v14、全站会话主干 v15、总账 P0 修复 v16、四账掌握 v17、课程回执 v17.1。
- 已确认修掉（代码证据）：
  - M-1 同会话刷掌握 → 需跨日证据（`functions/mastery.mjs` `days.size >= 2`），并拆出 immediate / hintDependency / transfer / retention 四账。
  - M-4 出题绕过节奏 → `/api/assessment/create` 现在按 pending/cooldown/dailyCap 返回 409/429（`functions/routes.mjs:3257`）。
  - R-2 plan 导入无 CAS → 409 `PLAN_VERSION_CONFLICT`。
  - T-3 `streaming` 不清 → 多条收尾路径都置 false（`ChatView.jsx:1267/1345/1548/1638/1653`）。
- 仍未修 / 待验证：
  - **C-1 硬编码人设仍在**：`functions/lesson.mjs:716` `LEARNER_BASE_PROFILE`、`functions/lesson-prompt.mjs:17` `LESSON_AUDIENCE`。
  - **C-4 课程作答仍未写掌握**：`/api/teach/lesson`（`functions/routes.mjs:2842-2873`）只生成不判分；线上数据「被教 11 节 / 掌握度作答 0 次」是直接证据。
  - **测试门很窄**：`dev/audit.mjs` 只跑 `cloud-harness`（247），`dev/` 下 81 个测试文件其余约 80 个不在门内；`dev/ui-protocol-test.mjs` 有 2 条过期断言（未知块现在降级为 prose，测试仍断言丢弃）。

## 1. 只能你本人干（6 条，不可委派）

1. **换密钥**：2026-11-22 在聊天里暴露过的那把百炼 Key，去控制台删除并新建。新 Key 只填进站长后台，不要贴进任何对话/仓库。
2. **站长安全与配额**：设置站长密码 / TOTP；定公共 API 的每日与每月上限（当前 qwen-plus，7 天约 20 万 token）。
3. **真实用户试用**：找 1–2 个考研同学用一周，只给使用、不给代码；回收「哪里讲不清、哪里判错」。
4. **产品取舍**（别人替不了）：① 讲题四步（猜测→协作→迁移→课前诊断）的先后；② 考研数学优先还是全科；③ fallback 课是否领域化到 ≥4 套。
5. **站点范围**：现在是 selected（必须 Qoder 登录），要不要对外开放。
6. **真实数据验收**：亲自做一节完整课，确认「掌握度作答 0→>0」「错题作业出现」「课前诊断卡出题」。不通过就不算修好。

## 2. 可立刻委派（连同验收标准一起发）

| # | 任务 | 负责人 | 验收标准 | 主要文件 |
|---|---|---|---|---|
| A | 补全审计门：audit 遍历 `dev/*-test.mjs` 全跑 | 1 人 / 半天 | 本地全绿；任一测试红则 audit 红 | `dev/audit.mjs` |
| B | 修过期断言：未知块改为降级 prose | 1 人 / 10 分钟 | `ui-protocol-test` 22/22 | `dev/ui-protocol-test.mjs:38,327` |
| C | 打通课程→掌握（最高优先） | 1 人 / 1–2 天 | 做完一节课，掌握度作答 +N、里程碑计数变化 | `functions/routes.mjs:2842`、`functions/lesson.mjs`、`app/src/components/ai/Questionnaire.jsx` |
| D | 去硬编码人设：改用真实 facets + 最近错题 | 1 人 / 1 天 | 两个不同画像学生拿到不同讲解 | `functions/lesson.mjs:716`、`functions/lesson-prompt.mjs:17` |
| E | 409/429 当正常态：课前诊断说明「先答完手上这题」 | 1 人 / 2 小时 | 不再写 console.error，有可读提示 | `app/src/views/chat/*`、`app/src/lib/ai.js` |
| F | 云端/本地一致性：逐路由对照 | 1 人 / 半天 | 关键路由两边都有；行为一致 | `functions/routes.mjs`、`server/index.js` |

## 3. 委派红线（原样写进每个 prompt）

- 不删现有路由、组件、交互；先加后删。
- 改 `functions/` 必须同步 `server/index.js`；新增接口补 `dev/cloud-harness.mjs` 用例。
- 不改 `VERSION`（发布人统一递增）；提交用各自 GitHub 邮箱；禁止 `--no-verify`。
- 密钥、Token、个人笔记内容不入库、不进测试数据、不进提交信息。
- 改完 `node dev/audit.mjs` 全 PASS 才允许推送。
- 不要碰 `coisle-fix`、`coisle-latest` 两个并行工作树。

## 4. 发布流程（谁发布谁执行）

`git pull --rebase` → `node dev/audit.mjs` → `prepare_site`（新 actionId；`projectRoot=coisle`、`webDirectory=app/dist`、`functionDirectory=functions`、`databaseAccess=read_write`、沿用原 `schemaRef`）→ `publish_site` → 验证 `/api/health` 版本号与页面行为 → 更新本清单状态。