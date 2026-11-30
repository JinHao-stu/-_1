// 全局 AI 的控制层：把自然语言映射到各页面已有的 payload 入口。
// 这里只做「打开 / 预填 / 启动」这类可逆操作，不直接改数据。

const ROUTES = [
  { keys: ['对话', '聊天'], target: 'chat', label: '打开对话' },
  { keys: ['笔记', '图谱', '知识库'], target: 'vault', label: '打开笔记与图谱' },
  { keys: ['画布', '白板'], target: 'canvas', label: '打开画布' },
  { keys: ['思维导图', '脑图', '结构图'], target: 'mindmap', label: '打开思维导图' },
  { keys: ['工作流', '科研流程', '学习流程'], target: 'workflows', label: '打开工作流' },
  { keys: ['闪卡', '复习'], target: 'cards', label: '打开闪卡' },
  { keys: ['计划', '课程', '作业', '待办', '伴学'], target: 'plan', label: '打开伴学计划' },
  { keys: ['专家团', '组队', '拉群', '群聊'], target: 'teams', label: '打开专家团' },
  { keys: ['经验'], target: 'commons', label: '打开经验库' },
  { keys: ['社区', '共享', '跨用户'], target: 'community', label: '打开知识社区' },
  { keys: ['回执'], target: 'receipt', label: '打开学习回执' },
  { keys: ['设置', '模型', 'API'], target: 'settings', label: '打开设置' },
  { keys: ['主页', '个人'], target: 'profile', label: '打开个人主页' },
]

const PAGE_ALIAS = {
  chat: 'chat', 对话: 'chat', 聊天: 'chat',
  vault: 'vault', 笔记: 'vault', 知识库: 'vault',
  canvas: 'canvas', 画布: 'canvas',
  mindmap: 'mindmap', 思维导图: 'mindmap', 脑图: 'mindmap',
  workflows: 'workflows', 工作流: 'workflows',
  cards: 'cards', 闪卡: 'cards',
  plan: 'plan', 计划: 'plan', 伴学: 'plan',
  teams: 'teams', 专家团: 'teams',
  commons: 'commons', 经验: 'commons', 经验库: 'commons',
  community: 'community', 社区: 'community', 知识社区: 'community',
  receipt: 'receipt', 回执: 'receipt',
  settings: 'settings', 设置: 'settings',
  profile: 'profile', 个人: 'profile', 主页: 'profile',
}

const trim = (s) => String(s || '').replace(/^[：:，,。；;\s]+/, '').replace(/[。；;]$/, '').trim()

