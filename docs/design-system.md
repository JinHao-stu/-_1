# COISLE 共屿 · 设计系统定稿 V1.0

> 作者：C-03 设计总监 · 2026-11-21 · 状态：**Real（设计规格）/ 组件标注见 status-mark 列**
> 依据：TEAM_DISCIPLINE v3.0（D2/D5/D7/D8）· PLAN-V3 §5 UI 宪法 · global.css 已有 tokens（本文在其上定稿并增量）
> 实现栈：React 18 + framer-motion 11 + lucide-react（见 app/package.json），动效规格均给出 framer-motion 可执行参数

---

## 0. 设计宪法（不可违反，摘自用户修订令）

1. **布局骨架以两张参考图为准**：macOS 红黄绿窗口圆点、顶部中央白色 pill 模型选择栏、左侧垂直圆角图标导航栏（悬浮高亮/可展开）、大圆角**不规则形状**容器、**不对称排版**、玻璃拟态卡片、衬线大字标题 + 无衬线 UI 正文、卡片化仪表盘、右侧信息面板。用户原话："我喜欢他的不规则排版，必须模仿。"
2. **现代大厂级质感**：对标 OpenAI / Anthropic / Google。高级感只来自排版、留白、动效、材质——**禁止氛围插画**（无动漫人物、无风景渲染图）。
3. **招牌时刻**：Spotlight 式简洁输入框 → 生长展开为完整 harness 工作台（§3 分镜）。
4. **词汇纪律（D2）**：全文禁用岛屿隐喻。产品词汇锁定：知识图谱、卡点诊断、智能复习、经验卡、授权共享、匿名答疑、团队空间、学习回执、反向教学（PLAN-V3 §2）。
5. **心理纪律（D8）**：不焦虑、不贴标签、隐私掌控、AI/真人区分（§8）。

---

## 1. 设计 Tokens 定稿

> 基色沿用 global.css 已定值（保持代码与文档一致），本节为**定稿 + 增量**。增量变量清单见 §10。

### 1.1 色板（明 / 暗双主题）

**明主题「暖纸白」（默认）**

| Token | HEX | 用途 |
|---|---|---|
| `--bg-0` | `#f6f3ee` | 应用底色 |
| `--bg-1` | `#fbf9f6` | 卡片实底 / 输入底 |
| `--bg-glass` | `rgba(255,255,255,0.62)` | 玻璃卡 |
| `--bg-glass-strong` | `rgba(255,255,255,0.86)` | 玻璃强（pill-nav / 模态） |
| `--ink-0` | `#221d2c` | 主文字 |
| `--ink-1` | `#4c4560` | 次级文字 |
| `--ink-2` | `#857ea0` | 辅助文字 / placeholder |
| `--ink-3` | `#b3adc7` | 禁用 / 分隔符 |
| `--accent` | `#6f5ce0` | 极光紫 · 主强调（=生长中/未掌握） |
| `--accent-2` | `#3fc9b6` | 青绿 · 副强调（=掌握/成功） |

**暗主题「深墨」**（`[data-theme='dark']`）

| Token | HEX | 用途 |
|---|---|---|
| `--bg-0` | `#13111c` | 应用底色 |
| `--bg-1` | `#1a1725` | 卡片实底 |
| `--bg-glass` | `rgba(30,27,44,0.62)` | 玻璃卡 |
| `--bg-glass-strong` | `rgba(30,27,44,0.86)` | 玻璃强 |
| `--ink-0` | `#f0edf7` / `--ink-1` `#c7c1dc` / `--ink-2` `#918aab` / `--ink-3` `#5d5876` | 文字四级 |
| `--accent` | `#9d8cff` | 主强调 |
| `--accent-2` | `#57e0c8` | 副强调 |

**背景氛围**（唯一允许的"装饰"，无插画）：`.app-root` 双 radial-gradient（右上紫 12% / 左下青绿 12%，见 global.css），叠加 §6.4 drift-wall 光斑层。

### 1.2 语义色（知识图谱三态 + 警示）★核心

知识图谱节点/徽标/图表数据系列共用一套语义色，全产品唯一来源：

| 语义 | Token | 明 | 暗 | 视觉形态 |
|---|---|---|---|---|
| **掌握** Mastered | `--sem-mastered` | `#1f9e8c` | `#57e0c8` | 实心 8px 圆点；连线实线 |
| **未掌握 / 生长中** Learning | `--sem-learning` | `#6f5ce0` | `#9d8cff` | 实心圆点 + 呼吸外环（2s/循环）；连线虚线 |
| **证据不足** Unverified | `--sem-unverified` | `#a87a2f` | `#d9ab5e` | **虚线描边空心点**；连线点线；hover 提示"证据等级不足，暂不计入掌握" |
| **警示** Warning | `--sem-warn` | `#c25449` | `#e0796b` | 仅用于不可逆操作/错误，**禁止用于掌握度**（D8：未掌握≠错误） |
| **信息** Info | `--sem-info` | `#3f8fc9` | `#6bb3de` | 低频：中性系统提示 |

配套 soft 背景：每色 `rgba(x,x,x,0.10)`（如 `--sem-mastered-soft`）用于徽标底、图表填充。语义色**只用于图形/徽标/描边/数据系列，不作正文文字色**（明主题下对比度不足）。

设计意图（D8）：未掌握用主强调紫（"你的下一步生长点"），不用红——知识图谱永远没有"落后"的颜色。

### 1.3 字体系统（衬线 Display + 无衬线 UI，中英双语）

