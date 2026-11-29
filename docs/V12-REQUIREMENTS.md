# COISLE V12 · 逐条需求台账（2026-11-29）

> 规则：**一条需求一个编号，不合并、不压缩**。状态只写：待办 / 进行中 / 已完成 / 受阻。
> 本文件是执行与验收的唯一对照表；后续每轮完成的条目会在这里改状态并附证据。

## A. 你这次原话直接拆出的条目

| # | 你的要求（逐条） | 现状 | 本轮动作 / 归属 |
|---|---|---|---|
| R01 | 网易云目前仍被拦截 | 待办 | 浏览器域代理 + 站内播放器（A 组） |
| R02 | 播放器 UI（之前给过）要出现在“灵动岛”，不是出现在浏览器 | 待办 | 岛内嵌播放器，去掉悬浮播放器（A 组） |
| R03 | 内置浏览器不能只输网址，要能输入文字直接搜索 | 待办 | 地址栏=搜索框，站内结果页（A 组） |
| R04 | 很多网站拦截我们；AI 伴看对有字幕/无字幕视频都解析不了 | 待办 | 阅读模式/代理/字幕双通道（A 组） |
| R05 | 把 Excalidraw 原有的“印记/品牌”全部删除 | 待办 | 去水印/品牌角标（B 组） |
| R06 | Excalidraw 必要的原有功能都加上 | 待办 | 引入官方库能力（B 组） |
| R07 | 把 Excalidraw 并到思维导图的画布，并打通两者 | 待办 | 同一画布双模式（B 组） |
| R08 | 音乐岛 UI 很丑 | 待办 | 玻璃播放器重做（A 组） |
| R09 | 音乐不要只支持网易云 | 待办 | 多源：本地/URL/QQ/酷狗/Spotify 外链等（A 组） |
| R10 | 好好研读其他需求；以前给的压缩包和 UI 要照搬 | 进行中 | 台账 + 逐条执行；压缩包受阻见 R68 |

## B. 内置浏览器与 AI 浏览

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R11 | 内置浏览器可搜索，本站内查询不跳外部 | 待办 | 站内搜索页 + AI 结果汇总（A 组） |
| R12 | 安全链接问题，网易云等加载/解析歌曲失败 | 待办 | 代理/反盗链 referer + 音频解析（A 组） |
| R13 | UI 参考 Excalidraw、Mermaid 官方 | 待办 | B 组 |
| R33 | 内置浏览器不像浏览器；必须输网址；搜索框不可用；不智能 | 待办 | 地址栏搜索、标签页、历史、书签（A 组） |
| R34 | 像手机浏览器 + AI 操控搜索 + 人工接管；学美团/Chrome；全能 AI 爬虫/脚本 | 待办 | Agent 浏览模式 + 接管条（A 组） |
| R35 | 浏览器动态效果差（Safari 加号弹出感） | 待办 | 动效重做（A 组） |
| R36 | 视频解析：有/无字幕都伴看不了；无久看提醒/起身活动 | 待办 | 字幕双通道 + 久用提醒（A 组） |
| R67 | UI 必须使用 designbookmark 等动效组件（列表见 R14） | 待办 | C 组 |

## C. UI / 动效组件（逐条列出，全部要落地）

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R14 | 必须使用以下动效组件（每一个都要有真实落点）：Date range、Dust delete、Thinking sphere、Storage meter、Mention picker、Invite people、Focus mode、Spring dropdown、File drop、Command button、Morph island、Swipe deck（闪卡展示栏）、Springy input、Parallax ticket（二维码）、Prompt box、Ghost suggestion、Expand card、Stat card、Loading to success、Dynamic menu、Command palette、Tag input、Password strength（站长）、Detent dial、Checkbox list、Agent steps、Hold button、Boarding pass（对话卡片）、Marker text（批注）、Notification stack、Wheel picker（计时）、Tool approval（科研/编程）、Voice input、Cart button、Undo button、Glass player、AI task list、Morph popover、Music toggle | 待办 | C 组：按组件逐个移植（保留弹簧参数，换 COISLE 色/字/圆角） |
| R15 | 音量调控与模型思考强度 UI 不好看（对比度/色彩），要对齐一流设计；环境音与音乐栏不统一 | 待办 | C 组 + A 组 |
| R21 | UI 全局套用 ReactBits / Recraft / shadcn / designbookmark，**至少 20 个** | 待办 | C 组 |
| R30 | 思考强度条要有特效（Claude Code/Codex/Google 风格），不是短线 | 待办 | C 组（antigravity 像素选择器，见 R76） |
| R76 | 模型思考强度使用 `Duoasa/antigravity-quantum-pixel-picker` | 待办 | C 组 |
| R71 | 站长仪表盘按参考图（Peymen 风）一模一样：欢迎、统计卡、曲线、环形、交易/用户表、快捷操作 | 待办 | D 组 |