export function matchIntent(raw) {
  const q = String(raw || '').trim()
  if (!q || q.length > 120) return null
  let m

  // 新建笔记（可带标题）
  m = q.match(/^(?:请|帮我|给我)?\s*(?:新建|创建|写|起草)\s*(?:一篇|一个)?\s*笔记\s*(?:[：:]|\s+|$)(.*)$/)
  if (m) {
    const title = trim(m[1]).slice(0, 80)
    return title
      ? { target: 'vault', payload: { create: title }, label: `新建笔记《${title}》` }
      : { target: 'vault', payload: { newNote: true }, label: '打开新建笔记' }
  }

  // 搜索笔记（必须明确提到笔记/知识库，避免把聊天问题当搜索）
  m = q.match(/^(?:请|帮我|给我)?\s*(?:搜索|检索|查找)\s*(?:一下)?\s*(?:我的)?\s*(?:笔记|知识库|笔记库)\s*(?:里|中)?\s*[：:]?\s*(.+)$/)
    || q.match(/^(?:请|帮我)?\s*(?:在我的|从我的)?\s*(?:笔记|知识库)(?:里|中)\s*(?:搜索|查找|找找|找)\s*(.+)$/)
  if (m) {
    const kw = trim(m[1]).slice(0, 60)
    if (kw) return { target: 'vault', payload: { search: true, q: kw }, label: `搜索笔记「${kw}」` }
  }

  // 全局大总管：唯一调度入口
  if (/^(?:请|帮我)?\s*(?:找|叫|打开|唤醒|问问)?\s*(?:全局)?大总管[。!！]?$/.test(q)) {
    return { target: 'supervisor', payload: {}, label: '打开全局大总管' }
  }

  // 专注计时（岛内真实计时，不是跳页）
  m = q.match(/^(?:请|帮我)?\s*(?:开始|来|进入|开个|开一个)?\s*(\d{1,3})\s*分钟(?:的)?\s*(?:专注|计时|番茄|学习|工作)/)
  if (m) {
    const minutes = Math.max(1, Math.min(180, Number(m[1])))
    return { target: 'focus', payload: { minutes }, label: `开始 ${minutes} 分钟专注` }
  }
  if (/^(?:请|帮我)?\s*(?:开始|进入|开个|开一个)\s*(?:专注|番茄钟|计时)[。!！]?$/.test(q)) {
    return { target: 'focus', payload: { minutes: 25 }, label: '开始 25 分钟专注' }
  }
  if (/^(?:请|帮我)?\s*(?:停止|结束|退出|关掉)\s*(?:专注|番茄钟|计时)/.test(q)) {
    return { target: 'focus', payload: { stop: true }, label: '停止专注计时' }
  }

  // 老师模式：不是换页面，而是把下一次对话固定成「从零教起」。
  m = q.match(/^(?:请|帮我)?\s*(?:教我|给我讲(?:讲)?|讲解|讲讲|我想学)\s*[：:]?\s*(.+)$/)
  if (m) {
    const topic = trim(m[1]).slice(0, 80)
    if (topic) return { target: 'teach', payload: { topic }, label: `以老师模式讲「${topic}」` }
  }

  // 提醒：带明确时间时才走本机提醒，否则仍按待办处理。
  m = q.match(/^(?:请|帮我)?\s*提醒我\s*[：:]?\s*(.+)$/)
  if (m && /(\d{1,3}\s*分钟(?:后|以后|之后)|\d{1,2}\s*(?:个)?小时|\d{1,2}\s*[:：点]|明天)/.test(m[1])) {
    return { target: 'reminder', payload: { text: trim(m[1]).slice(0, 140) }, label: `设置提醒：${trim(m[1]).slice(0, 40)}` }
  }

  // 批量待办：「把 A、B、C 加入待办」直接写入计划，不经过模型。
  m = q.match(/^(?:请|帮我|给我)?\s*(?:把|将)\s*(.+?)\s*(?:加入|加进|记到|放进|加到)\s*(?:我的)?\s*(?:待办|任务)(?:列表)?[。!！]?$/)
  if (m) {
    const items = m[1].split(/[、,，;；]|\s+和\s+/).map((item) => trim(item)).filter((item) => item.length >= 2).slice(0, 8)
    if (items.length) return { target: 'plan_batch', payload: { items }, label: `加入 ${items.length} 条待办` }
  }

  // 待办
  m = q.match(/^(?:请|帮我|给我)?\s*(?:记个|加个|记一个|加一个|添加|新建|建个)\s*(?:待办|任务)\s*(?:[：:]|\s+|$)(.*)$/)
    || q.match(/^(?:请|帮我)?\s*提醒我\s*[：:]?\s*(.+)$/)
  if (m) {
    const text = trim(m[1]).slice(0, 120)
    return { target: 'plan', payload: { addTodo: true, text }, label: text ? `添加待办：${text}` : '添加待办' }
  }

  // 作业
  m = q.match(/^(?:请|帮我|给我)?\s*(?:添加|新建|记个|记一个|加个)\s*作业\s*(?:[：:]|\s+|$)(.*)$/)
  if (m) {
    const title = trim(m[1]).slice(0, 80)
    return { target: 'plan', payload: { addAssignment: true, title }, label: title ? `添加作业：${title}` : '添加作业' }
  }

  // 复习 / 闪卡
  if (/开始(?:今日)?复习|进入复习|复习闪卡|待复习|该复习/.test(q) && q.length <= 20) {
    return { target: 'cards', payload: { review: true }, label: '开始复习' }
  }
  if (/^(?:请|帮我)?\s*(?:新建|添加|创建)\s*(?:一张)?\s*闪卡[。!！]?$/.test(q)) {
    return { target: 'cards', payload: { add: true }, label: '新建闪卡' }
  }

  // 专家团 / 工作流 / 导入
  const deleteTeam = q.match(/^(?:请|帮我)?\s*(?:删除|删掉|解散)\s*(?:专家团|团队|小组|群)\s*[「“"]?(.*?)[」”"]?[。!！]?$/)
  if (deleteTeam) {
    const name = trim(deleteTeam[1]).slice(0, 80)
    return { target: 'teams', payload: { deleteTeamName: name }, label: name ? `删除专家团：${name}` : '删除专家团' }
  }
  if (/^(?:请|帮我)?\s*(?:新建|创建|组建|建个|拉个)\s*(?:一个)?\s*(?:专家团|群|小组)[。!！]?$/.test(q)) {
    return { target: 'teams', payload: { create: true }, label: '新建专家团' }
  }
  if (/^(?:请|帮我)?\s*(?:新建|创建)\s*(?:一个)?\s*(?:工作流|流程)[。!！]?$/.test(q)) {
    return { target: 'workflows', payload: { create: true }, label: '新建工作流' }
  }
  if (/^(?:请|帮我)?\s*导入\s*(?:课表|课程|作业|清单)/.test(q)) {
    return { target: 'plan', payload: { import: true }, label: '导入课表与作业' }
  }

  // 打开某个页面（必须有动作词，避免“作业好多”这类误触发）
  if (/打开|去|进入|跳到|回到|看看/.test(q) && q.length <= 24) {
    const hit = ROUTES.find((r) => r.keys.some((k) => q.includes(k)))
    if (hit) return { target: hit.target, payload: undefined, label: hit.label }
  }

  return null
}