| 层级 | Token / class | 字体栈 | 规格 |
|---|---|---|---|
| Display（衬线大字） | `--font-serif` / `.serif-display` | `'Instrument Serif', 'Noto Serif SC', 'Songti SC', serif` | xxl 56px/1.1 · xl 40px/1.15 · lg 32px/1.2；用于开屏 wordmark、各页 H1、hero 大字（参考图的衬线大标题气质） |
| UI 正文（无衬线） | `--font-sans` | `'Inter', 'Noto Sans SC', -apple-system, 'Segoe UI', sans-serif` | title-lg 22px/600 · title 17px/600 · body 15px/400/1.65 · body-sm 13px/1.6 |
| Caption / Overline | `--font-sans` | 同上 | caption 12px/1.5；overline 11px，letter-spacing 0.08em，大写（用于卡片眉标 `KNOWLEDGE MAP`） |
| Mono（证据链/代码/ID） | `--font-mono` ★新增 | `'JetBrains Mono', 'SF Mono', Consolas, monospace` | 13px/1.6；用于 code-slots、学习回执元数据、技术标签 |

中英混排规则：中文标题用 Noto Serif SC（Instrument Serif 仅覆盖拉丁字符，自动回落）；数字统计用衬线 display 加 tabular-nums 对齐。

### 1.4 不规则圆角体系（参考图灵魂）★核心

在 global.css 既有 `--r-organic-a/b` 上扩展为五形体系。四角值取自 `{16, 24, 26, 32, 40, 64, 88}px`：

| Token | 值（TL TR BR BL） | 形态 | 用在哪 |
|---|---|---|---|
| `--r-organic-a` | `26px 64px 26px 64px` | Z 形（对角大圆） | Bento 主卡、hero 容器 |
| `--r-organic-b` | `64px 26px 64px 26px` | S 形（a 的镜像） | 与 a 相邻的次级卡（交替使用） |
| `--r-organic-c` | `64px 26px 26px 64px` | 旗形（左上大圆） | 右侧上下文面板、知识图谱详情卡 |
| `--r-organic-d` | `40px 40px 40px 88px` | 单角大笑形 | 经验卡、holo-card（右下大圆像书页翻起） |
| `--r-soft` | `24px` | 标准圆角 | 对话流消息卡、输入框内嵌块（**可读性边界不用异形**） |
| `--r-squircle` | `22px`（视觉补偿 squircle） | 超椭圆近似 | ≤120px 宽的小容器：图标按钮、缩略卡、chip |
| `--r-pill` | `999px` | 胶囊 | pill-nav、voice-pill、chips |

**使用法则**：
1. 同屏 organic 形 ≤ 2 种；a/b 镜像交替，**禁止同形直接相邻**（否则退化为普通圆角网格）。
2. 宽 < 120px 的容器禁止 organic（形变不可感知），降级 `--r-squircle`。
3. 对话消息流、长文阅读区用 `--r-soft`——异形属于"容器层"（Bento/面板/hero），不属于"内容层"。
4. 大圆角角点朝向规则：88px/64px 大角**指向页面留白侧**（右上或左下），强化不对称（如首页主卡大角在右上，因为右侧留白）。

### 1.5 玻璃拟态 / 阴影 / 边框

| 类/Token | 值 | 用途 |
|---|---|---|
| `.glass` | blur(22px) saturate(1.35) + `--bg-glass` + 1px `--line` | Bento 卡、侧栏、面板（已有） |
| `.glass-strong` | blur(30px) saturate(1.4) + `--bg-glass-strong` | pill-nav、Spotlight、模态（已有） |
| `.glass-soft` ★新增 | blur(14px) saturate(1.2) + `rgba(bg,0.45)` | hover 浮层、下拉菜单 |
| `--shadow-sm` | `0 2px 8px -2px rgba(34,29,44,.10)`（暗: `rgba(0,0,0,.40)`） | chip / 小按钮 |
| `--shadow-md` | `0 8px 24px -8px rgba(34,29,44,.14)`（暗: `.50`） | 下拉、swipe-toast |
| `--shadow-lg` | `0 24px 60px -24px rgba(34,29,44,.28)`（暗: `.60`，=现有 `--card-shadow`） | 玻璃卡 |
| `--glow-accent` | `0 0 0 1px rgba(111,92,224,.20), 0 8px 32px -8px rgba(111,92,224,.35)`（暗主题换 `#9d8cff` 系） | border-glow / 激活态容器 |
| 边框 | `--line` 1px 9% · `--line-strong` 1px 16% | 已有；玻璃卡必须有 1px line（否则大 blur 下边缘消融） |
| Focus ring | `2px accent 50% alpha, offset 2px` | 键盘可达性，所有交互元素 |

**性能红线**：同屏 `backdrop-filter` 元素 ≤ 6（glass 卡计数），超出者降级为 `--bg-1` 实底。

### 1.6 间距栅格

4px 基数：`4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80 / 96`（`--sp-1` ~ `--sp-24`）。
页面栅格：12 列，gutter 24px；中央内容区 max-width 1440px（Bento 需要横向空间）；页面安全边距 32px（窄屏 16px）。

### 1.7 动效时长与缓动（全站统一标准）

| Token | 值 | 用途 |
|---|---|---|
| `--t-fast` | 150ms | hover、按压、chip 反馈 |
| `--t-base` | 260ms | 开关、下拉、tooltip、文字入场 |
| `--t-slow` | 420ms | 面板滑入、容器形变、页面切换 |
| `--t-xslow` | 640ms | 招牌时刻阶段、holo-card 展示 |
| stagger | 列表 60ms / 文字 40ms / 卡片 60ms | 入场序列 |

| 缓动 Token | 曲线 | 用途 |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | **默认入场**（一切"出现"） |
| `--ease-inout` | `cubic-bezier(0.65, 0, 0.35, 1)` | 位移往复（侧栏展开、面板） |
| `--ease-gooey` | `cubic-bezier(0.83, 0, 0.17, 1)` | **仅**液体形变（开屏、招牌时刻） |
| spring（framer-motion） | `type:'spring', stiffness:260, damping:30` | UI 元素弹入（toast、check） |
| spring-soft | `stiffness:180, damping:24` | 大面积容器（招牌时刻用） |

