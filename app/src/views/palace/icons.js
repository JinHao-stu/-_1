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

/** 像素皮肤的运动 / 爱好图标：原仓库有 42 个专用图标，这里用同一组语义的 emoji 兜底。 */
const EMOJI = {
  climb: '🧗', ski: '🎿', snowboard: '🏂', tennis: '🎾', badminton: '🏸', pingpong: '🏓',
  basketball: '🏀', football: '⚽', run: '🏃', swim: '🏊', yoga: '🧘', bike: '🚲',
  skate: '🛹', surf: '🏄', row: '🚣', gym: '🏋️', hike: '🥾', camp: '🏕️',
  coffee: '☕', tea: '🍵', wine: '🍷', cook: '🍳', bake: '🥐', read: '📚',
  film: '🎬', music: '🎧', podcast: '🎙️', game: '🎮', draw: '🎨', photo: '📷',
  code: '💻', chess: '♟️', puzzle: '🧩', plant: '🌱', cat: '🐈', dog: '🐕',
  fish: '🐟', wave: '🌊', fire: '🔥', star: '⭐', moon2: '🌙', planet: '🪐',
}

const KEYWORDS = [
  [/攀岩|登山|hike|climb/i, 'climb'], [/滑雪|ski|snowboard/i, 'ski'], [/网球|tennis/i, 'tennis'],
  [/羽毛|badminton/i, 'badminton'], [/乒乓|ping.?pong/i, 'pingpong'], [/篮球|basketball/i, 'basketball'],
  [/足球|football|soccer/i, 'football'], [/跑步|跑|run/i, 'run'], [/游泳|swim/i, 'swim'],
  [/瑜伽|冥想|yoga|meditat/i, 'yoga'], [/骑行|单车|bike|cycl/i, 'bike'], [/滑板|skate/i, 'skate'],
  [/冲浪|surf/i, 'surf'], [/划船|赛艇|row/i, 'row'], [/健身|力量|gym/i, 'gym'], [/徒步|hiking/i, 'hike'],
  [/露营|camp/i, 'camp'], [/咖啡|coffee/i, 'coffee'], [/茶|tea/i, 'tea'], [/酒|wine/i, 'wine'],
  [/做饭|烹饪|cook/i, 'cook'], [/烘焙|面包|bake/i, 'bake'], [/读书|阅读|read|book/i, 'read'],
  [/电影|film|movie/i, 'film'], [/音乐|music/i, 'music'], [/播客|podcast/i, 'podcast'],
  [/游戏|game/i, 'game'], [/画画|绘画|draw|paint/i, 'draw'], [/摄影|photo/i, 'photo'],
  [/编程|代码|code|program/i, 'code'], [/棋|chess/i, 'chess'], [/拼图|puzzle/i, 'puzzle'],
  [/植物|园艺|plant/i, 'plant'], [/猫|cat/i, 'cat'], [/狗|dog/i, 'dog'], [/鱼|fish/i, 'fish'],
  [/海|wave|ocean/i, 'wave'], [/火|fire/i, 'fire'], [/星|star/i, 'star'], [/月亮|moon/i, 'moon2'],
  [/宇宙|行星|planet|space/i, 'planet'],
]

export const ICONS = [
  'moon', 'sun', 'rainbow', 'orange', 'open-book', 'shell', 'black-swan', 'snow-mountain',
  'earth', 'pufferfish', 'lotus-leaf', 'gold-coin', 'teardrop', 'mercury', 'venus', 'mars',
  ...Object.keys(EMOJI),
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
  const text = `${cell?.title || ''} ${cell?.subtitle || ''}`
  for (const [pattern, key] of KEYWORDS) if (pattern.test(text)) return key
  if (cell?.kind === 'group') return 'rainbow'
  if (cell?.kind === 'course') return 'open-book'
  return POOL[hash(String(cell?.id || '')) % POOL.length]
}

export const iconGlyph = (key) => EMOJI[key] || ''
export const iconUrl = (key) => URLS[key] || URLS.moon