// LLM 只能通过这张表执行操作；未知 key 一律忽略。
export const INTENT_BY_KEY = {
  new_note: (arg) => arg
    ? { target: 'vault', payload: { create: String(arg).slice(0, 80) }, label: `新建笔记《${String(arg).slice(0, 80)}》` }
    : { target: 'vault', payload: { newNote: true }, label: '打开新建笔记' },
  search_notes: (arg) => {
    const kw = String(arg || '').trim().slice(0, 60)
    return kw ? { target: 'vault', payload: { search: true, q: kw }, label: `搜索笔记「${kw}」` } : null
  },
  open_supervisor: () => ({ target: 'supervisor', payload: {}, label: '打开全局大总管' }),
  start_focus: (arg) => {
    const minutes = Math.max(1, Math.min(180, Number(String(arg || '').replace(/[^0-9]/g, '')) || 25))
    return { target: 'focus', payload: { minutes }, label: `开始 ${minutes} 分钟专注` }
  },
  stop_focus: () => ({ target: 'focus', payload: { stop: true }, label: '停止专注计时' }),
  teach_me: (arg) => {
    const topic = String(arg || '').trim().slice(0, 80)
    return topic ? { target: 'teach', payload: { topic }, label: `以老师模式讲「${topic}」` } : null
  },
  add_reminder: (arg) => {
    const text = String(arg || '').trim().slice(0, 140)
    return text ? { target: 'reminder', payload: { text }, label: `设置提醒：${text}` } : null
  },
  add_todos: (arg) => {
    const items = String(arg || '').split(/\|\||;;|[;；\n]/).map((item) => item.trim()).filter((item) => item.length >= 2).slice(0, 8)
    return items.length ? { target: 'plan_batch', payload: { items }, label: `加入 ${items.length} 条待办` } : null
  },
  add_todo: (arg) => {
    const text = String(arg || '').trim().slice(0, 120)
    return { target: 'plan', payload: { addTodo: true, text }, label: text ? `添加待办：${text}` : '添加待办' }
  },
  add_assignment: (arg) => {
    const title = String(arg || '').trim().slice(0, 80)
    return { target: 'plan', payload: { addAssignment: true, title }, label: title ? `添加作业：${title}` : '添加作业' }
  },
  review_cards: () => ({ target: 'cards', payload: { review: true }, label: '开始复习' }),
  add_card: () => ({ target: 'cards', payload: { add: true }, label: '新建闪卡' }),
  create_team: () => ({ target: 'teams', payload: { create: true }, label: '新建专家团' }),
  delete_team: (arg) => ({ target: 'teams', payload: { deleteTeamName: String(arg || '').trim().slice(0, 80) }, label: '删除专家团' }),
  create_workflow: () => ({ target: 'workflows', payload: { create: true }, label: '新建工作流' }),
  import_schedule: () => ({ target: 'plan', payload: { import: true }, label: '导入课表与作业' }),
  open_page: (arg) => {
    const target = PAGE_ALIAS[String(arg || '').trim()]
    return target ? { target, payload: undefined, label: `打开${target}` } : null
  },
  open_browser: (arg) => {
    const url = normalizeBrowserUrl(arg)
    if (typeof url === 'string' && url) {
      return { target: 'browser', payload: { url }, label: `在浏览器打开 ${hostLabel(url)}` }
    }
    if (typeof url === 'object' && url.error) return null
    return null
  },
  play_video: (arg) => {
    // 视频地址一键交给内置浏览器播放。
    const url = normalizeBrowserUrl(arg)
    if (typeof url === 'string' && url) {
      return { target: 'browser', payload: { url }, label: `导入内置浏览器播放 ${hostLabel(url)}` }
    }
    return null
  },
  new_note_with: (arg) => {
    const title = String(arg || '').trim().slice(0, 80)
    return title ? { target: 'vault', payload: { create: title }, label: `新建笔记《${title}》` } : null
  },
}

