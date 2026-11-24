import { buildMemberPrompt, buildSynthesisPrompt } from './teams.mjs'

const MEMBER_SYSTEM = '你是专家团中的协作专家。只处理职责范围内的内容，不编造事实、数字或文献。'
const SYNTHESIS_SYSTEM = '你是专家团的主 agent，负责合并成员意见，保留分歧并标出仍缺乏证据的点。'

/** Shared cloud/local team execution. Persistence and provider credentials stay with the caller. */
export async function executeTeam({ profile, team, task, callProvider, timeout }) {
  if (typeof callProvider !== 'function') throw new Error('专家团执行缺少模型调用器')
  const outputs = await Promise.all(team.members.map(async (member) => {
    const prompt = buildMemberPrompt(team, member, task)
    try {
      const text = await callProvider(profile, {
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
    const prompt = buildSynthesisPrompt(team, task, outputs)
    try {
      synthesis = String(await callProvider(profile, {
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
  return { outputs, status, synthesis }
}