法则：**入场 ease-out、退场 ease-in 且比入场快 40%**；退场一律 ≤ 180ms（离场不该被看见）。`prefers-reduced-motion` 全局降级已内置于 global.css，遵守之。

### 1.8 z-index 层级表（全站唯一来源）

| 层 | z-index | 内容 |
|---|---|---|
| 背景氛围 | 0 | drift-wall 光斑 |
| 主内容 | 10 | 各视图内容、Bento |
| 左侧图标栏 | 100 | line-sidebar（悬浮玻璃，永远可见） |
| 顶部 pill | 200 | pill-nav 模型选择 |
| 右侧面板 | 300 | 上下文面板（可收） |
| 窗口点 | 400 | macOS 红黄绿（装饰） |
| 浮层 | 500 | 下拉、glide-select 展开、warm-tooltip 锚定菜单 |
| Toast | 700 | swipe-toast |
| Tooltip | 800 | warm-tooltip 气泡本体 |
| 模态 | 900 | 授权共享确认、holo-card 弹出、导出预览 |
| 转场层 | 1000 | 开屏、Spotlight→harness 招牌时刻 |
| 自定义光标 | 1100 | target-cursor |

---

## 2. 布局系统

### 2.1 应用壳骨架（全局，参考图骨架的直接转译）

```
┌─ app-root 100vh ──────────────────────────────────────────────────────┐
│ ●●●                                    ╭──── pill-nav（z-200）────╮   │
│ (macOS 圆点,左上 20,20)                │ ◉ GLM ▾ │ Claude │ GPT │ ⌂ │   │
│                                        ╰─────── h44 · 居中 ───────╯   │
│ ┌────┐ ┌─ 中央内容区 z-10 ─────────────────────┐ ┌─ 右面板 z-300 ─┐ │
│ │L  │ │                                        │ │ 上下文 · 证据   │ │
│ │i  │ │      视图内容（不对称 Bento）            │ │ 链 · 记忆引用   │ │
│ │n  │ │      max-w 1440 · 12 列 · gutter 24    │ │ w320 · 可收     │ │
│ │e  │ │                                        │ │                 │ │
│ │72↔240│                                       │ │                 │ │
│ └────┘ └────────────────────────────────────────┘ └─────────────────┘ │
└───────────────────────────────────────────────────────────────────────┘
```

**像素定稿**：
- **macOS 窗口点**：左上 (20,20)，三枚 12px 圆 `#ff5f57 / #febc2e / #28c840`，hover 浮现 −/□/× 微图标（150ms opacity）。纯装饰，传达"桌面应用"感（参考图要素 1）。
- **line-sidebar**：left 16px，top 84px（避开窗口点与 pill），bottom 16px；收起 72px / 展开 240px 玻璃胶囊（`--r-soft` 24px 四角）。7 个图标位：首页 / 知识图谱 / 对话 / 经验 Commons / 学习回执 / 个人主页 / 设置，底部 theme 切换。
- **pill-nav**：顶部居中（top 20px），高 44px，min-width 320px，`.glass-strong` + `--r-pill`；当前模型 ● 高亮，点击下拉模型详情（能力/延迟/价格，`--t-base` 弹出，z-500）。
- **中央内容区**：动态 padding-left = 侧栏宽 + 32；padding-right = 右面板宽 + 32（面板收起时归零，420ms `--ease-inout` 联动）。
- **右侧上下文面板**：right 16px，top 84px，bottom 16px，宽 320px，`--r-organic-c` 玻璃卡；对话视图常驻（当前任务/证据链/记忆引用），其他视图可收。

### 2.2 左侧图标栏规格（line-sidebar 容器行为）

- 收起态：56×56 图标槽，当前项 = accent-soft 底 + 左侧 3px accent 竖线指示 + 图标 88% 亮（非激活 60%）；hover `--t-fast` 浮起 y-2 + `.glass-soft`。
- 展开态（hover 或点击图钉）：72→240px，`--ease-inout` 420ms；文字标签 fade+slide 入场（40ms stagger）。
- **灵动过渡**：切换视图时活动指示器沿栏**滑移**到新位置（spring 260ms，参考图"悬浮高亮"要求），非闪烁切换。

### 2.3 各页布局（不对称 Bento 法则）

**Bento 三法则**（每页强制的"不规则排版"）：
1. **大小对比 ≥ 1.6 : 1**：每页至少一组卡宽/高比 ≥ 1.6:1（如首页主卡 7 列 vs 次卡 4 列）。
2. **禁止轴对称**：网格重心偏左上或右下其一；留白侧与 organic 大圆角朝向一致（§1.4 法则 4）。
3. **organic-a/b 交替**：相邻卡镜像，形成参考图式的"细胞并列"感。

各页骨架速览（●=组件，全表见 §6/§7）：

