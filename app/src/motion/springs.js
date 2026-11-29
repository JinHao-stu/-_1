// 弹簧参数原样取自 designbookmark `motion-src/shared/tokens.css`。
// 对应关系：--spring-follow:900 50 → { stiffness: 900, damping: 50 }，不改编数值。
// 说明：framer-motion 的弹簧求解与 designbookmark 自带积分器同源
// （a = -k·(x-target) - c·v），所以保留 stiffness/damping 就保住了手感。

export const SPRINGS = {
  follow: { stiffness: 900, damping: 50 },   // --spring-follow：跟手，不回弹
  settle: { stiffness: 280, damping: 22 },   // --spring-settle：落地，一次小回弹
  soft: { stiffness: 260, damping: 24 },     // --spring-soft：面板/大位移
  lead: { stiffness: 620, damping: 36 },     // --spring-lead：领先边
  trail: { stiffness: 190, damping: 19 },    // --spring-trail：滞后边（拉伸感来源）
  pop: { stiffness: 520, damping: 16 },      // --spring-pop：图标/数字弹一下
  fade: { stiffness: 420, damping: 32 },     // --spring-fade：透明度与小位移
  islandW: { stiffness: 380, damping: 24 },  // --island-w
  islandH: { stiffness: 300, damping: 22 },  // --island-h
  gooOut: { stiffness: 230, damping: 15 },   // --goo-out
  gooIn: { stiffness: 520, damping: 34 },    // --goo-in
  dockLead: { stiffness: 640, damping: 38 }, // --dock-lead
  dockTrail: { stiffness: 150, damping: 16 },// --dock-trail
}

export const STAGGER_MS = 45 // --stagger

const REDUCE = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
  : false

// 生成 framer-motion 可以直接吃的 transition。
// 用户开启"减少动态效果"时退化为极短补间，不让动画变成眩晕源。
export function spring(name = 'settle', extra) {
  if (REDUCE) return { duration: 0.12, ease: [0.22, 1, 0.36, 1], ...extra }
  const preset = typeof name === 'string' ? SPRINGS[name] : name
  return { type: 'spring', ...(preset || SPRINGS.settle), ...extra }
}

export const easeOut = [0.22, 1, 0.36, 1]
export const reducedMotion = REDUCE