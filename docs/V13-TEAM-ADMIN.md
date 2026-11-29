# COISLE V13 · 专家团独立沙箱、Bot 浏览器与大总管 / 管理端补齐

> 状态纪律：Real = 已有代码与实测；Minimal = 可用但只覆盖主路径；Planned = 未做。
> 本文对应 2026-11-29 的 21 图反馈中「专家团 / 管理端」部分。

## 1. 专家团独立沙箱（Real）

每个 Bot 的配置挂在 `team.members[]` 上，互不影响；团队级 `skillIds` 保留为共享技能，兼容旧数据。

| 字段 | 作用 | 代码 |
|---|---|---|
| `profileId` | 这个 Bot 独立模型 | `functions/teams.mjs:normalizeTeam` |
| `instructions` | 独立角色指令 | 同上 |
| `skillIds` | 私有技能；与团队共享技能合并后注入 | `functions/routes.mjs:skillsForMember` |
| `pluginIds` | 私有插件；只注入选中的插件 | `pluginsForMember` |
| `mcpServerIds` | 私有 MCP 沙箱；留空沿用全站目录，选了只暴露选中的 server | `mcpForMember` |
| `browser` | 是否允许使用自带浏览器 | `buildMemberChatPrompt` / `buildMemberDmPrompt` |
| `memorySharing` | `private` / `team`（预留） | `normalizeTeam` |

- 团队内设置不再跳设置页：`TeamSandbox.jsx` 直接读写团队，模型 / MCP / 技能 / 插件 / 浏览器 / 指令全在团队页内完成；MCP 也可以在这个面板里直接添加。
- 群聊输入框对齐 GrokBot：附件、@成员、`/skill`、`/mcp`、`/plugin`、`/model`、模型 chip、发送与停止；附件先落成团队来源，后续轮次仍可检索。
- 产物互通：笔记、任务、文件、团队来源仍走全站/团队同一套存储，不因沙箱隔离而分裂。

## 2. 每个 Bot 的内置浏览器（Real / Minimal）

- 前端：`app/src/views/teams/TeamBrowser.jsx`（团队页右侧「浏览器」tab）。
- 后端：`POST /api/teams/{id}/browser`，动作 `search` / `read` / `save`；云端与本地 `server/index.js` 对齐。
- 每个 Bot 独立会话：标签、检索记录、历史与阅读页按成员分开；切换 Bot 不会串上下文。
- 闭环：`检索 → 打开结果读正文 →「带回群聊」` 会先写入 `team.sources`（带 `memberId`），再把标题 / 链接 / 摘录填进群聊输入框，确认后发送。
- 用户接管：阅读模式 ↔ iframe 网页模式可切换；禁止内嵌的站点会明确提示，并提供系统浏览器入口。
- 边界：读页沿用 `web-tools.mjs` 的公开站点白名单；不在白名单的域名会明确失败，而不是假装读过。
- 参考：Tabbit / Orbit 的 agent browser + task mode（Bot 主导检索、用户随时接管）。

## 3. 大总管（supervisor）（Real）

- 默认存在：`team.supervisor = { enabled, name, profileId, instructions }`，旧数据未声明时默认开启。
- 入口：团队地图 / 左侧成员列表 / 群聊顶部「大总管」，直接进入 `memberId=supervisor` 的独立线程。
- 链路：`handleTeamChat` → `buildSupervisorPrompt` → 只输出 JSON 计划 → `parseSupervisorPlan` 校验团队/成员 id → 复用 `executeTeam`（runTeam 同一执行器）→ `buildSupervisorSynthesisPrompt` 合并 → 结果回同一条对话。
- 输出：调度说明 + 每个团队的结果 + 最终合并；最终答复强制 5 行回执（任务 / 派单 / 产出 / 证据与来源 / 下一步）。
- 失败明确：计划解析失败、目标团队不存在、成员失败、合并失败都会在消息与 `supervisor.error` 中写明，不会静默成功。

### 架构参考（落在 prompt 与代码注释）