| 页面 | 布局骨架 |
|---|---|
| 首页 | 12 列：主卡（7 列 × 2 行高，今日焦点/继续上次）+ 右列（4 列，智能复习队列 animated-list）+ 底横条（12 列矮卡，counter 统计 + 团队空间动态）。主卡 `organic-a` 大角右上 |
| 知识图谱 | 全屏画布（SVG 力导图）+ 左下筛选浮层（`organic-c`，三态 checkbox）+ 右侧详情面板复用壳层右面板。画布即页面，最大化"不规则"来自节点布局本身 |
| 对话 harness | 中央 thread（max-w 760，消息卡 `--r-soft`）+ 底部 prompt-bar（悬浮玻璃，宽 = thread+80）+ 右面板常驻（证据链 code-slots / call-chip 运行态） |
| 经验 Commons | 左侧 card-folder 归档架（固定 280px）+ 右侧 masonry 双列瀑布（卡宽 380/440 交替，`organic-d`） |
| 学习回执 | 左窄右宽：左列统计 counter（4 列）+ 右侧 scroll-expand 时间轴（8 列，日期为轴，会话条目滚动展开） |
| 设置 | cowardly-quail-47 骨架：左锚点分类导航（3 列，sticky）+ 右滚动内容（9 列，分组卡 `--r-soft`） |
| 个人主页 | spotlight-card 主卡横贯顶部（12 列 × 220px 高）+ 下方 holo-card 成就墙（水平轮播，卡 260×340） |

---

## 3. 招牌时刻分镜：Spotlight → Harness（总 960ms）★产品灵魂

**前置态（Launcher）**：全屏居中 Spotlight——640×72px，`.glass-strong`，`--r-pill`；placeholder 为 rotating-text 轮换；右端 voice-pill 语音钮；底部 mono 灰字 `⌘K 随时返回`。输入框空闲 3s → liquid-orb-editor 液化为 orb 呼吸态（§6.1-3）。

**触发**：输入 ≥1 字符 + Enter，或点击展开箭头。T0 = 触发帧。

| # | 时间轴 | 元素 | 动画（framer-motion 参数） | 缓动/时长 | 备注 |
|---|---|---|---|---|---|
| S1 | 0–80ms | Spotlight | `scale 1→1.02` 吸气预备 | spring-soft 80ms | 可感知的"屏息" |
| S2 | 80–480ms | Spotlight 容器 | 宽 `640→min(76vw,1280)`；高 `72→auto`；radius `999px→--r-organic-a`；同时 SVG feGooey 滤镜强度 4→0（短暂液化再固化） | `--ease-gooey` 400ms | **招牌帧 1**：胶囊生长为画布 |
| S3 | 240–660ms | 用户输入的文本 | FLIP：从输入框原位上浮，成为对话流第一条消息卡（y 位移 + 容器交接） | `--ease-out` 420ms | 内容连续性——字不消失 |
| S4 | 300–720ms | line-sidebar | `x: -80→0, opacity 0→1`；7 图标依次点亮，stagger 40ms | `--ease-out` 420ms | **招牌帧 2**：左翼滑入 |
| S5 | 360–620ms | pill-nav | `y: -24→0, opacity 0→1`——视觉上从 Spotlight 顶端"析出"落位 | spring 260ms | **招牌帧 3**：顶栏析出 |
| S6 | 420–960ms | 中央 Bento 卡组 | `y: 24→0, opacity 0→1, blur 8→0`，stagger 60ms × 4 张 | `--ease-out` 420ms | 内容浮出（首页态） |
| S7 | 480–900ms | 右侧上下文面板 | `x: 60→0, opacity`；内部元素 stagger 50ms | `--ease-out` 420ms | 右翼合拢 |
| S8 | 660–960ms | prompt-bar | 原输入框"底边"脱离生长中的容器，落位为对话区底部常驻输入（voice-pill + glide-select 就位） | spring 300ms | **输入框转世**：入口即工作台入口 |
| S9 | 960ms | AI 首响应 | thinking-orbs 启动；响应完成时 click-spark 一次 | — | 状态无缝交接 |

**叙事**：一个输入框分裂生长为整座工作台——顶栏从中析出（S5）、侧栏从左翼展开（S4）、输入框自己转世为对话输入（S8）。"简洁入口展开为 harness"的物理化演绎。
**可中断**：转场中 Esc → 全部反向 240ms 回 Launcher。**Reduced-motion**：整体替换为 120ms cross-fade（§1.7 全局钩子）。

---

## 4. 开屏动画 Storyboard（总 2.5s，克制、无插画）

| # | 时间轴 | 画面 | 动画规格 |
|---|---|---|---|
| P1 | 0–300ms | 纯 `--bg-0`，drift-wall 以 30% 亮度缓入 | opacity 0→0.3，`--ease-out` |
| P2 | 300–1100ms | **logo-loop**：双环无限符号（∞）SVG 描边，stroke 渐变 紫→青绿 | `stroke-dashoffset` 循环，800ms/圈，line cap round |
| P3 | 1000–1500ms | "COISLE" **split-text** 逐字入场（40ms/字，y 16→0 + opacity） | "共屿"二字随后 260ms 淡入，衬线 xxl |
| P4 | 1500–1900ms | tagline **blur-text**："全智能学习与科研 harness" | `filter: blur(8)→0` + opacity，`--t-base` |
| P5 | 1900–2500ms | 双环收拢 **liquid-gooey** 液化为单颗 orb → 沿贝塞尔曲线（控制点偏右上）飞向屏幕中下 → **落定即形变为 Spotlight 输入框**（圆角长出，placeholder 就位） | `--ease-gooey` 600ms |

**接缝设计**：P5 的 orb 落点 = Launcher Spotlight 的最终位置——开屏 logo 物理上"变成"了输入框（logo-loop → liquid-gooey → Spotlight 一条动画线）。这是 §3 招牌时刻的前置铺垫：入口是 logo 化的。
**跳过**：任意时刻点击/按键跳过（D8 不强留）。**Reduced-motion**：直接呈现 P4 终态 500ms。

---

## 5. 生成式 UI 模式（对话内嵌可交互卡）

### 5.1 卡片信封协议（消息流一等公民）

```jsonc
{
  "type": "kg-snapshot | quiz | citations | chart | receipt-fragment",
  "id": "card_01H...",          // 可引用、可导出到回执
  "status": "Real | Minimal | Planned",   // D4：每卡必标
  "evidenceLevel": "L1-L5",     // D3：结论类卡必标
  "payload": { ... },
  "actions": [ ... ]            // 卡内可执行动作（如"在图谱中打开"）
}
```

