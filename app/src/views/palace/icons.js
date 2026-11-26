/**
 * 水彩图标：来自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）的 vendor/icons，
 * 原设计资产来自设计负责人 @bbhh1226 的原型（Discussion #40）。
 * 已复制到 app/src/assets/palace/ 并在构建时由 Vite 打包，不依赖外链。
 * 格子没选图标时按 id 固定挑一个：分组默认彩虹，课程默认打开的书，其余随机分配但永远稳定。
 */
import moon from '../../assets/palace/moon.webp'
import sun from '../../assets/palace/sun.webp'
import rainbow from '../../assets/palace/rainbow.webp'
import orange from '../../assets/palace/orange.webp'
import openBook from '../../assets/palace/open-book.webp'
import shell from '../../assets/palace/shell.webp'
import blackSwan from '../../assets/palace/black-swan.webp'
import snowMountain from '../../assets/palace/snow-mountain.webp'
import earth from '../../assets/palace/earth.webp'
import pufferfish from '../../assets/palace/pufferfish.webp'
import lotusLeaf from '../../assets/palace/lotus-leaf.webp'
import goldCoin from '../../assets/palace/gold-coin.webp'
import teardrop from '../../assets/palace/teardrop.webp'
import mercury from '../../assets/palace/mercury.webp'
import venus from '../../assets/palace/venus.webp'
import mars from '../../assets/palace/mars.webp'

export const ICONS = [
  'moon', 'sun', 'rainbow', 'orange', 'open-book', 'shell', 'black-swan', 'snow-mountain',
  'earth', 'pufferfish', 'lotus-leaf', 'gold-coin', 'teardrop', 'mercury', 'venus', 'mars',
]

const URLS = {
  moon, sun, rainbow, orange, 'open-book': openBook, shell, 'black-swan': blackSwan, 'snow-mountain': snowMountain,
  earth, pufferfish, 'lotus-leaf': lotusLeaf, 'gold-coin': goldCoin, teardrop, mercury, venus, mars,
}

const POOL = ICONS.filter(k => k !== 'rainbow' && k !== 'open-book')

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function iconOf(cell) {
  if (cell?.icon !== undefined && ICONS.includes(cell.icon)) return cell.icon
  if (cell?.kind === 'group') return 'rainbow'
  if (cell?.kind === 'course') return 'open-book'
  return POOL[hash(String(cell?.id || '')) % POOL.length]
}

export const iconUrl = (key) => URLS[key] || URLS.moon