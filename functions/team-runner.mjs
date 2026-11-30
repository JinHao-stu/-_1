import { buildMemberPrompt, buildSynthesisPrompt } from './teams.mjs'

const MEMBER_SYSTEM = '你是专家团中的协作专家。只处理职责范围内的内容；区分事实、推断与假设；不编造事实、数字、DOI 或文献；没有依据就明确写「缺乏依据」。'
const SYNTHESIS_SYSTEM = '你是专家团的主 agent。合并成员意见时保留分歧，标出仍缺乏证据的点；不得引入成员产出之外的新事实或数字；给出可验证的下一步。'
const ROUTER_SYSTEM = '你是专家团的主 agent，负责分派任务。只输出 JSON，不要解释。'

// 点名解析：`@成员名`、直接写成员名，或 @everyone / 所有人。
function resolveMentions(team, task) {
  const text = String(task || '')
  const lower = text.toLowerCase()
  if (/@everyone|@所有人|所有人一起|全体成员|大家一起/.test(text)) {
    return { members: team.members, mode: 'everyone' }
  }
  const hits = team.members.filter((member) => {
    const name = String(member.name || '').trim()
    if (!name) return false
    if (text.includes(`@${name}`)) return true
    // 拉丁名按词边界匹配，避免 Ally 命中 Alley；中文名按完整片段匹配。
    if (/[A-Za-z]/.test(name)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp(`(^|[^A-Za-z0-9_])${escaped}([^A-Za-z0-9_]|$)`, 'i').test(text)
    }
    return lower.includes(name.toLowerCase())
  })
  return hits.length ? { members: hits, mode: 'mention' } : null
}

function parseRouteJson(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    const data = JSON.parse(text.slice(start, end + 1))
    const ids = Array.isArray(data?.memberIds) ? data.memberIds.map(String) : []
    return ids.length ? { ids: ids.slice(0, 3), reason: String(data?.reason || '').slice(0, 200) } : null
  } catch { return null }
}

/** Shared cloud/local team execution. Persistence and provider credentials stay with the caller. */
export async function executeTeam({ profile, profileFor, team, task, callProvider, timeout, skills = [], skillsFor, pluginsFor }) {
  if (typeof callProvider !== 'function') throw new Error('专家团执行缺少模型调用器')
  let siteUsed = Boolean(profile?.site)
  const resolve = (member) => {
    const own = typeof profileFor === 'function' ? profileFor(member) : null
    const chosen = own || profile
    if (chosen?.site) siteUsed = true
    return chosen
  }
  const skillsOf = (member) => (typeof skillsFor === 'function' ? skillsFor(member) : skills)
  const pluginsOf = (member) => (typeof pluginsFor === 'function' ? pluginsFor(member) : [])
  const lead = team.members.find((member) => member.id === team.leadAgentId) || team.members[0]

  // 1) 点名 / @everyone 优先；2) 否则让主 agent 选人；3) 任何一级失败都回落到全员。
  let targets = team.members
  let routedBy = 'all'
  let routeReason = ''
  const mentioned = resolveMentions(team, task)
  if (mentioned) {
    targets = mentioned.members
    routedBy = mentioned.mode
  } else {
    try {
      const roster = team.members.map((member) => `- ${member.id} · ${member.name}（${member.role || '成员'}）：${String(member.desc || member.description || '').slice(0, 60)}`).join('\n')
      const raw = await callProvider(resolve(lead), {
        messages: [{
          role: 'user',
          content: `任务：${String(task || '').slice(0, 1200)}\n\n可选成员：\n${roster}\n\n只挑最合适的 1–2 位，输出 JSON：{"memberIds":["成员 id"],"reason":"一句话理由"}`,
        }],
        system: ROUTER_SYSTEM,
        temperature: 0,
        maxTokens: 200,
      }, timeout(30000))
      const route = parseRouteJson(raw)
      const picked = route ? team.members.filter((member) => route.ids.includes(String(member.id))) : []
      if (picked.length) {
        targets = picked
        routedBy = 'router'
        routeReason = route.reason
      }
    } catch {
      // 路由失败不阻断：按契约回落到全员
    }
  }

  const outputs = await Promise.all(targets.map(async (member) => {
    // 每个 Bot 的模型、技能与插件相互独立；产物仍汇总到同一条 run 与群聊。
    const prompt = buildMemberPrompt(team, member, task, skillsOf(member), pluginsOf(member))
    try {
      const text = await callProvider(resolve(member), {
        messages: [{ role: 'user', content: prompt }],
        system: MEMBER_SYSTEM,
        temperature: 0.5,
        maxTokens: 800,
      }, timeout(90000))
      return { memberId: member.id, name: member.name, role: member.role, prompt, output: String(text || '').slice(0, 6000) }
    } catch (error) {
      return { memberId: member.id, name: member.name, role: member.role, prompt, output: '', error: String(error?.message || error).slice(0, 300) }
    }
  }))

  const usable = outputs.filter((output) => output.output)
  let status = 'done'
  let synthesis = ''

  if (usable.length) {
    const prompt = buildSynthesisPrompt(team, task, outputs, skillsOf(lead), pluginsOf(lead))
    try {
      synthesis = String(await callProvider(resolve(lead), {
        messages: [{ role: 'user', content: prompt }],
        system: SYNTHESIS_SYSTEM,
        temperature: 0.4,
        maxTokens: 1400,
      }, timeout(120000)) || '').slice(0, 12000)
    } catch (error) {
      status = 'partial'
      synthesis = `主 agent 合并失败：${String(error?.message || error).slice(0, 300)}\n\n成员产出仍保留在下方，可分别查看。`
    }
    if (!synthesis) { status = 'partial'; synthesis = '主 agent 返回了空内容。' }
  } else {
    status = 'error'
    synthesis = '所有专家调用都失败了。请检查模型配置或稍后重试。'
  }

  return {
    outputs,
    status,
    synthesis,
    siteUsed,
    routedBy,
    routeReason,
    delegatedTo: targets.map((member) => ({ id: member.id, name: member.name })),
  }
}