### 5.2 四种内嵌卡规格

| 卡 | 尺寸 | 渲染 | 交互 |
|---|---|---|---|
| **知识图谱快照卡** | 320×200 | SVG 力导缩略图；节点按 §1.2 三态着色；当前讨论节点 accent 描边脉冲 | 点击"在图谱中打开"→ 路由到图谱页并定位；节点 hover 出 warm-tooltip（先修关系） |
| **小测卡 quiz** | 全宽（thread 内 100%） | 题干衬线 17px + 2–4 选项（`--r-squircle` 选项行） | 选中即锁定：答对 spring-check + peek-rating 自评入口；答错微震 + 显示 K1–K8 归因标签 + "讲给我"快捷按钮（接入四模式） |
| **引用卡 citations** | 消息尾折叠行，展开 100% | 每源一行：`[L3 ●●●○○] 标题 · 期刊/会议 · DOI/arXiv 链接`；未核验源标 `[未核实]` 灰chip | hover 展开 abstract 预览（`--glass-soft`，z-500）；点击开原文新页签 |
| **图表卡 chart** | 480×300 | **refine-frame 精修动画**：0–300ms 线框骨架 → 300–800ms 数据点逐个落位（stagger 40ms）→ 800–1200ms 边框光扫 + 轴标签浮现 | 数据可导出 CSV；图例 hover 高亮系列（用 §1.2 语义色） |

### 5.3 AI 思考可视化（thinking-orbs + thought-line）

- **运行中**：消息位先出 **thinking-orbs**——3 颗 10px 玻璃 orb 环绕运行（半径 18px，1.2s/圈）+ 下方 **thought-line**：细线串联的推理步骤节点实时点亮（`探针① → 假设更新 → 检索 L2 证据 → 组织回答`），每步 400ms 淡入。
- **完成**：整组折叠为一行 `思考过程 ▾`（保留可展开——学习回执的透明性要求，AI 做了什么必须可回看）。
- 步骤文案来自 harness 的 Intent Router / Policy Check / Evidence Verification 真实事件（D4：不演假步骤）。

### 5.4 加载态（参考 github.com/csdjk/loading-motion-skill）

首屏 skeleton 用 240ms 呼吸 shimmer（`--line` 色阶）；图谱布局计算中用 logo-loop 微缩版 16px 内联；禁止 spinner 转圈（廉价感）——所有等待都有"正在做什么"的文案（thought-line 兜底）。

---

## 6. 【纪律 D7】必用组件全量映射表（46 项，一项不少）

> 格式：组件 | 用在哪 | 具体交互 | 备注（含 status-mark 标注）
> status-mark 全局规则：Real=当前 sprint 实现 / Minimal=简化版先行 / Planned=占位规范。

### 6.1 aiuxplayground 灵感（8 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **liquid-gooey** | 开屏 P5（logo→orb→输入框形变）；招牌时刻 S2（胶囊液化生长） | SVG feGooey 滤镜，两容器间 blob 过渡 | **全站仅此两处**（§9 自审 #6）；`--ease-gooey` |
| **card-folder** | 经验 Commons 左侧归档架 | 点击文件夹 → 卡片堆 3D 层叠展开（y 位移 + rotateX 12°，stagger 50ms）；再点回收 | 归档维度：学科 / 验证次数 |
| **liquid-orb-editor** | Launcher Spotlight 空闲态 | 无输入 3s → 输入框液化为 orb 呼吸态（scale 0.96↔1，2.4s 循环）；任意按键/hover 瞬间恢复 `--t-fast` | 提示"可以说话"，衔接 voice-pill |
| **transitions-dev** | 全局视图路由切换 | 新视图 `y:12→0 + blur 6→0 + opacity`，旧视图 180ms 快退 | `--ease-out` 320ms；对话视图保留滚动位置 |
| **itshover-com** | 首页 magic-bento 卡、Commons 经验卡 hover | 鼠标跟随光斑（radial-gradient at --mx/--my）+ 2° tilt（perspective 800px） | 移动端禁用；`--t-fast` 跟随 |
| **thinking-orbs** | 对话流 AI 思考态 | 见 §5.3 | 与 thought-line 成对出现 |
| **citations** | 对话消息尾引用源 | 见 §5.2 引用卡 | L1–L5 徽标 + `[未核实]` 灰 chip（D3） |
| **granular-consent** | 设置→记忆权限 | Fact / Lesson / Pattern 三类记忆分列；每条记忆行内开关：谁可见 / 过期时间 / 删除；改动即时生效 + swipe-toast 确认 | 默认全私有（D8） |

### 6.2 reactbits 文字动画（5 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **tech-text** | 首页 hero 副标签（mono overline：`KNOWLEDGE MAP · 实时同步`） | 单色扫描线扫过文字，循环 4s，hover 触发即时重扫 | **全站仅此一处**（自审 #1：装饰性最强，越界即删） |
| **split-text** | 开屏 "COISLE"（P3）；各页 H1 衬线大字进入 | 逐字 y16→0 + opacity，40ms/字 | 页面级仅首屏一次，不重复播放 |
| **blur-text** | 开屏 tagline（P4）；页面副标题 | `blur 8→0` + opacity，260ms | 静态终点，不循环 |
| **circular-text** | 个人主页头像外圈 | "LEARNING RECEIPTS · VERIFIED ·" 环形文字 24s/圈 缓旋 | **仅此一处**；半径 = 头像 + 20px |
| **rotating-text** | Launcher Spotlight placeholder | "今天想弄懂什么？/ 卡在哪一步了？/ 想验证一个猜想？" 2.8s/词 上翻 | 克制的引导，不催促（D8） |

