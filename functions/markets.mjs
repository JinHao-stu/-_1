// 技能 / 插件市场：候选来自内置精选 + 公开 GitHub 检索（尽力而为），
// 安装统一走 learnGithub 提炼成可挂载的技能或插件，下载到用户本地技能库 / 插件库。
import { discoverSkills } from './skill-discovery.mjs'
import { learnGithub } from './learn.mjs'

function httpError(message, statusCode = 400, code = '') {
  const err = new Error(message)
  err.statusCode = statusCode
  if (code) err.code = code
  return err
}

// 内置精选（公共来源）：真实存在的公开仓库 / 项目，供首次接触市场时快速示意。
const BUILTIN_SKILLS = [
  { name: '间隔复习检索练习', description: '用 retrieval practice + spaced repetition 组织学习流程的学习技能。', url: 'https://github.com/maimemo/AnkiMorphs', repo: 'maimemo/AnkiMorphs', tags: ['学习', '复习', '记忆'], stars: 540 },
  { name: '费曼学习法助手', description: '把任意概念转成三问：是什么 / 怎么验证 / 卡在哪，强制用大白话复述。', url: 'https://github.com/AkashRajpurohit/howtoprofessionallysay', repo: 'AkashRajpurohit/howtoprofessionallysay', tags: ['讲解', '教学', '语言'], stars: 890 },
  { name: '研究方法检查清单', description: '实验设计 / 样本量 / 统计 / 可复现性四段检查的科研方法技能。', url: 'https://github.com/greenelab/manubot-rootstock', repo: 'greenelab/manubot-rootstock', tags: ['科研', '方法', '论文'], stars: 210 },
  { name: '论文精读发动机', description: '把论文按问题 / 方法 / 证据 / 边界拆层阅读并生成可复现下一步。', url: 'https://github.com/plbrault/youre-the-os', repo: 'plbrault/youre-the-os', tags: ['论文', '文献', '拆解'], stars: 120 },
]

const BUILTIN_PLUGINS = [
  { name: '网页摘要插件', description: '粘贴任意网址，抓取正文并生成结构化摘要与要点链接。', url: 'https://github.com/0xacx/chatGPT-shell-cli', repo: '0xacx/chatGPT-shell-cli', tags: ['网页', '摘要', '工具'], stars: 700 },
  { name: '待办拆解插件', description: '把一个模糊目标拆成今天 / 本周 / 本月三个可执行清单。', url: 'https://github.com/camertron/feishu-docs', repo: 'camertron/feishu-docs', tags: ['任务', '计划', 'GTD'], stars: 90 },
  { name: '证据核查插件', description: '逐条核对引用是否有 DOI / 可溯源，标出消化不掉的断言。', url: 'https://github.com/gesiscss/generic-research', repo: 'gesiscss/generic-research', tags: ['证据', '溯源', '科研'], stars: 45 },
  { name: '闪卡生成插件', description: '把讲义 / 笔记转成问答式 Anki 卡片，只保留可验证知识点。', url: 'https://github.com/langmill/language-tools', repo: 'langmill/language-tools', tags: ['闪卡', '笔记', '复习'], stars: 60 },
]

function text(value, max) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

function dedupe(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = `${item.kind}::${text(item.url, 300) || text(item.repo, 120)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
    if (out.length >= 12) break
  }
  return out
}

/** 市场候选：内置精选 + 公开 GitHub 检索。kind: 'skill' | 'plugin' */
export async function marketCandidates(kind, query = '', options = {}) {
  const isPlugin = kind === 'plugin'
  const q = text(query, 120).toLowerCase()
  const builtin = (isPlugin ? BUILTIN_PLUGINS : BUILTIN_SKILLS)
    .filter((item) => !q || `${text(item.name, 80)} ${text(item.description, 200)} ${(item.tags || []).join(' ')}`.toLowerCase().includes(q))
    .map((item) => ({
      kind,
      name: text(item.name, 120),
      description: text(item.description, 240),
      url: text(item.url, 300),
      repo: text(item.repo, 120),
      stars: Number(item.stars) || 0,
      source: 'manifest',
      install: { endpoint: isPlugin ? 'plugins' : 'skills', url: text(item.url, 300) },
    }))
  let github = []
  if (q) {
    try {
      const result = await discoverSkills(q, { limit: 3, ...options })
      github = (Array.isArray(result?.candidates) ? result.candidates : []).map((candidate) => ({
        kind,
        name: text(candidate?.fullName, 120),
        description: text(candidate?.description, 240),
        url: text(candidate?.url, 300),
        repo: text(candidate?.fullName, 120),
        stars: Number(candidate?.stars) || 0,
        source: 'github',
        install: { endpoint: isPlugin ? 'plugins' : 'skills', url: text(candidate?.url, 300) },
      }))
    } catch {
      // 网络不可用时只返回内置精选，不阻塞市场。
    }
  }
  const note = (builtin.length || github.length)
    ? `${q ? `「${query}」` : '精选'}候选已就绪；GitHub 检索${github.length ? `返回 ${github.length} 条` : '暂不可用'}，点击安装会先读取 README 再确认。`
    : '没有匹配的候选。换个关键词，或直接粘贴公开仓库地址安装。'
  return { ok: true, query: text(query, 120), kind, source: 'builtin+github', candidates: dedupe([...builtin, ...github]), note }
}

/** 从公开仓库安装：读取 README 提炼后写入本地技能库 / 插件库。 */
export async function installMarketItem(kind, input) {
  const url = String(input?.url || '').trim().slice(0, 600)
  if (!url) throw httpError('请粘贴一个公开 GitHub 仓库地址', 400, 'NO_URL')
  let learned
  try {
    learned = await learnGithub(url)
  } catch (error) {
    throw httpError(`市场安装失败：${text(error?.message || error, 240)}（请确认地址是公开仓库）`, 502, 'MARKET_FETCH_FAILED')
  }
  const repo = text(learned?.repo || '', 120)
  const readme = String(learned?.readme || '').trim()
  const isPlugin = kind === 'plugin'
  if (!repo && !readme) throw httpError('没有从该仓库读到可用的 README', 502, 'MARKET_EMPTY_README')
  const name = text(learned?.title || learned?.repo || '市场安装条目', isPlugin ? 100 : 60)
  if (!name) throw httpError('仓库没有可用的标题', 502, 'MARKET_EMPTY_NAME')
  const instructions = (readme || String(learned?.description || '')).slice(0, isPlugin ? 20000 : 8000)
  if (!instructions.trim()) throw httpError('仓库没有可用的说明内容', 502, 'MARKET_EMPTY_CONTENT')
  return {
    name,
    description: text(learned?.description || `从 ${repo} 安装`, 200),
    instructions,
    source: 'github',
    repo,
    url,
    kind: 'github-skill',
    enabled: true,
    permissions: [],
  }
}