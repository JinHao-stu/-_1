// ============================================================
// COISLE Labs · 内置沙箱 HTML 小游戏目录
// 只暴露固定 id + 静态 HTML；模型/服务端只能选 id 与少量参数，
// 不能注入任意 HTML。渲染端必须使用 sandbox="allow-scripts"。
// ============================================================

import { MARKET_GAME_HTML } from './market.js'
import { PLINKO_CHALLENGE_HTML } from './plinko.js'
import { OPEN_SOURCE_GAMES } from './open-source.js'

const OPEN_GAME_MAP = Object.fromEntries(OPEN_SOURCE_GAMES.map((game) => [game.id, game]))

export const GAME_CATALOG = Object.freeze({
  ...OPEN_GAME_MAP,
  market_shop: {
    id: 'market_shop',
    title: '开小店：定价、进货、利润',
    subtitle: '14 天把现金从 100 做到 260；需求曲线实时回应价格。',
    concept: '经济学 · 供需与定价',
    kind: 'html',
    html: MARKET_GAME_HTML,
    defaultMode: 'shop',
  },
  mayor: {
    id: 'mayor',
    title: '当市长：预算与公共品',
    subtitle: '三年内把满意度做到 75；预算只有 100，先预测再分配。',
    concept: '经济学 · 预算约束与边际收益',
    kind: 'html',
    html: MARKET_GAME_HTML,
    defaultMode: 'mayor',
  },
  plinko_challenge: {
    id: 'plinko_challenge',
    title: '弹球板挑战：有限小球进目标槽',
    subtitle: '进目标槽 +10，相邻 +5；看分布，不赌单颗运气。',
    concept: '统计 · 二项分布与中心极限',
    kind: 'html',
    html: PLINKO_CHALLENGE_HTML,
    defaultMode: '',
  },
})

export const GAME_IDS = Object.keys(GAME_CATALOG)

export function isGameId(value) {
  return Object.prototype.hasOwnProperty.call(GAME_CATALOG, String(value || ''))
}

export function getGame(id) {
  const key = String(id || '')
  return isGameId(key) ? GAME_CATALOG[key] : null
}

/**
 * 取可直接放进 iframe srcDoc 的 HTML。
 * mode 只用于市场游戏的两个入口；其他游戏忽略。
 */
export function getGameHtml(id, { mode = '', ballCount = 15, n = 9, targetScore = 30 } = {}) {
  const game = getGame(id)
  if (!game) return ''
  const resolved = mode || game.defaultMode || ''
  let html = String(game.html).replace(/__MODE__/g, resolved === 'mayor' ? 'mayor' : 'shop')
  if (id === 'plinko_challenge') {
    const balls = Math.max(5, Math.min(60, Math.round(Number(ballCount) || 15)))
    const rows = Math.max(4, Math.min(16, Math.round(Number(n) || 9)))
    const target = Math.max(10, Math.min(500, Math.round(Number(targetScore) || 30)))
    html = html
      .replace(/__BALLS__/g, String(balls))
      .replace(/__ROWS__/g, String(rows))
      .replace(/__TARGET_SCORE__/g, String(target))
  }
  return html
}

export function listGames() {
  return GAME_IDS.map((id) => GAME_CATALOG[id])
}

export default GAME_CATALOG