### 6.3 动画（5 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **scroll-expand** ★必须 | 学习回执页时间轴；Commons 卡流 | 回执条目随滚动从 48px 折叠行展开为 200px 详情块（高度 + opacity，`--ease-out` 420ms，IntersectionObserver 触发） | 展开态读回执结构：我问了什么/AI 做了什么/我完成了什么 |
| **electric-border** | 对话中**正在运行**的 Agent 任务卡（call-chip 展开态） | 运行中流光描边（conic-gradient 旋转 2s）；完成即熄灭转普通 border | 仅运行态，静默界面零流光 |
| **logo-loop** | 开屏 P2；全局加载微缩态（§5.4） | 双环 ∞ 描边循环 | 品牌资产：∞ = 学习-验证无限循环 |
| **target-cursor** ★选定场景 | **知识图谱节点悬停探索** | hover 节点 → 自定义十字准星光标（z-1100）+ 该节点全部先修链路高亮（其余降 20% 透明度） | 探索感来自信息密度，不来自装饰 |
| **click-spark** | 关键确认动作：spring-check 勾选、经验卡收藏、授权成功 | 6 粒 spark 200ms 放射 | 仅确认类点击，普通导航不加 |

### 6.4 组件（10 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **drift-wall** | 全局背景 z-0 | 两团大 blur 光斑（紫/青绿各一）60s 周期极慢漂移，opacity 明 0.5 / 暗 0.35 | transform 动画（不用 filter），reduced-motion 下静止 |
| **line-sidebar** | 壳层左导航（§2.2） | 72↔240px 展开；活动指示器 spring 滑移；hover 浮起 | 图标 lucide-react |
| **animated-list** | 首页智能复习队列；团队空间动态流 | 列表项 y16→0 依次入场（60ms stagger）+ hover 行整体 x4 位移 + `.glass-soft` | 复习队列标"建议"不标"逾期"（D8） |
| **magic-bento** ★必须 | 首页能力卡网格 | 不对称 Bento（§2.3 法则）；itshover 光效联动；点击以 transitions-dev 进对应视图 | 四入口：知识图谱 / 卡点诊断 / 智能复习 / 团队空间 |
| **card-nav**（可选） | 个人主页区块导航 | 卡片式锚点：点击平滑滚动到对应区块，卡随滚动高亮 | 优先级最低，时间不足可弃（用户标注"可选"） |
| **pill-nav** ★必须 | 顶部模型选择（§2.1） | 多模型切换：GLM / Claude / GPT / 本地；下拉显示能力·延迟·价格；当前模型 ● 指示 | `.glass-strong`；切换后 toast 确认 |
| **holo-card** | 成就卡系统：学习满时长 / 考研里程碑 / 贡献护照升级 → **自动弹出**自定义全息卡（z-900 模态） | 3D tilt（±8°）+ 光栅扫过 + "收藏"stamp 落章动画 → 收入个人主页卡片墙 → 墙内水平轮播（scroll-snap） | 弹出时机：达成当下，非推送回顾（D8：庆祝不打扰——出现一次，可关闭） |
| **spotlight-card** | 个人主页主卡 | 鼠标位置锥形光照亮卡面（掌握数据 / 贡献护照摘要），光外区域压暗 15% | 灯光隐喻=回执透明性：看清楚你的数据 |
| **border-glow** | 当前激活会话卡；正在生成的消息卡 | `--glow-accent` 呼吸（2s/循环，仅激活态） | 与 electric-border 分工：glow=焦点，electric=运行 |
| **counter** | 学习回执统计、个人主页数据、Commons 贡献护照 | 数字滚动（1.2s，`--ease-out`，tabular-nums）；进页触发一次 | 示例：本周专注 12.5h · 图谱节点 342 · 帮助 17 人 |

