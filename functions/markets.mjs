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

// 内置精选（全部为真实存在的公开仓库；只读取 README 提炼，不执行代码）。
const BUILTIN_SKILLS = [
  { name: 'Anki 间隔复习', description: '开源间隔复习软件；把其公开说明提炼成一套可执行的复习流程技能。', url: 'https://github.com/ankitects/anki', repo: 'ankitects/anki', tags: ['学习', '复习', '记忆'], stars: 0 },
  { name: 'FSRS 排程', description: 'Free Spaced Repetition Scheduler：按保持率排复习间隔的开源实现与说明。', url: 'https://github.com/open-spaced-repetition/fsrs4anki', repo: 'open-spaced-repetition/fsrs4anki', tags: ['复习', '算法', '记忆'], stars: 0 },
  { name: '可复现研究指南', description: 'The Turing Way：开放、可复现、可协作的数据科学研究指南。', url: 'https://github.com/the-turing-way/the-turing-way', repo: 'the-turing-way/the-turing-way', tags: ['科研', '方法', '可复现'], stars: 0 },
  { name: '文献管理', description: 'Zotero：开源文献管理；把其工作流整理成文献收集与引用技能。', url: 'https://github.com/zotero/zotero', repo: 'zotero/zotero', tags: ['论文', '文献', '引用'], stars: 0 },
]

const BUILTIN_PLUGINS = [
  { name: '网页摘要插件', description: 'chatGPT-shell-cli：终端里的 ChatGPT 工作流，可提炼为网页摘要与要点整理插件。', url: 'https://github.com/0xacx/chatGPT-shell-cli', repo: '0xacx/chatGPT-shell-cli', tags: ['网页', '摘要', '工具'], stars: 0 },
  { name: '待办清单插件', description: 'todo.txt-cli：纯文本待办工作流，可提炼为目标拆解与清单插件。', url: 'https://github.com/todotxt/todo.txt-cli', repo: 'todotxt/todo.txt-cli', tags: ['任务', '计划', 'GTD'], stars: 0 },
  { name: '证据核查插件', description: 'Manubot：开放、可版本化的学术写作与引用流程，可提炼为证据核查插件。', url: 'https://github.com/manubot/manubot', repo: 'manubot/manubot', tags: ['证据', '溯源', '科研'], stars: 0 },
  { name: '闪卡生成插件', description: 'Anki：问答式卡片的事实标准；可提炼成把笔记转成闪卡的插件。', url: 'https://github.com/ankitects/anki', repo: 'ankitects/anki', tags: ['闪卡', '笔记', '复习'], stars: 0 },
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