## D. 对话 / 输入框 / 侧栏

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R28 | 追问像 ChatGPT：引用气泡在输入框上方累积，点开可编辑 | 待办 | C 组 |
| R29 | Agent 输入斜杠出现命令/skill（Claude Code 式）；全局搜索 | 待办 | C 组 |
| R31 | 点侧边栏加号会闪退；只能点历史加号新建对话 | 待办 | C 组 |
| R32 | 侧边栏与对话记录违和、历史框突兀；动态效果差；缺归档/在新对话打开/专家团接力 | 待办 | C 组 |
| R43 | 首页输入框 AI 与全局 AI 切换页面就消失；对话记录与草稿不持久 | 待办 | C 组 |
| R44 | 聊天侧边栏不能缩回 | 待办 | C 组 |
| R45 | 聊天里的思维导图不能缩放/拖动/编辑；不能帮写文件；批注意见不行 | 待办 | C 组 + B 组 |
| R46 | 右侧栏不智能/不美观；缺侧边 AI 对话（右滑抽屉，多对话） | 待办 | C 组 |
| R47 | 复杂问题全链路未打通；不能委托专家团并返回（像 ChatGPT 跳 Work/Codex） | 待办 | 主线程 + D 组 |
| R54 | 输入框不智能 | 待办 | C 组 |
| R57 | 主 Agent 不能调用对话历史（只有全删）；不能在侧栏召唤工具/skill | 待办 | C 组 |

## E. 思维导图 / 画布 / Obsidian

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R38 | 思维导图 AI 整理很乱，不像导图/画板；不智能 | 待办 | B 组 |
| R39 | 知栖卡片“灵感”点击无反应；链路未接 | 已修复（待实测） | Room/PalaceCanvas 的 ask 增加空提示兜底与直接 navigate(chat,{prompt}) 通道 |
| R40 | 笔记渲染有问题；右键基本没用 | 待办 | B 组（笔记域） |
| R41 | 完整复刻 Obsidian 所有功能 + 丰富插件市场（可接 Obsidian 插件） | 待办 | B 组（分阶段，先核心） |
| R42 | 不能随意拖动框、缺右键、命令要记、无 AI 帮忙写端口 | 待办 | B 组 |
| R48 | 思维导图拥挤；拖拽弹内容框，不自由 | 待办 | B 组 |
| R65 | 思维导图参考幕布；右键功能少；不能嵌入图片/文稿 | 待办 | B 组 |
| R66 | 自由画布差（曲线不能弯）；照搬 Excalidraw + Mermaid | 待办 | B 组 |
| R05–R07 | Excalidraw 去印记、补功能、并入思维导图画布 | 待办 | B 组 |