### 6.5 微组件（17 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **refine-frame** | 图表卡（§5.2） | AI 生成图表的精修动画：线框→落点→光扫定稿 1.2s | 传达"生成过程"而非瞬出 |
| **thought-line** | thinking-orbs 下方（§5.3） | 推理步骤节点实时点亮 | 步骤来自真实 harness 事件（D4） |
| **voice-pill** ★必须 | Launcher 输入框右端 + prompt-bar 集成 | 按住变录音态（红色内芯波纹，`--t-fast`）；松开转写文本进输入框 | webkitSpeechRecognition，失败静默降级 |
| **prompt-bar** | 对话视图底部输入区 | 悬浮玻璃条：文本域自适应高（max 5 行）+ 左 glide-select + 右 voice-pill / 文件 / 图谱引用按钮 | 气质对标 prompt-kit.com |
| **swipe-toast** | 全局轻提示：导出成功 / 卡片验证次数+1 / 权限已修改 | 右下角滑入（x 48→0），3s 自动滑出 | 消息分级：info / success(`--sem-mastered`) / warn |
| **bell-toggle** | 设置→提醒 | 订阅/复习提醒开关，**默认关闭**（D8 明令）；切换时铃铛 8° 微摆一次 | 开启需二次确认文案（防误触焦虑） |
| **call-chip** | 对话内召唤专家子 Agent | 输入 `@` 或点击 chip → 展开专家列表（论文检索员 / 数据核对员 / 文献综述员）→ 选中后 chip 化运行（electric-border 包裹 + 进度） | 单主 Agent 原则：子 Agent 按需、可见、可停 |
| **status-mark** | 全局：每个功能卡 / 数据模块右上角 | Real（青绿实点）/ Minimal（紫空心点）/ Planned（灰虚线圈）三态徽标；hover 出 warm-tooltip 解释 | D4 纪律的 UI 化——诚实标注 |
| **glide-select** | prompt-bar 上方：四模式 | 讲给我 / 带我做 / 帮我做 / 一起创——滑块指示器 glide 移动到选中项（spring 260ms）；"带我做 vs 帮我做"选择记入回执 | 作业场景默认 Guide（PLAN-V3 锁定） |
| **swipe-row** | 设置→记忆管理列表 | 行左滑出 编辑/删除（红色侧 80px），右滑出 固定；越界阻尼回弹 spring | 记忆=用户资产，操作必须可及 |
| **wake-slider** | 开屏后首次进入（或夜间整理完成后晨间） | 横滑确认"查看昨夜整理"→ 展示夜间记忆整理摘要（合并/去重/衰减条数） | 用户主动唤醒，系统不弹窗（D8） |
| **code-slots** | 引用卡 / 回执 / 右面板证据链 | L1–L5 证据等级槽位：`L3 ●●●○○`（实心=达标）；hover 出 warm-tooltip 各级定义 | 与 status-mark 并列的"诚实 UI"件 |
| **fuse-button** | 经验 Commons："复用到我的图谱" | 按下后经验卡与目标图谱节点做融合动画（两元素位移→重叠→光闪→合一，640ms） | 完成即出现在个人图谱，回执记一条 |
| **warm-tooltip** | 全局术语解释 | hover 400ms 延迟出现，`--glass-soft`，最大宽 280px，含 K1–K8 / L 等级 / 三态色图例解释 | 系统内一切 jargon 皆可解释 |
| **spring-check** | 反向教学验证通过 / 小测答对 | 勾画 stroke 动画（200ms）+ 整体 scale 1→1.08→1 弹跳 | 掌握点亮 = 全产品最悦耳时刻 |
| **peek-rating** | 掌握自评：小测卡完成时 / 图谱节点详情 | 卡角 "自评掌握度" hover 展开 1–5 圆点（spring 逐个弹出）；选择后 spring-check 确认 | **AI 评分与自评并列显示，自评优先**（D8 不贴标签） |
| **hold-button** | 授权共享确认 | "长按确认授权"800ms：按住环形进度填充，中途松手回弹取消；完成 → click-spark + toast | 物理延迟=心理确认（不可逆操作专属） |

### 6.6 uiverse（1 项）

| 组件 | 用在哪 | 具体交互 | 备注 |
|---|---|---|---|
| **cowardly-quail-47** | 设置页整体骨架 | 左锚点分类导航 + 右滚动内容区（§2.3） | 源：uiverse.io/Faizuddinq/cowardly-quail-47；**落地时以原组件形态为准 `[待核对]`**，并按本系统 tokens 重皮肤（圆角/玻璃/色板强制统一） |

### 6.7 气质对标参考（4 源，不直接抄代码）

| 参考 | 借什么 |
|---|---|
| **prompt-kit.com** | prompt-bar / thread / 消息操作（复制/重试/分支）的克制交互范式 |
| **github.com/assistant-ui/assistant-ui** | harness 对话架构：消息编辑、分支重生成、暂停生成的信息结构（Generative UI 分发模式） |
| **github.com/csdjk/loading-motion-skill** | 加载动画库：shimmer/进度/骨架的节奏感（§5.4 已落地为规范） |
| **threeui.com** | 深度与光影的"贵"感分寸：阴影层级 + 玻璃边线（**不引入 3D 场景**，D2 无氛围渲染） |

---

## 7. 页面清单与信息架构

```
开屏 Splash（2.5s，§4）
 └─ Launcher · Spotlight 输入（§3 前置态）
     └─ 主工作台 Shell（§3 招牌时刻展开）
         ├─ 首页 Home          ├─ 对话 harness Chat
         ├─ 知识图谱 Map        ├─ 经验 Commons
         ├─ 学习回执 Receipts   ├─ 设置 Settings
         └─ 个人主页 Profile
```

| 页面 | 布局（§2.3） | 所用组件（●=D7 清单项） | 关键交互 |
|---|---|---|---|
| **开屏** | 居中单焦点 | ●logo-loop ●split-text ●blur-text ●liquid-gooey ●drift-wall | 点击跳过；orb→输入框接缝 |
| **Launcher** | 居中单焦点 | ●rotating-text ●liquid-orb-editor ●voice-pill ●wake-slider（首次） | Enter 触发招牌时刻；⌘K 返回 |
| **首页** | 不对称 Bento：7+4+12 列 | ●magic-bento ●itshover-com ●animated-list ●counter ●tech-text ●status-mark ●transitions-dev | 能力卡进四视图；复习队列标"建议" |
| **知识图谱** | 全屏画布+左下筛选+右面板 | ●target-cursor ●peek-rating ●warm-tooltip ●border-glow（选中节点） ●circular-text（无） | 三态筛选；先修链路探索；节点自评 |
| **对话 harness** | thread 760px + prompt-bar + 右面板 | ●prompt-bar ●glide-select ●voice-pill ●thinking-orbs ●thought-line ●citations ●code-slots ●call-chip ●electric-border ●border-glow ●swipe-toast ●click-spark + 四种生成式卡（§5） | 四模式切换记入回执；证据链右面板常驻 |
| **经验 Commons** | 归档架 280px + masonry | ●card-folder ●fuse-button ●hold-button ●counter（贡献护照） ●itshover-com ●status-mark | 逐条授权共享；复用融合进图谱 |
| **学习回执** | 左统计 4 列 + 右时间轴 8 列 | ●scroll-expand ●counter ●code-slots ●swipe-toast（导出） | 会话条目滚动展开；导出 PDF |
| **设置** | 左锚点 3 列 + 右内容 9 列 | ●cowardly-quail-47 ●granular-consent ●bell-toggle ●swipe-row ●status-mark | 记忆权限默认私有；提醒默认关 |
| **个人主页** | 顶 spotlight 横卡 + 成就墙 | ●spotlight-card ●holo-card ●circular-text ●counter ●card-nav（可选） | 成就卡自动弹出→收藏→卡片墙轮播 |

