# 五视角走查与 60 秒闭环审计

审计对象：v5.28.0（本地/云端同一套前端与 Function）。方法：代码路径核对 + 组件/契约测试 + 已部署站点路由核对。没有真实设备录屏的部分会明确标注。

## 共同链路

第一次进入的 60 秒目标：提问 → 讲解 → 一题考核 → 笔记/卡片。

| 步骤 | 入口 | 证据 | 状态 |
|---|---|---|---|
| 提问 | 对话首页 Composer / 快捷问题 | `ChatHome.jsx` QUICK、`Composer.jsx` | 通过 |
| 讲解 | 默认 `guide`，可切 `teach/solve/visualize` | `app/src/lib/ai.js` MODES + MODE_RULES | 通过 |
| 考核 | 聊天内 quiz 卡转服务端探针；计时球主动出题 | `ChatQuizCard → /api/assessment/create → GradedProbeCard` | 通过 |
| 笔记/卡片 | 消息动作「存为笔记」「生成闪卡」 | `ChatView.saveAsNote`、`SedimentCard` | 通过 |

## 新手

- 有种子笔记与卡片时，首页直接给出「最近笔记 / 今日」而不是空屏：通过。
- 无模型时：Composer 与主动出题都会提示去设置，不会伪造回答：通过。
- 风险：`解题/可视化` 是新模式，首次用户可能不知道；它们在模式选择器内且带提示，可接受。

## 备考者

- 到期卡、截止日、掌握度路径集中在「伴学计划 / 闪卡」：通过。
- 计时球跨页持续，结束自动出题；可关闭自动考核：通过（`focus-timer-test`、`GlobalFocusDock`）。
- 本地与云端都提供 SSE 群聊（本地 harness 已验证 status/message/done 事件）：通过。

## 研究者

- 文献检索生成服务端签名快照；结论核验必须引用外部来源：通过（`research.mjs`、`/api/verify/adversarial`）。
- 本地笔记只作线索，不单独构成外部证据：通过（`verification-test`）。
- 风险：对抗核验是规则级（覆盖/否定/数值/独立域名），不是全文语义审稿；页面文案需保持「证据不足」措辞，不宣称已证明。

## 教师

- 课本导入按标题拆章、逐章交给 AI 讲透并出题：通过（`textbook-test`、伴学计划「课本」）。
- 个性化讲解风格注入 lesson 与聊天：通过（`lesson-session` persona）。
- 风险：章节概念是本地规则抽取，不保证专业术语完整；应在讲解前展示章节标题供确认（当前已可看到章节列表）。

## 管理员

- 入口只在 `#admin`/快捷键；未认证 `GET /api/admin/auth` 不暴露是否已初始化：通过。
- PBKDF2 + HMAC 12 分钟令牌、登录限速、Origin 校验：通过（`site-admin-test`、cloud harness）。
- 可选 TOTP：通过（RFC 6238 向量测试）。
- 日志哈希链，篡改会标记异常：通过（`site-logs-test`）。
- 逐用户用量明细：通过（`/api/admin/users/:id`）。
- 用量写入改为 `updated_at` CAS 重试，并发测试验证两次并发请求会累加为 2：通过。

## 结论

五类用户都能在不学习后台概念的情况下完成主链路；用量原子累加与本地团队 SSE 平权已补齐，其余计划项具备可复核实现与测试。