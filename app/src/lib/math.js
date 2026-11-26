// 兼容旧调用：MathText / 其他模块从这里取分段。
// 唯一实现在 math-syntax.js，Markdown 与卡片共用同一套规则。
export { splitMath, parseMathSegments } from './math-syntax.js'