- Anthropic, *How we built our multi-agent research system* (2025)：orchestrator-worker，主 agent 只做规划、委派、合并。
- OpenAI Agents SDK handoffs：控制权在 agent 间显式转移，必须有可校验目标（这里用 `teamId` + `memberIds`）。
- Wu et al., *AutoGen* (arXiv:2308.08155)：多 agent 会话 + 可编排发言者。
- Hong et al., *MetaGPT* (arXiv:2308.00352)：用 SOP 约束角色，降低互相扯皮。
- DeepSeek Harness「大内总管调度司」：主 agent 拆单 → 按角色派单 → 共享黑板 → 5 行回执。
- 代码注释位置：`functions/teamchat.mjs` 的 supervisor 段落。

## 4. 专家团 UI（Real）

- 去掉参考产品的蓝色强调框：`teams.css` 的 `--tw-accent` 改为墨色，focus ring 改为中性描边；状态色（绿/橙/红）只表达运行状态。
- 右侧新增「沙箱」「浏览器」两个 tab；「应用」里的模型/MCP/技能入口全部改为团队内操作。
- 成员状态、运行状态、失败重试、文件预览、黑板、收件箱、协作记录保留。
- 所有新按钮都有真实动作：切模型、保存 Bot、添加 MCP、检索/读页/入库、带回群聊、启动/停止、警告/解除。

## 5. 管理端（Real）

| 需求 | 实现 |
|---|---|
| 成员管理 | 仪表盘成员表、搜索、用量、详情、管理面板 |
| 警告 / 限制 / 封禁 | `restrictions` 增加 `warned`；管理面板可选正常/警告/限流/封禁并填备注 |
| 解除与备注 | 成员行「解除」+ 管理面板「解除全部限制」；备注显示在成员行并写入日志 |
| 全站诊断巡检 AI | `POST /api/admin/diagnose`：抽样日志/用量 → 规则结论 → 模型归纳；无模型或模型失败时返回 `aiError`，规则结论仍可用 |
| 登录消息可见 | 仪表盘「登录消息」卡：成功/失败、账号、时间、拒绝码；仅站长可见 |
| 打赏设置仅站长 | 设置页原本已 `canAdmin` 门禁；仪表盘新增站长专属打赏卡（标题/文案/二维码/开关）。普通用户只看到二维码与文案 |
| 风格统一 | `admin-dashboard.css` 收敛旧卡片圆角/边框/阴影，与仪表盘同一套视觉 |

## 6. 验收

```bash
export PATH="$PWD/.tools/node/bin:$PATH"
npm run build
node dev/cloud-harness.mjs        # 246/246 passed
COISLE_DATA=/tmp/coisle-g PORT=8791 node server/index.js
```

实测（2026-11-29，本地 + Mock OpenAI 兼容模型）：

- 团队沙箱：`GET /api/teams/:id/apps` 返回 1 个模型、1 个技能、1 个插件、1 个 MCP；成员返回 `profileId / skillIds / pluginIds / mcpServerIds / browser / memoryCount`。
- 大总管派单：发「请安排其他团队检索…」→ 计划选中「科研攻坚组」→ 复用 `executeTeam` 执行 → 同一条 supervisor 线程收到调度说明、团队结果与 5 行回执。
- Bot 浏览器：DuckDuckGo 检索返回真实结果；维基百科读页返回 6000 字正文；非白名单域名明确失败；来源入库后可被 `/api/teams/:id/sources` 读到。
- 管理端：警告 + 备注写入并出现在 restrictions；解除后 restrictions 清空；诊断返回 findings/headline/sampled，Mock 模型可用时返回 AI 归纳。

## 7. 未完成 / 边界

- Bot 浏览器的站点覆盖仍受 `web-tools.mjs` 白名单限制；任意站点读页需要单独的安全评审（Planned）。
- 浏览器会话历史目前只在前端内存中，刷新页面后重置（Minimal）；未做跨设备持久化。
- 大总管跨团队派单是串行执行（Minimal）；并行 fan-out 与预算控制未做。
- 账号注销仍依赖 Qoder 账号体系（Planned）；管理端只做限制/封禁/警告。