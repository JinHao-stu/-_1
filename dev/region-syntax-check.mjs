#!/usr/bin/env node
/**
 * 自治区产物语法自检（ESM）
 * ------------------------------------------------------------
 * 机械改写最容易留下「构建期看着成功、浏览器里整块崩」的隐患：
 * 全局改名可能把两个上游符号压成同一个导出名，正则没吃干净会留下多余的 `)`。
 * 这两种都是语法错误，入口指纹和路径扫描都看不出来，只能逐块 parse。
 *
 *   node dev/region-syntax-check.mjs <目录> [...目录]
 *
 * 全部通过退出码 0；有坏块打印文件名+原因并退出 1。
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const roots = process.argv.slice(2)
if (!roots.length) {
  console.error('用法：node dev/region-syntax-check.mjs <目录> [...目录]')
  process.exit(2)
}

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else out.push(abs)
  }
  return out
}

const chunk = (file) => new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { identifier: file })

let checked = 0
const broken = []
for (const root of roots) {
  if (!fs.existsSync(root)) {
    console.error(`找不到目录：${root}`)
    process.exit(2)
  }
  const files = fs.statSync(root).isFile() ? [root] : walk(root).filter((f) => f.endsWith('.js'))
  for (const file of files) {
    checked += 1
    try {
      chunk(file)
    } catch (error) {
      broken.push(`${path.relative(root, file) || file}: ${String(error.message).split('\n')[0].slice(0, 120)}`)
    }
  }
}

// 机器可读汇总行，dev/region-sync.mjs 按它判定，不靠退出码里的文本
console.log(`checked=${checked} bad=${broken.length}`)
if (broken.length) {
  console.error(`语法自检未通过：${checked} 块中 ${broken.length} 块无法解析`)
  for (const line of broken.slice(0, 10)) console.error(`  ${line}`)
  process.exit(1)
}
console.log(`语法自检通过：${checked} 个 ESM 块全部可解析`)
