/**
 * 预算档位（S16/S19 延伸）：主聊天与专家团共用同一个用户设置。
 * ------------------------------------------------------------
 * 以前档位只活在 SupervisorChat 的组件 state 里，刷新即回 standard，
 * 主聊天更是完全不知道用户选过什么——"预算由用户掌控"这条要求其实没接通。
 * 这里把它落到 owner 作用域，两个入口读同一份，切换账号不串味。
 */
import { readScoped, writeScoped } from './owner-scope.js'

const BASE = 'coisle.budget.tier.v1'
export const BUDGET_TIERS = [
  { id: 'fast', label: '快速', note: '不扇出，直接答' },
  { id: 'standard', label: '标准', note: '默认：最多 2 路并行' },
  { id: 'deep', label: '深入', note: '最多 4 路并行，核验更严' },
  { id: 'max', label: '全量', note: '最多 8 路并行，成本最高' },
]

export function readBudgetTier(fallback = 'standard') {
  let raw = ''
  try { raw = readScoped(BASE) } catch { raw = '' }
  const value = String(raw || '').trim()
  return BUDGET_TIERS.some((tier) => tier.id === value) ? value : fallback
}

export function writeBudgetTier(tier) {
  const value = String(tier || '').trim()
  if (!BUDGET_TIERS.some((tier) => tier.id === value)) return false
  try { writeScoped(BASE, value) } catch { return false }
  return true
}

export function budgetLabel(tier) {
  const found = BUDGET_TIERS.find((item) => item.id === tier)
  return found ? found.label : '标准'
}