## F. 教学 / 实验 / 游戏 / 日程

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R22 | 讲题内嵌图溢出，不能缩放/自由编辑（像 ChatGPT 生图） | 已完成 | UiDocument `ZoomFrame`：图/图表可 50%–300% 缩放、拖动、1:1 复位；`blocks.css` 限制溢出（app/src/components/ui/UiDocument.jsx、blocks.css） |
| R23 | 输入实验总是固定实验；交互弱；新用户不知道实验存在 | 已完成 | `pickLessonExperiment` 按概念选 clt/regression/bayes/projectile/model/自建；`lab_library` 实验库入口卡 + ExperimentLibrary 一键试玩；LabCard 四步闯关（functions/lesson.mjs、components/labs/**） |
| R24 | 讲课仍讲不懂；学生定位：无知/懒/易分心/想得浅/不强制不动/劝说无效/没想法/理解力不足 | 已完成 | 课程强制“预测→操作→观察→挑战”；分步动作 ≤2 步/块；课后强制作业与背诵（functions/lesson.mjs） |
| R25 | 必须配图、游戏、作业 | 已完成 | `validateLesson` 新增 homework 模态；CLT/经济/通用课程均含 svg+sim+game+plan_tasks；测试 33/33（dev/lesson-test.mjs） |
| R26 | 小游戏太简单/黑色幽默/数理幽默，不好玩 | 已完成 | 真实沙箱 HTML：market_shop/mayor（目标利润/满意度+分数反馈）与 plinko_challenge（目标槽/得分/分布）；MiniGame plinko 增加 12 球挑战（components/labs/games/**、blocks/MiniGame.jsx） |
| R63 | 讲课不按对话/思考流输出，经常截断；上游返回但渲染卡住 | 已完成 | `LESSON_LIMITS` 块数≤24、单块正文≤2600、总文本≤12000；超长 prose 按段落切块、steps>2 拆块；UiDocument 每 8 块分段渲染（functions/lesson.mjs、UiDocument.jsx） |
| R64 | 讲课不能把学生当傻子直观讲；无图片/无 B 站视频内嵌（风控） | 已完成 | 视频建议只接受 bilibili/youtube/baike/wiki 真实 host（无 id 时用官方搜索页/百科页，不编造）；图/公式/视频/游戏按讲解顺序排放（functions/lesson.mjs） |
| R69 | 对话里嵌入真实 HTML 小游戏（开源游戏包/网页游戏）；经济学开商店/当市长 | 已完成 | sandbox iframe（allow-scripts、无 same-origin、CSP connect-src none）渲染 market_shop/mayor/plinko_challenge；内置 HTML 目录，模型只能选 id（components/labs/SandboxFrame.jsx、games/**、MiniGame.jsx） |
| R70 | 严厉老师：强制写题、课后作业/背诵、按课表作业排日程 | 已完成 | `buildHomeworkSchedule` 生成 3 练习+2 作业+2 背诵并避开 plan.courses；`plan_tasks` 卡一键写入现有 /api/plan/import；本地/云端 lesson 路由读取现有 plan 数据（functions/lesson.mjs、routes.mjs、server/index.js、UiDocument.jsx） |

## G. 闪卡 / 成就 / 批注

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R16 | 闪卡鸡肋、成就无用；要展示栏、个性化动画闪卡、展示墙、可撕开效果；充分调研开源 | 已完成（本轮） | 闪卡页新增「卡片墙」：可拖拽卡堆（Holo 光感/翻面/左右拖动）+ 缩略墙 + 撕角动效；见 views/cards/cards-wall.css |
| R27 | 本机批注无用且丑 | 待办 | C 组（Marker text 重做） |
| R49 | 闪卡写死、平面、无展示墙、问题不变；个性化动画卡；撕袋；调研 | 部分完成 | 已完成卡片墙/拖拽/撕角；AI 个性化生成质量与「撕袋」深度动效仍待观察 |

## H. 灵动岛 / 音乐 / 计时

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R50 | 环境音与悬浮球重复；不要悬浮球，并入灵动岛 | 待办 | A 组 |
| R51 | 音效不好；允许导入 MP4/网易云；岛内嵌网易云；缩小后音符波形 | 待办 | A 组 |
| R52 | 网易云风控；只支持网易云；要支持各种网页嵌入并保留特效 | 待办 | A 组 |
| R53 | 计时器到点闹钟声；时钟并入灵动岛；闹钟时岛特效 | 待办 | A 组 |

## I. 主 Agent / 专家团 / 市场

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R55 | 主 Agent 很差：找资料导入、派专家团都不行；达不到 personal agent | 待办 | 主线程 + D 组 |
| R56 | 调研 Google/ChatGPT/Claude/Mistral 的主 Agent | 待办 | 主线程（调研 + 方案） |
| R58 | 专家团内置浏览器（group bot 式云电脑/云端浏览器），每人一个 | 待办 | D 组 + A 组 |
| R59 | 编程对齐 Claude Code；科研查文献；知网风控人工解锁 | 待办 | D 组 |
| R60 | 插件市场没做好：全站共享 + 独立沙箱；未达 group bot | 待办 | D 组（市场已完成后端，补沙箱/授权） |
| R61 | 主 Agent 委派是群里轮流回答/扯皮；instruction 不好；不灵活 | 已改进 | 路由 JSON 增加 assignments，成员只做分到的一件；默认最多 2 位；@everyone 例外 |
| R62 | Bot 设置应独立沙箱、与系统断开；科研/编程差 | 待办 | D 组 |

## J. 站长 / 管理

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R71 | 站长仪表盘按参考图一模一样；知道每个人登录消息 | 已完成（本轮） | 新增 AdminDashboard：欢迎/4 统计卡/趋势线/用量环/成员表/最近动态/限额；真实接口 |
| R72 | 成员管理 | 已完成（本轮） | 仪表盘成员表 + 详情 + 「管理」面板（状态/日限/备注） |
| R73 | 用户控制：限制使用、注销用户 | 已完成（封禁/限流；注销待接） | restrictions 文档 + /api/admin/users/:id/restriction + 对话/结构化/专家团统一拦截；注销仍缺账号体系 |
| R74 | 限流设置：全站限流、API 限流 | 已完成（全站/个人） | 仪表盘可改日/月请求与 Token；个人日限由 restrictions 执行 |
| R75 | 所有能想到的管理功能都要有并反映在仪表盘 | 已完成（主项） | 成员/用量/限额/日志/缓存/TOTP/封禁；注销与审计导出等继续补 |

## K. 链路 / 全局 / 素材

| # | 要求 | 现状 | 动作 |
|---|---|---|---|
| R17 | 逐字逐句执行，不许压缩合并 | 进行中 | 本台账 |
| R18 | 链路设计参考世界顶尖论文与一流链路，把全站串起来、智能（像 ChatGPT/Claude 子产品串联） | 待办 | 主线程（Director + 专家团 + 工具总线） |
| R19 | 不投毒、不走捷径，尽快完成 | 进行中 | 全局 |
| R20 | 全面自查 bug（不止你列的）；不能编程/运行；科研烂 | 待办 | 主线程（bug 清扫批次） |
| R37 | 系统写死（instruction+Python），不主动、不懂人；要 AI 主动发现/理解 | 待办 | 主线程（主动引擎） |
| R68 | 利用所有上传压缩包/素材，可照搬 | **已读取（截图参考）** | 两个包实际是 **55 张截图**（问题现场 + ChatGPT 能力示例），已解包到 `/tmp/coisle-refs` 并作为 A/B/C/E 组的视觉参考；`/Users/fjakamacbook/...` 五条旧路径不存在。 |

---

## 本轮执行顺序（先打地基，再逐项点亮）

1. **A 组浏览器/岛/音乐/视频**：R01–R04、R08–R12、R33–R36、R50–R53。
2. **B 组 Excalidraw/Mermaid/脑图画布**：R05–R07、R13、R38–R42、R48、R65–R66（Obsidian 复刻分阶段）。
3. **C 组动效组件 + 对话 UI**：R14–R15、R21、R27–R32、R43–R46、R54、R57、R67、R76。
4. **D 组站长仪表盘 + 专家团/市场/主 Agent**：R47、R55–R62、R71–R75。
5. **E 组教学/实验/游戏/日程**：R22–R26、R63–R64、R69–R70。
6. **主线程**：R16/R49 闪卡展示墙、R18/R20/R37 链路与 bug 清扫、R39 知栖、集成验收。

> 每完成一条，把状态改为“已完成”并在后面括注证据（文件/接口/截图）。没有证据的条目不改成完成。