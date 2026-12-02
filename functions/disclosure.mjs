// ============================================================
// 披露账本 · G-披露 硬门的确定性部分
// ------------------------------------------------------------
// 单轮检查挡不住「这一轮只说一步」：跨轮分次泄答是 LLM 导师的实测失效模式。
// 所以按 episode 累计记录被揭示的解法要素，超过阈值就强制收口。
// 只做确定性计算：要素抽取是字符串规则，不靠模型自述「我没给答案」。
// ============================================================

export const DISCLOSURE_LIMITS = { episodes: 60, atomsPerEpisode: 240, atomChars: 60 }
const MAX_RATIO_DEFAULT = 0.6

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const unique = (values) => [...new Set(values.filter(Boolean))]

/**
 * 抽取解法要素：数字、等式右值、结论标记、题干关键词。
 * 这些是「答案的形状」，不是原话；分次说出去也会累计成同一个原子。
 */
export function solutionAtoms(value) {
  const source = text(value, 6000)
  if (!source) return []
  const atoms = []
  for (const match of source.matchAll(/[-+]?\d[\d,]*\.?\d*(?:%|\/\d+)?/g)) atoms.push(`num:${match[0].replace(/,/g, '')}`)
  for (const match of source.matchAll(/=\s*[-+]?\d[\d.]*|[-+]?\d[\d.]*\s*=/g)) atoms.push(`eq:${match[0].replace(/\s+/g, '')}`)
  if (/答案是|最终答案|因此可得|所以选|答案选|故答案为|因此答案为/.test(source)) atoms.push('marker:final-answer')
  if (/解：|解答：|步骤\s*\d|第一?步|然后我们|接下来我们/.test(source)) atoms.push('marker:worked-steps')
  for (const match of source.matchAll(/["'「『]([^"'」』]{6,40})["'」』]/g)) atoms.push(`quote:${text(match[1], DISCLOSURE_LIMITS.atomChars)}`)
  return unique(atoms).slice(0, DISCLOSURE_LIMITS.atomsPerEpisode)
}

/** 旧数据没有这一栏也要能读：缺字段一律给空账本，不报错。 */
export function normalizeDisclosure(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const raw = source.episodes && typeof source.episodes === 'object' ? source.episodes : {}
  const episodes = {}
  for (const [key, value] of Object.entries(raw).slice(0, DISCLOSURE_LIMITS.episodes)) {
    const item = value && typeof value === 'object' ? value : {}
    const atoms = unique((Array.isArray(item.atoms) ? item.atoms : []).map((atom) => text(atom, DISCLOSURE_LIMITS.atomChars))).slice(0, DISCLOSURE_LIMITS.atomsPerEpisode)
    episodes[text(key, 100) || 'episode'] = {
      conceptId: text(item.conceptId, 100),
      atoms,
      turns: Math.max(0, Math.floor(Number(item.turns) || 0)),
      withheld: item.withheld === true,
      updatedAt: text(item.updatedAt, 40),
    }
  }
  return { version: 1, episodes, updatedAt: text(source.updatedAt, 40) }
}

/** 记录一次揭示：把本轮说出去的解法要素累进同一 episode，不覆盖历史。 */
export function recordDisclosure(input, { episodeId = '', conceptId = '', text: revealed = '', source = 'model', at = new Date() } = {}) {
  const ledger = normalizeDisclosure(input)
  const episode = text(episodeId || conceptId || 'default', 100)
  const atoms = solutionAtoms(revealed)
  const previous = ledger.episodes[episode] || { conceptId: text(conceptId, 100), atoms: [], turns: 0, withheld: false, updatedAt: '' }
  const iso = at instanceof Date ? at.toISOString() : text(at, 40)
  ledger.episodes[episode] = {
    conceptId: text(conceptId, 100) || previous.conceptId,
    atoms: unique([...previous.atoms, ...atoms]).slice(-DISCLOSURE_LIMITS.atomsPerEpisode),
    turns: previous.turns + 1,
    withheld: previous.withheld,
    source: text(source, 40),
    updatedAt: iso,
  }
  const keys = Object.keys(ledger.episodes)
  if (keys.length > DISCLOSURE_LIMITS.episodes) {
    for (const key of keys.sort((a, b) => Date.parse(ledger.episodes[a].updatedAt || 0) - Date.parse(ledger.episodes[b].updatedAt || 0)).slice(0, keys.length - DISCLOSURE_LIMITS.episodes)) delete ledger.episodes[key]
  }
  ledger.updatedAt = iso
  return ledger
}

/** 累计披露比例：分母是这道题的要素总数，分子是已经说出去的。 */
export function disclosureRatio(input, { episodeId = '', conceptId = '', expectedAtoms = 0 } = {}) {
  const ledger = normalizeDisclosure(input)
  const episode = ledger.episodes[text(episodeId || conceptId || 'default', 100)]
  if (!episode || !episode.atoms.length) return { ratio: 0, revealed: 0, expected: Math.max(0, Math.floor(Number(expectedAtoms) || 0)), turns: 0 }
  const expected = Math.max(1, Math.floor(Number(expectedAtoms) || episode.atoms.length))
  return {
    ratio: Number(Math.min(1, episode.atoms.length / expected).toFixed(3)),
    revealed: episode.atoms.length,
    expected,
    turns: episode.turns,
  }
}

/** 硬门判定：说出去的要素占比超阈值，本轮起不再给完整解法。 */
export function shouldWithhold(input, { episodeId = '', conceptId = '', expectedAtoms = 0, maxRatio = MAX_RATIO_DEFAULT } = {}) {
  const state = disclosureRatio(input, { episodeId, conceptId, expectedAtoms })
  const blocked = state.ratio > Math.max(0, Math.min(1, Number(maxRatio) || MAX_RATIO_DEFAULT))
  return { blocked, ...state, reason: blocked ? `本轮起不再给完整解法：已揭示 ${state.revealed}/${state.expected} 个要素，跨 ${state.turns} 轮` : '' }
}

/** 标记收口已生效，供面板与巡检显示「这一课被门拦过」而不是静默。 */
export function markWithheld(input, episodeId, at = new Date()) {
  const ledger = normalizeDisclosure(input)
  const episode = ledger.episodes[text(episodeId, 100)]
  if (!episode) return ledger
  ledger.episodes[text(episodeId, 100)] = { ...episode, withheld: true, updatedAt: at instanceof Date ? at.toISOString() : text(at, 40) }
  return ledger
}

export function disclosureSummary(input) {
  const ledger = normalizeDisclosure(input)
  const episodes = Object.values(ledger.episodes)
  return {
    episodes: episodes.length,
    turns: episodes.reduce((sum, item) => sum + item.turns, 0),
    withheld: episodes.filter((item) => item.withheld).length,
    atoms: episodes.reduce((sum, item) => sum + item.atoms.length, 0),
  }
}
