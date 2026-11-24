import { buildSystem, normalizeFlashcards, parseCardsBlock, runJsonTask, searchExperiences, searchNotes } from './ai.js'
import { searchResearch, summarizeResearch } from './research.js'
import { streamChatWithReasoning } from '../components/chat/chat-stream.js'
import { workflowRunMarkdown } from './workflow-runner.js'

const MAX_OUTPUT = 12000

function boundedText(value, max = MAX_OUTPUT) {
  return String(value || '').slice(0, max)
}

function abortError() {
  return new DOMException('用户停止了运行', 'AbortError')
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError()
}

function priorContext(previous = []) {
  return previous.map((item, index) => (
    `### 前序步骤 ${index + 1} · ${item.kind}\n${boundedText(item.text, 5000)}`
  )).join('\n\n')
}

function researchContext(previous = []) {
  return previous.filter((item) => item.kind === 'search' && Array.isArray(item.items) && item.items.length).map((item) => (
    `### 前序文献检索\n${item.items.map((paper) => (
      `- ${paper.title || '未命名记录'}${paper.year ? ` (${paper.year})` : ''}${paper.doi ? ` · DOI ${paper.doi}` : ''}${paper.url ? ` · ${paper.url}` : ''}\n  证据级别：${paper.evidenceLevel || (paper.abstract ? 'L2 摘要' : 'L1 元数据')}${paper.abstract ? `\n  摘要：${boundedText(paper.abstract, 900)}` : ''}`
    )).join('\n')}`
  )).join('\n\n')
}

function stepInstruction(step, previous) {
  const rules = {
    search: '执行真实文献检索；只使用返回记录，不得补写 DOI、作者、年份或结论。',
    read: '精读材料，区分原文事实、你的推断和证据缺口。',
    ask: '围绕任务逐步推演，检查前提，说明不确定性与替代解释。',
    note: '把本步任务和前序真实产出整理成可保存的 Markdown 笔记正文。',
    cards: '根据已有真实产出制作最小问答闪卡；不要引入材料之外的新事实。',
    review: '根据已有产出生成自测题、参考答案和证据边界。',
  }
  return [
    `当前步骤类型：${step.kind}。${rules[step.kind]}`,
    `本步任务：${step.prompt}`,
    priorContext(previous),
    researchContext(previous),
  ].filter(Boolean).join('\n\n')
}

async function modelStep({ step, previous, context, signal, onDelta }) {
  throwIfAborted(signal)
  const query = `${step.title}\n${step.prompt}`
  const evidence = previous.filter((item) => item.kind === 'search' && Array.isArray(item.items) && item.items.length).flatMap((item) => item.items)
  const evidenceNote = evidence.length
    ? '文献记录来自服务端检索快照。只使用其中元数据与公开摘要；不得把摘要当作全文，不得补写样本量、效应量或因果结论。'
    : '本步没有服务端文献快照。不要把普通笔记或模型推测称为已核验文献证据。'
  const system = buildSystem({
    mode: step.kind === 'review' ? 'quiz' : 'guide',
    style: context.config?.prefs?.style || 'balanced',
    memories: (context.memory || []).filter((item) => item.quotable !== false).slice(0, 10),
    notes: searchNotes(context.notes || [], query, 4),
    skills: context.skills || [],
    plugins: context.plugins || [],
    experiences: searchExperiences(context.experiences || [], query, 3),
    strict: true,
    query,
    profileName: context.activeProfile?.model || context.activeProfile?.name || '模型',
  }) + `\n\n## 工作流证据约束\n${evidenceNote}\n如果材料不足，明确写出「证据不足」与需要补充的核验步骤，不要生成貌似完整的文献结论。`
  let streamed = ''
  const response = await streamChatWithReasoning({
    messages: [{ role: 'user', content: stepInstruction(step, previous) }],
    system,
    profileId: context.activeProfile.id,
    temperature: context.config?.prefs?.temperature,
    maxTokens: context.config?.prefs?.maxTokens,
  }, {
    signal,
    onDelta: (delta) => {
      streamed = boundedText(streamed + delta)
      onDelta?.(streamed)
    },
  })
  if (response?.aborted || signal?.aborted) throw abortError()
  const raw = streamed || response?.done?.text || response?.done?.content || response?.text || ''
  const parsed = parseCardsBlock(raw)
  const text = boundedText(parsed.text || raw)
  if (!text.trim()) throw new Error('模型没有返回有效内容')
  return { kind: step.kind, text, cards: parsed.cards }
}

export async function generateWorkflowCards({ step, previous, context, signal } = {}) {
  throwIfAborted(signal)
  const material = priorContext(previous)
  if (!material.trim()) throw new Error('没有可制卡的前序产出')
  if (context.activeProfile && context.canChat !== false) {
    return runJsonTask('flashcards', {
      title: step.title,
      content: material,
      count: 6,
      tags: ['工作流'],
      existing: (context.cards?.items || []).map((card) => card.front),
    }, { profileId: context.activeProfile.id, signal })
  }
  throw new Error('生成闪卡需要可用模型，请先配置模型')
}

async function synthesizeEvidence({ step, previous, context, signal }) {
  const search = previous.find((item) => item.kind === 'search' && Array.isArray(item.items) && item.items.length)
  if (!search) return null
  const summarized = await summarizeResearch({
    q: step.prompt,
    results: search.items,
    snapshotId: search.items[0]?.snapshotId || '',
    profileId: context.activeProfile?.id,
    limit: 8,
    signal,
  })
  throwIfAborted(signal)
  const text = boundedText(summarized?.text || '')
  if (!text.trim()) throw new Error('服务端没有生成有效的证据整理')
  return { ...summarized, text }
}