---

## 8. 用户心理考量（纪律 D8 落地清单）

| 原则 | 设计落点（可验收） |
|---|---|
| **不焦虑** | 无 streak 火焰/连续打卡 UI；复习队列措辞"建议"非"逾期"；未掌握=紫色"生长中"非红色（§1.2）；空状态文案："今天没有待复习的内容"（不加"别偷懒"类措辞）；bell-toggle 默认关闭 |
| **不贴标签** | 诊断结果一律称"当前假设"（可修正）；peek-rating 自评与 AI 评估并列且自评优先；画像卡片带"编辑我的画像"入口（swipe-row） |
| **隐私掌控感** | 记忆默认私有；granular-consent 逐条控制（谁可见/过期/删除）；授权共享用 hold-button 800ms 长按（物理确认）；共享预览实时显示 k-匿名脱敏效果（所见即所发） |
| **AI/真人区分** | 匿名答疑：真人回答带青绿描边"真人"徽标，AI 回答带模型名 pill（与 pill-nav 同源）；学习回执硬性分列"AI 做了什么 / 哪些是我自己完成"两栏，绝不合并 |
| **主动建议不打扰** | call-chip 需用户召唤才出现子 Agent；wake-slider 用户主动滑开才看夜间整理；holo-card 庆祝只弹一次可关闭 |

---

## 9. 自审记录（D5 Grill-Me，交付前对抗性质询）

**Q1：哪个组件映射最牵强？**
A：`tech-text`（§6.2）——装饰性最强、信息含量最低，场景是凑出来的"hero 副标签"。处置：**限定全站仅一处**，并给降级方案：若实现效果与大厂克制气质冲突，替换为普通 mono overline（视觉规格不变，仅去扫描动画）。次弱：`circular-text`（同样限一处）。

**Q2：哪里可能违反参考图布局？**
A：风险一：Bento 网格天然趋对称 → 已立"三法则"（§2.3：大小比 ≥1.6:1、禁轴对称、a/b 镜像交替）并在每页骨架中显式标注列宽。风险二：对话页 760px 居中 thread 是大厂惯例但参考图是全幅不对称 → 保留 760px（可读性优先，参考图的对話页本就未提供），用右面板 320px + prompt-bar 加宽 80px 制造不对称重心。

**Q3：哪里可能违反"现代大厂气质"？**
A：liquid/gooey 类效果最容易变"玩具感"。处置：gooey 全站仅 2 处（开屏接缝 + 招牌时刻 S2），electric-border 仅运行态，border-glow 仅激活态，click-spark 仅确认动作——**静默界面上零特效**。动效总预算：任意 1s 内并行动画 ≤ 4 组。

**Q4：招牌时刻的失败模式？**
A：最脆弱环节是 S2 的 gooey 形变与 S6 Bento stagger 的时间窗重叠（420–480ms）可能造成视觉竞争。处置：S6 起点 420ms 晚于 S2 主体（80–480ms 的后 60%），且 Bento 入场带 blur 消散作为"次级事件"柔化重叠；若实测拥挤，S6 整体 +120ms（分镜预留弹性）。fallback：FLIP 布局动画失败时退化为 transitions-dev 页面切换（永远可用）。

**Q5：z-index / 层级有冲突吗？**
A：custom cursor（1100）高于转场层（1000）——故意：招牌时刻期间光标不消失。tooltip（800）低于模态（900）：模态内 tooltip 由模态容器自带（局部层叠上下文），已在规范中隐含，实现时注意不要用全局 fixed tooltip。

**Q6：性能红线？**
A：backdrop-filter 同屏 ≤6（§1.5）；drift-wall 用 transform 位移（不动画 blur 值）；知识图谱节点 >500 时降级为 canvas 渲染（SVG 上限）。reduced-motion 全局钩子已在 global.css，所有新动效必须走 token（§1.7），禁止内联硬编码时长。

**Q7：岛屿词汇清查？**
A：全文已扫描：无"岛/迷雾/潮汐/航标/桥/漂流瓶/群岛/涨潮/岛民"等词（产品名 COISLE 共屿为品牌专名保留）。所有机制表述使用 PLAN-V3 §2 词汇表。

**Q8：哪些标注了不诚实风险？**
A：cowardly-quail-47 的具体形态无法离线核实，已标 `[待核对]`（D3），落地前必须打开 uiverse 源页核对；未核实的第三方组件一律不得声称"已适配"。

---

## 10. 给实现者（C-04/C-05）的交接说明

**global.css 需增量补充的 tokens**（本文定稿、代码尚未含）：
- 语义色：`--sem-mastered / --sem-learning / --sem-unverified / --sem-warn / --sem-info`（明暗各一套，§1.2）
- 圆角：`--r-organic-c / --r-organic-d / --r-squircle`（§1.4）
- 阴影：`--shadow-sm / --shadow-md`（`--shadow-lg` 即现有 `--card-shadow`，建议改引用名）；`--glow-accent`
- 玻璃：`.glass-soft` 类
- 字体：`--font-mono` 栈
- 动效：`--t-fast/base/slow/xslow`、`--ease-out/inout/gooey`（§1.7）
- 间距：`--sp-*` 系列（§1.6）

**优先级**：招牌时刻（§3）+ 开屏（§4）为 P0（产品灵魂）→ magic-bento / line-sidebar / pill-nav 壳层 P0 → 对话 harness + 生成式卡 P1 → 其余视图 P2。所有组件实现后回填 §6 表格 status-mark 列（Real/Minimal/Planned），审计官按表逐项核对（D6/D7）。
