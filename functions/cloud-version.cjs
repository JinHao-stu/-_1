// 单一版本来源的 CJS 桥：server/ 是 CommonJS，functions/ 是 ESM，
// 审计与部署校验都拿 cloud-docs.mjs 的 VERSION，本地服务必须读同一个值而不是抄一份。
let version = '0.0.0'
try {
  const fs = require('node:fs')
  const path = require('node:path')
  const source = fs.readFileSync(path.join(__dirname, 'cloud-docs.mjs'), 'utf8')
  const matched = /VERSION\s*=\s*'([\d.]+)'/.exec(source)
  if (matched) version = matched[1]
} catch { /* 读不到就用占位值，服务照常起 */ }
module.exports = version