function normalizeBrowserUrl(raw) {
  const value = String(raw || '').trim()
  if (!value) return null
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`
  try {
    const parsed = new URL(candidate)
    if (!/^https?:$/.test(parsed.protocol)) return null
    return parsed.toString()
  } catch {
    return null
  }
}

function hostLabel(url) {
  try { return new URL(url).hostname.replace(/^www\./i, '') } catch { return url }
}

export function runIntentKey(key, arg) {
  const fn = INTENT_BY_KEY[String(key || '').trim()]
  if (!fn) return null
  try { return fn(arg) } catch { return null }
}

// 注入系统提示：让模型在需要操作时只输出受支持的一行 ACTION。
export const COMMAND_HELP = [
  '可用操作（需要执行时，回复第一行必须是 ACTION: key | 参数，第二行起才写说明）：',
  'new_note | 标题；search_notes | 关键词；add_todo | 内容；add_todos | 多条待办，用 ;; 分隔；add_assignment | 标题；',
  'review_cards；add_card；create_team；delete_team | 团队名；create_workflow；import_schedule；',
  'start_focus | 分钟数；stop_focus；teach_me | 主题（老师模式，从零讲起）；add_reminder | 自然语言时间+内容，例如「20:30 背单词」；open_supervisor；',
  'open_page | chat|vault|canvas|mindmap|workflows|cards|plan|teams|commons|community|receipt|settings|profile',
  'open_browser | 完整网址（打开内置浏览器并加载，例如视频/B 站/YouTube/AI 找到的答案页）；play_video | 视频地址（一键交给内置浏览器播放）',
].join('\n')

export function parseAction(reply) {
  const text = String(reply || '')
  // 模型常把 ACTION 写在末尾或中间：任意独立行都认，取最后一次，并把它从正文里摘掉，避免泄漏到界面
  const re = /(?:^|\n)[ \t]*ACTION[ \t]*[：:][ \t]*([a-z_]+)[ \t]*(?:\|[ \t]*([^\n]*))?/gi
  let m, last = null
  while ((m = re.exec(text)) !== null) {
    last = m
    if (m.index === re.lastIndex) re.lastIndex += 1
  }
  if (!last) return null
  const rest = (text.slice(0, last.index) + text.slice(last.index + last[0].length)).trim()
  return { key: last[1].toLowerCase(), arg: (last[2] || '').trim(), rest }
}
