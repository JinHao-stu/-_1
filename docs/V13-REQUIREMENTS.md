# COISLE V13 · 21 图反馈逐条台账（2026-11-29）

> 每条独立编号，不合并。状态：已修复 / 进行中 / 待办。证据只写真实文件或实测。

| # | 反馈（逐条） | 状态 | 落点 / 证据 |
|---|---|---|---|
| V13-01 | “已在本机保存”胶囊与整体不协调、按钮出现不流畅 | 已修复 | 保存胶囊改为成功后 2.6s 短暂出现（不再常驻 158px）；SwipeToast 改为底部纵向弹簧入场、无横向滑动（ChatView.jsx / SwipeToast.jsx） |
| V13-02 | “更多”按钮太大、排版丑 | 已修复 | 顶栏「更多」高度 34、行高 36、宽 72/208，圆角随高度收敛（DynamicMenu.jsx / ChatView.jsx） |
| V13-03 | HoldButton 文字重叠（按按储清…） | 已修复 | 基底文字按进度反向裁剪，两层不再叠字（HoldButton.jsx） |
| V13-04 | 侧栏 AI 不灵动；应右侧推出、可随意调宽；prompt 要复刻 ChatGPT | 已修复 | 右侧弹簧滑入、320–760px 拖拽记忆宽度、线程切换/持久化、输入自动聚焦；选区「分枝」与「插入引用」双向打通主对话（SideAI.jsx / side-ai.css / SelectionToolbar.jsx） |
| V13-05 | 侧栏 AI prompt 字体/提示重叠 | 已修复 | 移除独立 ghost 行与大“复制上一条”，提示并入输入区 |
| V13-06 | 分享 UI 丑；希望邮件草稿或站内分享协作 | 已修复 | 分享弹窗新增「站内链接」：摘要/口令/邀请编码进 URL 片段，零后端、可离线；打开后自动导入并请模型复述问题、指出证据缺口、给下一步；同时保留邮件草稿（share-link.js / ChatView.jsx / Shell.jsx）。链接无法撤回，界面已明说 |
| V13-07 | 调用失败 `contentBatch is not defined` | 已修复 | 变量提到 try 外，finally 安全 stop（ChatView.jsx） |
| V13-08 | 点停止按钮模型不停止 | 已修复 | stop 立即 abort、失效本轮 token、复位 streaming/sending |
| V13-09 | 思考强度面板太大/丑/布局差 | 已修复 | 面板 300×295、模型列表 + 量子像素三档滑杆（低/中/高）+ 管理入口；实测展开不遮挡输入框（ModelSelector.jsx / ai.css） |
| V13-10 | / 与菜单只是跳转，不能直接选 skill/领域/MCP | 已修复 | 加号菜单内联展开技能/插件/领域，空态给真实入口，不再跳设置（PlusMenu.jsx） |
| V13-11 | 音量改坏；希望用本机/浏览器转写或可配 API | 已修复 | 岛内音量单列可用；语音转写支持设置里绑定 OpenAI 兼容 whisper 配置（sttProfileId/sttModel），无配置时明确提示（SoundPane.jsx / SettingsView.jsx / routes.mjs） |
| V13-12 | 生成式 UI 不能点/保存/缩放/编辑/加函数/3D/带图提问 | 已修复 | 图表可交互：2D 缩放/平移/拖点/函数编辑、3D 曲面旋转缩放、参数数字框、复制/SVG/存画布/存导图/带图问 AI；新增 plot3d 协议（plot-studio.js / PlotBlock.jsx / PlotChart.jsx / ui-protocol.mjs） |
| V13-13 | 记忆宫殿功能丢失，只剩傻 AI 按钮 | 已修复 | 知栖恢复内容层：阅览室三页可新增/编辑/标记/重置，卡片与灵感可送进对话，格子进度合并阅读与闪卡（palace/content.js / Room.jsx / PalaceCanvas.jsx） |
| V13-14 | 音乐面板渲染失败（竖排文字重叠、音量坏） | 已修复 | 声音面板单列、导入块不再压磁贴；真实音频受网易云风控时明确说明（SoundPane.jsx / island.css） |
| V13-15 | 计时右侧与表盘不同步；表盘要像真表 | 已修复 | 表盘 25:00 与右侧滚轮 25 同步；刻度/内阴影/进度环；实测开始/停止与岛胶囊倒计时一致（TimerPane.jsx / IslandBar.jsx） |
| V13-16 | 浏览器不如 Tabbit/Orbit；要 agent 浏览器/任务模式 | 已修复 | 任务模式：拆解→检索→读 3 页→结构化「结论/下一步/限制/来源」，可复制/存笔记/转老师；结果可「继续深挖」再跑一轮（多轮任务）。保留 AI 浏览与人工接管；明确不做无人值守连续点击（TaskMode.jsx / BrowserView.jsx） |
| V13-17 | 思维导图按钮全点不动、无新建、不能切换/分屏 | 已修复 | 思维导图文档库：新建/切换/重命名/删除、分屏双文档与互链、右键完整菜单、图片/文稿嵌入（doc-library.js / SplitView.jsx / MindMapView.jsx / OutlineView.jsx） |
| V13-18 | 滑动卡一滑就跳过，没有真实反馈 | 已修复 | 左滑=待复习、右滑=记得，真实调用 reviewCard 评分 |
| V13-19 | 录音/计时/生成/协作需要岛内小而精动效（islandcn） | 已修复 | 按下回弹、计时胶囊进度线+呼吸图标、均衡器、换页 blur 入场、live 呼吸点；尊重 reduced-motion（island.css / IslandBar.jsx） |
| V13-20 | 个人主页能力标签/画像像占位；成就劣质；下方大片空白 | 已修复 | 重做成就墙：真实进度条、四层筛选、稀有/收下/卡面奖励、解锁日期（AchievementWall.jsx / achievement-wall.css）；能力标签取 plan.mastery |
| V13-21 | 打赏设置应只有站长可见；用户只看到二维码/文案 | 已满足 | Settings 打赏区仅 canAdmin 渲染；普通用户只看到 SocialStrip 二维码与文案；管理端新增站长专属打赏卡 |
| V13-22 | 专家团：模型/MCP/skill 设置不要跳页；Bot 独立沙箱；Bot 浏览器；大总管派单；对齐 GrokBot | 已修复 | 团队内联沙箱（模型/MCP/技能/插件/浏览器/角色指令）、每 Bot 私有记忆与浏览器、大总管跨团队派单；构建 + harness 246/246（TeamSandbox.jsx / TeamBrowser.jsx / teamchat.mjs / team-runner.mjs / routes.mjs） |
| V13-23 | 管理端功能少：警告/封禁/风控/巡检 AI/登录消息/风格统一 | 已修复 | 管理端警告/限制/封禁/解除、备注与日志、诊断巡检 AI（无模型时明确 aiError）、登录消息、站长打赏卡与统一样式（AdminDashboard.jsx / site-admin.mjs / routes.mjs） |
| V13-24 | 全局 AI 要 SuperAgent：规划/提醒/强制老师/操控全站；/ 不要只跳 | 已修复 | SuperAgent 真实动作：专注开始/停止、老师模式、本机提醒、批量待办写入计划（自然语言与 ACTION:add_todos）、/专注 /复习；多步计划以单轮动作执行，不做无人值守连续操作（intents.js / reminders.js / GlobalAssistant.jsx） |
| V13-25 | 教学仍高高在上，要当学生什么都不懂；小游戏/视频内嵌/开源游戏素材 | 已修复 | 课程强制零基础契约 + 详细讲解链；4 款开源游戏逐一接入（2048/汉诺塔/Nim/生命游戏，含许可证/来源/概念映射）；实验前置；已有 7 类游戏、实验库、真实视频建议（lesson-prompt.mjs / lesson.mjs / open-source.js / ExperimentLibrary.jsx） |
| V13-26 | 思维导图大纲要对齐幕布全部功能；Mermaid 官方全功能自由编辑 | 已修复 | 大纲右键完整、Mermaid 15 类图表与导入解析扩展、图片/文稿嵌入、分屏；mindmap 7/7 + canvas 58/58（MindMapView.jsx / MermaidStudio.jsx / mindmap.js） |
| V13-27 | 记忆架构参考“参考思路”与 archify，补齐模型记忆 | 已修复（v1） | 新增四层记忆（工作/语义/情景/程序）、写入闸（密钥/越权指令拒绝、去重合并）、衰减检索、归档/体检；上下文引擎接入层级与安全过滤；设置页显示四层与体检（memory-system.mjs / context-engine.mjs / SettingsView.jsx） |
| V13-28 | 专家团能力与主站互通，但各自沙箱；主管可安排团队 | 已修复 | 专家团能力与主站互通、各自沙箱；主管可安排团队并回同一条对话（teams.mjs / teamchat.mjs / TeamsView.jsx） |

> 状态会在每条完成后更新；没有代码或实测证据的不改“已修复”。