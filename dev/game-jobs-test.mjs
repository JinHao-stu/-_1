import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GAME_TIERS,
  advanceJob,
  createJob,
  jobProgress,
  nextStep,
  normalizeJob,
  normalizeJobsDoc,
  tierSteps,
  upsertJob,
} from '../functions/game-jobs.mjs'
import { buildStepPrompt, stepOutput } from '../functions/game-studio.mjs'

test('tiers define step pipelines and progress follows them', () => {
  assert.deepEqual(tierSteps('rich'), ['spec', 'palette', 'code', 'check', 'polish'])
  assert.deepEqual(tierSteps('standard'), ['spec', 'code', 'check'])
  assert.deepEqual(tierSteps('nonsense'), ['spec', 'code', 'check'])

  const job = createJob({ id: 'gj_1', kind: 'game', tier: 'standard', topic: '中心极限定理', concept: { id: 'c1', name: 'CLT' } })
  assert.equal(job.status, 'queued')
  assert.equal(nextStep(job), 'spec')
  assert.equal(jobProgress(job), 0)
  assert.equal(job.conceptName, 'CLT')
})

test('advancing a job runs one step at a time and completes in order', async () => {
  let job = createJob({ id: 'gj_2', tier: 'standard', topic: '导数' })
  const seen = []
  job = await advanceJob(job, {
    run: async (step) => {
      seen.push(step)
      if (step === 'code') return { html: '<!DOCTYPE html><html></html>' }
      if (step === 'check') return { notes: '{"ok":true}' }
      return { spec: '{"title":"x"}' }
    },
  })
  assert.deepEqual(seen, ['spec'])
  for (let round = 0; round < 2; round += 1) {
    job = await advanceJob(job, {
      run: async (step) => {
        seen.push(step)
        return step === 'code' ? { html: '<!DOCTYPE html><html></html>' } : { notes: 'ok' }
      },
    })
  }
  assert.deepEqual(seen, ['spec', 'code', 'check'], '每步只执行一次，按 spec → code → check 推进')
  assert.equal(job.status, 'done')
  assert.equal(nextStep(job), null)
  assert.equal(jobProgress(job), 100)
  assert.match(job.html, /<!DOCTYPE html>/)
})

test('a failed self-check still delivers the HTML that already exists', async () => {
  let job = createJob({ id: 'gj_3', tier: 'standard', topic: '贝叶斯' })
  job = await advanceJob(job, { run: async () => ({ spec: 's' }) })
  job = await advanceJob(job, { run: async () => ({ html: '<!DOCTYPE html><html>ok</html>' }) })
  job = await advanceJob(job, { run: async () => { throw new Error('模型超时') } })
  assert.equal(job.status, 'done', '自检失败不该让整单报废')
  assert.match(job.html, /ok/)
  assert.match(job.notes, /自检未通过/)
  assert.equal(job.error, '')
})

test('jobs survive old shapes and the store keeps running jobs while trimming', () => {
  const legacy = normalizeJob({ id: 'gj_old', topic: '旧任务', status: 'weird', stepsDone: ['code', 'not-a-step'] })
  assert.equal(legacy.tier, 'standard')
  assert.equal(legacy.status, 'queued')
  assert.deepEqual(legacy.stepsDone, ['code'])
  assert.equal(normalizeJob(null), null)

  const doc = { version: 1, jobs: Array.from({ length: 45 }, (_, index) => ({ id: `gj_${index}`, topic: 't', tier: 'fast' })) }
  const running = { id: 'gj_live', topic: 't', tier: 'rich', status: 'running' }
  const next = upsertJob(doc, running)
  assert.equal(next.jobs.length, 40)
  assert.ok(next.jobs.some((item) => item.id === 'gj_live'))
  assert.equal(normalizeJobsDoc(null).jobs.length, 0)
})

test('step prompts stay inside the cloud budget and only ask for one thing', () => {
  const job = createJob({ id: 'gj_4', tier: 'rich', topic: '抛体运动' })
  const code = buildStepPrompt({ step: 'code', job })
  assert.ok(code.maxTokens <= 4600)
  assert.match(code.system, /单文件 HTML/)
  assert.match(buildStepPrompt({ step: 'spec', job }).messages[0].content, /第一步只做设计/)
  assert.throws(() => buildStepPrompt({ step: 'nope', job }), /未知生成步骤/)
  assert.deepEqual(stepOutput('code', '<!DOCTYPE html><p>x</p>'), { html: '<!DOCTYPE html><p>x</p>' })
  assert.equal(stepOutput('spec', '{"title":"a"}').spec, '{"title":"a"}')
  assert.throws(() => stepOutput('code', '   '), /没有返回内容/)
})
