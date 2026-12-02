// 主动建议动作：模型可以在回答末尾提议「出题 / 画导图 / 上微课 / 升级专家团」。
// 只负责解析与启发式判断，不直接执行；执行权永远在用户手里。
// 纯函数模块：云端、本地、前端共用同一套解析，避免协议漂移。

export const SUGGESTION_ACTIONS = Object.freeze(['start_quiz', 'start_mindmap', 'start_lesson', 'escalate_team'])

export const SUGGESTION_LABELS = Object.freeze({
  start_quiz: '来一道最小验证题',
  start_mindmap: '把刚才的内容画成导图',
  start_lesson: '上一节 10 分钟微课',
  escalate_team: '交给专家团多视角检查',
})

const ACTION_RE = /^\s*ACTION\s*[：:]\s*(start_quiz|start_mindmap|start_lesson|escalate_team)\b\s*(?:\|\s*(.*))?$/i
const MAX_REASON = 200

function cleanReason(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_REASON)
}

/**
 * 从回答正文里摘出单行动作建议。支持两种写法：
 *   ACTION: start_quiz | 检验是否真的理解了关键一步
 *   ACTION: {"action":"start_quiz","reason":"..."}
 * 每轮最多采纳一条；未被识别的 ACTION 行原样保留，避免误吞正文。
 */
export function parseSuggestionLines(text) {
  const source = String(text || '')
  const suggestions = []
  const kept = []
  for (const line of source.split(/\r?\n/)) {
    if (suggestions.length < 1) {
      const match = line.match(ACTION_RE)
      if (match) {
        const action = match[1].toLowerCase()
        suggestions.push({
          action,
          reason: cleanReason(match[2]),
          label: SUGGESTION_LABELS[action],
        })
        continue
      }
      if (/^\s*ACTION\s*[：:]\s*\{/i.test(line)) {
        try {
          const payload = JSON.parse(line.replace(/^\s*ACTION\s*[：:]\s*/i, ''))
          const action = String(payload?.action || '').toLowerCase()
          if (SUGGESTION_ACTIONS.includes(action)) {
            suggestions.push({
              action,
              reason: cleanReason(payload?.reason || payload?.why || ''),
              label: SUGGESTION_LABELS[action],
            })
            continue
          }
        } catch { /* 不是合法 JSON，按正文保留 */ }
      }
    }
    kept.push(line)
  }
  return {
    text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    suggestions,
  }
}

/**
 * 任务是否值得升级到专家团：
 *  - 用户明确要多视角 / 专家团 / 对抗；
 *  - 需要跨文献对抗核验；
 *  - 包含 3 个以上可并行子问题（问号、分号列表或编号列表）。
 */
export function shouldSuggestTeam(text) {
  const value = String(text || '')
  if (value.trim().length < 10) return false
  const multiPerspective = /(多视角|多个视角|不同视角|多方观点|正反方|专家团|组队|拉个团队|不同学科|跨学科|对抗性|红队)/.test(value)
  const adversarial = /(文献|论文|研究|证据|综述)/.test(value)
    && /(分歧|争议|矛盾|反驳|互相矛盾|对抗|元分析|证据等级|证据分级)/.test(value)
  const questions = (value.match(/[？?]/g) || []).length
  const numbered = (value.match(/(?:^|\n)\s*(?:\d+[.、]|[-*•])\s+/g) || []).length
  const separators = (value.match(/[；;]/g) || []).length
  const parallel = value.length >= 24 && (questions >= 3 || numbered >= 3 || separators >= 2)
  return multiPerspective || adversarial || parallel
}

/** 给前端展示的动作提示文案（服务端与前端保持一致）。 */
export function suggestionPrompt(action) {
  switch (String(action || '')) {
    case 'start_quiz':
      return '请针对刚才的内容出一道最小验证题，只考一个关键步骤或一个常见误解；先给出题目和选项，不要提前公布答案。'
    case 'start_mindmap':
      return '请把刚才的内容整理成一张思维导图：用 coisle.ui/v1 的 diagram 块输出，节点不超过 12 个，保留因果或层级关系。'
    case 'start_lesson':
      return '请基于刚才的内容上一节 10 分钟微课：先给一个具体例子，再给定义与直觉，最后出一道检查理解的小题（先不给答案）。'
    // v7 S10：站内不再代做内置小游戏/内置实验。缺交互时给用户一个"现写"的入口，
    // 由模型按本节课的知识点输出自包含的 code 块，而不是塞一个目录里的现成玩具。
    case 'start_game':
      return '请用 coisle.ui/v1 的 code 块（kind=html）为刚才的内容现写一局能玩的小游戏：目标、操作、判定、得分、重开都写在这一个自包含文件里，配色用 CSS 变量，并在块上写一句 caption 说明它在练什么。不要用站内预置的内置小游戏目录。'
    case 'start_lab':
      return '请用 code 块（kind=html）或 sim 的 model 引擎为刚才的内容现写一个可动手的实验：给出可调参数、先让学生预测、再观察结果，内容按本题现写，不要套用固定模板。'
    default:
      return ''
  }
}