export async function generateWorkflowReview({ step, previous, context, signal } = {}) {
  const synthesis = await synthesizeEvidence({ step, previous, context, signal })
  const materials = synthesis ? `服务端证据整理：\n${synthesis.text}` : priorContext(previous)
  const system = [
    '你是严格的自测设计助手。只能依据给出的真实产出，不得补写事实或文献。',
    '先给出 3 道最小判别题，再给出参考答案、判断依据与证据边界。',
    '若材料没有服务端文献快照，明确标注「未核验文献」，不得把模型陈述称为事实。',
  ].join('\n')
  let output = ''
  const response = await streamChatWithReasoning({
    messages: [{ role: 'user', content: `自测任务：${step.prompt}\n\n材料：\n${materials.slice(0, 14000)}` }],
    system,
    profileId: context.activeProfile.id,
    temperature: 0.2,
    maxTokens: context.config?.prefs?.maxTokens,
  }, {
    signal,
    onDelta: (delta) => { output = boundedText(output + delta) },
  })
  if (response?.aborted || signal?.aborted) throw abortError()
  const text = boundedText(output || response?.done?.text || '')
  if (!text.trim()) throw new Error('模型没有返回有效自测内容')
  return { kind: 'review', text, evidenceStatus: synthesis?.evidenceStatus || 'unverified' }
}

export function createWorkflowExecutor(context = {}, { onLiveOutput } = {}) {
  return async ({ step, previous, signal }) => {
    if (step.kind === 'search') {
      const response = await searchResearch({ q: step.prompt, limit: 8, signal })
      throwIfAborted(signal)
      const results = Array.isArray(response?.results) ? response.results.slice(0, 20) : []
      if (!results.length) throw new Error('检索没有返回可用文献，请缩小或改写检索词后重试')
      const text = [
        `检索词：${step.prompt}`,
        `结果：${results.length} 条；快照：${response.snapshotId || '服务端未返回'}`,
        '',
        ...results.map((paper, index) => (
          `${index + 1}. **${paper.title || '未命名记录'}**${paper.year ? ` (${paper.year})` : ''}\n   ${paper.authors || '作者未知'} · ${paper.venue || paper.source || '来源未知'}${paper.doi ? ` · DOI ${paper.doi}` : ''}${paper.url ? ` · ${paper.url}` : ''}\n   证据：${paper.evidenceLevel || (paper.abstract ? 'L2 摘要' : 'L1 元数据')}${paper.abstract ? `\n   ${boundedText(paper.abstract, 700)}` : ''}`
        )),
        '',
        '注意：L1 仅核验元数据，L2 仅核验公开摘要；两者都不等于全文或定量证据核验。',
      ].join('\n')
      return { kind: 'search', text: boundedText(text), items: results }
    }

    if (step.kind === 'note') {
      const generated = await modelStep({
        step, previous, context, signal,
        onDelta: (text) => onLiveOutput?.({ stepId: step.id, kind: 'draft', text }),
      })
      const created = await context.createNote({
        title: `${step.title} · ${new Date().toISOString().slice(0, 10)}`,
        folder: '工作流产出',
        content: generated.text,
      })
      return { kind: 'note', text: generated.text, ref: created?.path || '' }
    }

    if (step.kind === 'cards') {
      let cards = []
      try {
        cards = await generateWorkflowCards({ step, previous, context, signal })
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw error
        const generated = await modelStep({
          step, previous, context, signal,
          onDelta: (text) => onLiveOutput?.({ stepId: step.id, kind: 'draft', text }),
        })
        cards = generated.cards.filter((card) => card?.type === 'flashcards').flatMap((card) => card.flashcards || [])
      }
      const normalized = normalizeFlashcards({ cards }).slice(0, 12)
      if (!normalized.length) throw new Error('模型没有返回有效闪卡')
      const saved = await context.addCards(normalized, 'workflow')
      const added = Array.isArray(saved?.added) ? saved.added : []
      const text = normalized.map((card, index) => `${index + 1}. **${card.front}**\n   ${card.back}`).join('\n\n')
      return { kind: 'cards', text: boundedText(`已保存 ${added.length || normalized.length} 张闪卡。\n\n${text}`), ref: added[0]?.id || '' }
    }

    if (step.kind === 'review') {
      const generated = await generateWorkflowReview({ step, previous, context, signal })
      onLiveOutput?.({ stepId: step.id, kind: 'draft', text: generated.text })
      return generated
    }

    const generated = await modelStep({
      step, previous, context, signal,
      onDelta: (text) => onLiveOutput?.({ stepId: step.id, kind: 'draft', text }),
    })
    return { kind: step.kind, text: generated.text }
  }
}

export async function saveWorkflowReport({ workflow, run, context }) {
  const report = workflowRunMarkdown(workflow, run)
  const saved = await context.createNote({
    title: `${workflow.name} · 运行报告`,
    folder: '工作流产出',
    content: report,
  })
  await context.logRun({
    id: run.runId,
    source: 'workflow',
    title: workflow.name,
    status: run.status,
    question: workflow.steps.map((step) => step.prompt).join('\n').slice(0, 2000),
    answer: report,
    meta: { runId: run.runId, workflowId: workflow.id, reportPath: saved?.path || '', steps: run.results.length },
    createdAt: run.startedAt,
  })
  return { ...saved, content: report }
}
