/**
 * 现场生成工作室 · 分步提示词
 * ------------------------------------------------------------
 * 每一步只让模型做一件事，因此每步都能稳稳落在云端 55 秒预算内；
 * 步骤之间用上一歩的产物继续，质量随等待时间上升（用户可选档位）。
 */

const clamp = (value, max) => String(value ?? '').slice(0, max)

const RULES = [
  '必须是自包含单文件 HTML：内联 CSS/JS，不引用任何外部图片、字体、CDN 或网络请求。',
  '用 canvas 或 DOM 做交互；键盘与触摸都能操作；有明确目标、分数或关卡、开始与重开。',
  '画面要有反馈：命中/失误/得分都要有可见动效（粒子、缩放、闪白、弹跳之一），不要静态贴图感。',
  '适配 320–1200px 宽；body 不滚动；<title> 写作品名。',
  '玩法必须直接练用户给的概念：把概念变成操作、决策或关卡，不许只换皮。',
]

export function buildStepPrompt({ step, job }) {
  const kind = job.kind === 'lab' ? '实验' : '小游戏'
  const topic = clamp(job.conceptName || job.topic, 600)
  const base = `主题：${topic}\n类型：${kind}\n档位：${job.tier}`
  if (step === 'spec') {
    return {
      system: '你是游戏/实验策划。只输出 JSON，不要代码块、不要解释。',
      messages: [{
        role: 'user',
        content: [
          base,
          '',
          '第一步只做设计，不写代码。输出：',
          '{"title":"作品名","goal":"玩家要达成的目标（一句话）","mechanic":"核心玩法循环（输入→反馈→判定→推进）","progression":"难度或关卡如何变化","feedback":"命中/失误/得分各给什么视觉反馈","practiceCheck":"一局之后怎么知道玩家真的学会了这个概念"}',
          '',
          '要求：玩法必须直接练主题概念；机制要能在 60–120 秒一局里跑完；不要写空形容词。',
        ].join('\n'),
      }],
      temperature: 0.4,
      maxTokens: 700,
    }
  }
  if (step === 'palette') {
    return {
      system: '你是像素美术指导。只输出 JSON，不要代码块。',
      messages: [{
        role: 'user',
        content: [
          base,
          job.spec ? `设计说明：${clamp(job.spec, 1600)}` : '',
          '',
          '为这个作品定一套统一的像素配色与画面基调，输出：',
          '{"palette":{"bg":"#…","ground":"#…","accent":"#…","good":"#…","bad":"#…","text":"#…"},"pixelScale":3,"effects":["命中火花","得分飘字","失误闪白"],"style":"4399 街机感 / 星露谷式温暖像素 之一，并说明为什么"}',
          '',
          '要求：颜色数量 ≤8 主色；给出对比度足够的可读文字色；effects 必须是能在 canvas 里用代码画出来的效果，不要依赖图片素材。',
        ].join('\n'),
      }],
      temperature: 0.5,
      maxTokens: 500,
    }
  }
  if (step === 'code') {
    return {
      system: `你是 ${kind}工程师。直接输出完整可运行的单文件 HTML：从 <!DOCTYPE html> 开始，到 </html> 结束。不要 JSON，不要 Markdown 代码块，不要解释。`,
      messages: [{
        role: 'user',
        content: [
          base,
          job.spec ? `设计说明（必须实现）：${clamp(job.spec, 2000)}` : '',
          job.palette ? `配色与特效（必须采用）：${clamp(job.palette, 1200)}` : '',
          '',
          ...RULES,
          job.tier === 'rich'
            ? '规模要求：目标 300–420 行，包含完整游戏循环、得分与关卡推进、命中/失误反馈动效、结束结算与重开。'
            : '规模要求：目标 180–260 行，先把核心循环与反馈做扎实，不堆多余系统。',
        ].join('\n'),
      }],
      temperature: 0.55,
      maxTokens: job.tier === 'rich' ? 4200 : 2600,
    }
  }
  if (step === 'check') {
    return {
      system: '你是严格的 QA。只输出 JSON，不要代码块。',
      messages: [{
        role: 'user',
        content: [
          base,
          `待检查代码：\n${clamp(job.html, 24000)}`,
          '',
          '按可玩性清单检查，输出：',
          '{"ok":true|false,"problems":[{"issue":"具体现象","fix":"要改哪一处"}],"playable":"能否只用键盘/触摸完成一局目标","teachesConcept":true|false}',
          '',
          '重点看：能不能开始、能不能重开、有没有胜负判定、有没有外部资源引用、有没有明显的运行时错误（未定义变量、拼写错误、事件没绑定）、玩法是否真的在练主题概念。',
          '只列真正会导致玩不了或学不到的问题，最多 4 条。',
        ].join('\n'),
      }],
      temperature: 0.2,
      maxTokens: 700,
    }
  }
  if (step === 'polish') {
    return {
      system: '你是修复工程师。直接输出修正后的完整单文件 HTML，从 <!DOCTYPE html> 到 </html>。不要解释、不要代码块包裹。',
      messages: [{
        role: 'user',
        content: [
          base,
          `当前代码：\n${clamp(job.html, 24000)}`,
          job.notes ? `QA 指出的问题（逐条修掉）：${clamp(job.notes, 2000)}` : '',
          '',
          '只修问题，不要重写已经能玩的部分；保持总行数不超过 460 行。',
        ].join('\n'),
      }],
      temperature: 0.3,
      maxTokens: 4600,
    }
  }
  throw Object.assign(new Error(`未知生成步骤：${step}`), { code: 'STEP_UNKNOWN' })
}

/** 从模型返回里取正文：code/polish 步要 HTML，其余要 JSON 文本。 */
export function stepOutput(step, text) {
  const value = String(text || '').trim()
  if (!value) throw Object.assign(new Error('模型没有返回内容'), { code: 'EMPTY' })
  if (step === 'code' || step === 'polish') return { html: value }
  return { notes: value, spec: step === 'spec' ? value : undefined, palette: step === 'palette' ? value : undefined }
}
