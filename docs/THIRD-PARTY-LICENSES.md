# 第三方组件与许可账本

任何复制、改编或行为复刻的第三方代码、prompt、素材都必须登记在此。未登记项由 `dev/audit.mjs` 的许可证门禁阻断。

复用方式定义：

- **reuse**：原样复用代码或素材，保留版权头与 NOTICE。
- **adapted**：复用结构并修改，文件头注明来源与修改。
- **behavioral**：只研究交互与工作流，独立重写，不复制代码/prompt 原文。
- **reference**：仅阅读文档，不产生衍生代码。

## 登记表

| 来源 | 版本/日期 | SPDX | 复用方式 | 产物 | NOTICE |
|---|---|---|---|---|---|
| DeepTutor（HKUDS） | 研究于 2026-11 | Apache-2.0 | behavioral / adapted | 学习闭环、主动考核、练习与掌握路径思路 | 未直接复制源码；如后续复用需在文件头保留 Apache-2.0 |
| OpenMausBot | 研究于 2026-11 | 未核验 | behavioral only | 专家团群聊交互、成员状态、交接概念 | 未复制代码/prompt；许可证确认前只做行为研究 |
| grokbot | 研究于 2026-11 | 未声明 | reference only | 群聊信息层级参考 | 不复用任何代码或素材 |
| ReactBits | 已引入（bits 目录） | MIT + Commons Clause | adapted | Dock、PillNav、BellToggle、Counter 等 | `app/src/components/bits/` 内保留来源注释 |
| shadcn/ui | 设计参考 | MIT | reference / adapted | Command/Combobox 风格选择器、AI Elements 布局 | 样式为独立实现 |
| Tesseract.js | 7.x | Apache-2.0 | reuse（依赖） | 图片/扫描 PDF OCR | 依赖声明 |
| pdfjs-dist | 4.x | Apache-2.0 | reuse（依赖） | PDF 文本与渲染 | 依赖声明 |
| mammoth | 1.x | BSD-2-Clause | reuse（依赖） | DOCX 文本提取 | 依赖声明 |
| framer-motion | 11.x | MIT | reuse（依赖） | 动效 | 依赖声明 |
| KaTeX | 0.19 | MIT | reuse（依赖） | 数学公式 | 依赖声明 |
| lucide-react | 0.45x | ISC | reuse（依赖） | 图标 | 依赖声明 |
| docx | 9.x | MIT | reuse（依赖） | 导出 Word | 依赖声明 |

## PPTX 解析

`app/src/lib/parse-file.js` 使用浏览器原生 `DecompressionStream('deflate-raw')` 与自写 ZIP 目录解析读取 `ppt/slides/*.xml`，未引入第三方 ZIP 库。

## 审核流程

1. 新增来源 → 在本表登记 SPDX 与复用方式。
2. 代码中保留来源注释（reuse/adapted 必须）。
3. 运行 `node dev/audit.mjs`；门禁要求本表存在且包含登记行。
4. 无许可证项目严禁复制源码、prompt 原文、插图或品牌素材。