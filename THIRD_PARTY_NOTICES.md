# 第三方软件与素材声明

本仓库包含或移植了以下第三方作品。原始版权与许可声明如下。

## dsh-palace（记忆宫殿）

- 项目：dsh-palace — DeepSeek Harness 的读书插件（Memory Palace / 记忆宫殿）
- 作者：feolhn 与 dsh-palace contributors
- 源地址：https://github.com/feolhn/dsh-palace
- 许可：MIT License
- 使用范围：`app/src/views/palace/` 下的宫殿画布视觉与交互（无限格子、平移缩放、拖拽换位、合并分组、阅览室三页、轴测投影与电弧、月亮进度环、AI 光球）及 `app/src/assets/palace/` 下的水彩图标，基于其 `src/client/palace/` 与 `vendor/icons/` 移植并适配 COISLE 的数据层与设计 token。
- 水彩图标原设计：来自 dsh-palace 作者致谢的设计负责人 @bbhh1226 的原型（Discussion #40），随 dsh-palace 以 MIT 许可提供。

```
MIT License

Copyright (c) 2026 dsh-palace contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
## Excalidraw（自由画布）

- 项目：Excalidraw — Virtual whiteboard for sketching hand-drawn like diagrams
- 作者：Excalidraw contributors
- 源地址：https://github.com/excalidraw/excalidraw
- 许可：MIT License
- 使用范围：`app/package.json` 依赖 `@excalidraw/excalidraw@0.18.1`；`app/src/views/mindmap/ExcalidrawCanvas.jsx` 直接渲染官方 React 组件，提供自由绘制、框选/多选、缩放平移、键盘（删除/复制/粘贴/撤销）、图片与导出能力。COISLE 仅通过官方 props、自定义 MainMenu 与 CSS 隐藏第三方品牌入口，未修改或冒充其源代码；MIT 归属保留在本文件中。

```
MIT License

Copyright (c) 2020 Excalidraw

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
