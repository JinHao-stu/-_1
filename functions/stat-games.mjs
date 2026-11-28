/**
 * 统计小游戏 · 核心模拟（确定性、纯函数，云端/本地/Web 共用）
 * ------------------------------------------------------------
 * MiniGame.jsx 与 dev 测试共用同一套模拟，保证“网页看到的效果”和
 * “测试断言的数字”来自同一实现：
 *   - plinko   弹球板：小球逐层左右随机，落到底部槽位；多球叠加成钟形。
 *   - dice_heavy 重骰子：每轮掷 n 枚骰子取平均，重复很多轮，均值分布收窄。
 * 不依赖 DOM、不依赖 Math.random 之外的随机源（可在测试里传随机函数）。
 */

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

/**
 * 把随机函数变成可复现的种子随机（mulberry32）。同一种子 → 同一序列。
 */
export function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashSeed(value) {
  let hash = 2166136261
  const source = String(value ?? '')
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), 16777619)
  }
  return hash >>> 0
}

/**
 * 弹球板一次实验。
 * 每颗小球从顶部落下，经过 n 层钉子；每层以概率 p（uniform=0.5，skewed=0.62）
 * 向右偏一格，否则向左；最终落到某一槽位。槽位分布接近二项 → 钟形。
 * 这也直接展示了中心极限定理：哪怕单层随机是“偏”的，叠加很多层后仍然成钟。
 *
 * @returns {{ slots:number[], width:number, total:number, n:number, distribution:string }}
 */
export function plinkoTrial({
  ballCount = 600,
  n = 8,
  distribution = 'uniform',
  random = Math.random,
} = {}) {
  const balls = clampInt(ballCount, 1, 5000, 600) || 600
  const rows = clampInt(n, 2, 16, 8) || 8
  const bias = distribution === 'skewed' ? 0.62 : 0.5
  const slots = new Array(rows + 1).fill(0)
  for (let i = 0; i < balls; i += 1) {
    let pos = 0
    for (let r = 0; r < rows; r += 1) {
      if (random() < bias) pos += 1
    }
    slots[pos] += 1
  }
  return { slots, width: rows + 1, total: balls, n: rows, distribution: bias >= 0.5 ? distribution : 'uniform' }
}

/** 二项分布的理论中心（np）。 */
export function plinkoCenter({ n = 8, distribution = 'uniform' } = {}) {
  const rows = clampInt(n, 2, 16, 8) || 8
  const p = distribution === 'skewed' ? 0.62 : 0.5
  return rows * p
}

/**
 * 重骰子模拟：掷 d 枚骰子取平均，重复 rounds 轮；返回均值直方图与汇总。
 * 样本均值 ≈ 3.5；随 d 增大，分布向 3.5 收窄（σ/√n 变小）。
 *
 * @returns {{ counts:number[], mean:number, sd:number, dice:number, rounds:number, bins:number }}
 */
export function diceMeanTrial({
  dice = 3,
  throws = 800,
  random = Math.random,
} = {}) {
  const d = clampInt(dice, 1, 12, 3) || 3
  const rounds = clampInt(throws, 40, 6000, 800) || 800
  const bins = 24
  const counts = new Array(bins).fill(0)
  const minV = 1
  const maxV = 6
  let sum = 0
  for (let i = 0; i < rounds; i += 1) {
    let total = 0
    for (let j = 0; j < d; j += 1) total += Math.floor(random() * 6) + 1
    const mean = total / d
    sum += mean
    const index = Math.max(0, Math.min(bins - 1, Math.floor(((mean - minV) / (maxV - minV)) * bins)))
    counts[index] += 1
  }
  const mean = sum / rounds
  let variance = 0
  for (let i = 0; i < rounds; i += 1) {
    let total = 0
    for (let j = 0; j < d; j += 1) total += Math.floor(random() * 6) + 1
    const m = total / d
    variance += (m - mean) ** 2
  }
  variance /= rounds
  return {
    counts,
    mean: Number(mean.toFixed(3)),
    sd: Number(Math.sqrt(variance).toFixed(3)),
    dice: d,
    rounds,
    bins,
  }
}

/** 单个骰子的均值与标准差（理论值，便于对照）。 */
export const DICE_THEORY = Object.freeze({
  mean: 3.5,
  sd: Number(Math.sqrt(35 / 12).toFixed(3)),
})