# ADR 0001 · 是否复用 Redacted App 桌面代理资产

- 状态：Accepted（2026-11-30）
- 决策人：COISLE owner
- 证据：`/Users/xiangruiyu/Downloads/README.md`（资产说明）、ECC architect 只读评估、当前仓库 `docs/ARCHITECTURE-V5.md`

## 背景

朋友提供了一份 macOS Electron AI 代理的匿名化解包快照说明：Electron 主进程/Preload/Renderer、Agent Coordinator、Local Exec Daemon、Computer Use Helper、Apple Messages、1Password、会议录音、插件、自动更新、深链。说明本身明确：

- 不是完整源码仓库，缺少 monorepo、锁文件、构建脚本、测试；
- 无 `.app`、`app.asar`、`dist/`，所有 Mach-O 已去签名；
- 后端域名被替换为 `example.invalid`，服务端与鉴权缺失；
- 当前快照不能运行、不能重新构建、不能作为开发起点。

## 决策

1. **不复制、不运行、不再分发该资产的任何源码、二进制、Helper、`.node`、配置或资源。**
   原因：无 LICENSE/授权、去签名、ASAR 完整性不匹配、来源不可核实；复制会把供应链风险带进 COISLE。
2. **不引入“云端 → 本机执行”协议。**
   COISLE 的信任模型是本地优先、单用户、可审计；远程后端下发本机命令与之直接冲突。
3. **不新增 Computer Use、Messages、1Password、会议录音、自动更新、深链触发执行。**
4. 只借鉴三个设计模式，作为未来桌面版的约束，不落代码：
   - 类型化能力目录 + 执行前二次校验；
   - 逐次审批 + requestId 幂等 + 审计账本；
   - 执行面与编排面进程隔离（一次性子进程，父进程死亡即回收）。

## 现在做什么

- 保持现有边界：浏览器/本地 HTTP → `server/index.js` → vault 原子写/`.trash`；MCP 只走远程 HTTP/SSE；技能/插件只注入文本，不执行代码。
- 如果将来要加“本机工具”，先满足以下全部条件，再做最小骨架：
  1. 至少 3 个真实、重复的本机动作场景；
  2. 首版只做只读 + `open` + 写/删（可回滚），不做任意 shell；
  3. 动作级审批卡显示实际参数、cwd、影响路径、是否可回滚；
  4. 本地路由增加启动时令牌；云端同路径返回 `501 LOCAL_ONLY`；
  5. 事件账本记录 proposed/approved/denied/executed/failed/rolled_back，且可回滚；
  6. 路径逃逸、符号链接、审批过期、requestId 重放、输出上限有测试；
  7. 已决定桌面分发（Electron/Tauri）且有 OS 级沙箱与安全维护者。

## 后果

- 短期少一个“操控电脑”的卖点，但保留本地优先与可审计的差异化。
- 资产仅作为架构参考，不进入依赖、构建或发布链路。
- 若未来条件满足，按 `server/local-exec/` 多小文件拆分实现，复用 `server/vault.js` 的 `pathFor / writeFileAtomic / trashFile`，不新写路径校验。

## 参考

- 资产说明：`README.md`（用户提供，不在本仓库）
- 当前威胁模型：`docs/ARCHITECTURE-V5.md` §3
- 现有工具目录：`functions/agent-runtime.mjs`、`functions/mcp-broker.mjs`
- 现有事件账本：`functions/events.mjs`、`server/index.js`
