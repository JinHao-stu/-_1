// 无本地服务时的降级数据（只读展示 + localStorage 本地保存）。
// 正常使用请通过 `npm run dev` / `npm start` 启动本地服务。

const note = (path, title, tags, content) => ({
  path,
  name: title,
  title,
  folder: path.includes('/') ? path.split('/').slice(0, -1).join('/') : '',
  tags,
  body: content,
  content,
  mtime: Date.now(),
  links: [...content.matchAll(/\[\[([^\]|#]+)/g)].map((m) => ({ target: m[1].trim(), resolvedPath: null })),
})

export const fallbackNotes = [
  note('主页.md', '主页', ['MOC'], `# 主页

本地服务未启动，这里是降级示例库。用 [[双链]] 把想法连起来。

- [[假设检验]]
- [[p 值]]
- [[间隔复习]]
- [[费曼技巧]]
`),
  note('统计推断/假设检验.md', '假设检验', ['统计推断'], `# 假设检验

假设检验是一套反证法式的决策流程：先假定原假设成立，再看数据有多反常。

## 步骤
1. 写出 $H_0$ 与 $H_1$
2. 选择检验统计量
3. 计算 [[p 值]]
4. 考虑 [[两类错误]]

> [!warning] 常见误解
> 「不显著」不等于「没有效应」。
`),
  note('统计推断/p 值.md', 'p 值', ['统计推断', '高频误解'], `# p 值

p 值 = 在原假设为真的前提下，出现当前或更极端结果的概率。

- 它不是「原假设为真的概率」
- 它不度量效应大小

相关：[[假设检验]]、[[两类错误]]。
`),
  note('统计推断/两类错误.md', '两类错误', ['统计推断'], `# 两类错误

第一类错误 α：假阳性。第二类错误 β：假阴性。功效 = 1 − β。

相关：[[假设检验]]。
`),
  note('学习方法/间隔复习.md', '间隔复习', ['学习方法'], `# 间隔复习

分散练习优于集中练习。第一次 1 天后，第二次 3 天后，之后 7 / 14 / 30 天。

相关：[[费曼技巧]]。
`),
  note('学习方法/费曼技巧.md', '费曼技巧', ['学习方法'], `# 费曼技巧

用最朴素的语言讲给外行听，卡住的地方就是理解漏洞。

相关：[[间隔复习]]。
`),
]

export const fallbackCards = [
  { id: 'fb_1', front: 'p 值的准确定义是什么？', back: '在原假设为真的前提下，出现当前或更极端结果的概率。', notePath: '统计推断/p 值.md', tags: ['统计推断'], source: 'fallback', srs: { ease: 2.5, interval: 0, due: new Date().toISOString(), reps: 0, lapses: 0 } },
  { id: 'fb_2', front: '「不显著」等于「没有效应」吗？', back: '不等于。样本量小时功效低，真实效应也可能检测不出来。', notePath: '统计推断/两类错误.md', tags: ['统计推断'], source: 'fallback', srs: { ease: 2.5, interval: 0, due: new Date().toISOString(), reps: 0, lapses: 0 } },
  { id: 'fb_3', front: '费曼技巧的四步是什么？', back: '写下理解 → 讲给外行 → 回到原材料补漏 → 简化后再讲一遍。', notePath: '学习方法/费曼技巧.md', tags: ['学习方法'], source: 'fallback', srs: { ease: 2.5, interval: 0, due: new Date().toISOString(), reps: 0, lapses: 0 } },
]