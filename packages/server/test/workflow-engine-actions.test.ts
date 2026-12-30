import type { WorkflowEdge, WorkflowNode } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type VideoPort } from '../src/workflows/workflow-engine.js'
import { e, flush, n, rig } from './workflow-engine-rig.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A fake render. end finishes it. */
function fakeVideo() {
  const started: { episode: string; final: boolean }[] = []
  const canceled: string[] = []
  const ends = new Map<string, (r: Awaited<ReturnType<VideoPort['wait']>>) => void>()
  const port: VideoPort = {
    start: (q) => {
      if (q.episode.includes('missing')) throw new Error(`there is no episode.json file: ${q.episode}`)
      started.push(q)
      return `v${started.length}`
    },
    wait: (id, signal) =>
      new Promise((resolve) => {
        ends.set(id, resolve)
        signal.addEventListener('abort', () => resolve({ status: 'aborted' }), { once: true })
      }),
    cancel: (id) => void canceled.push(id),
  }
  return { port, started, canceled, end: (id: string, r: Awaited<ReturnType<VideoPort['wait']>>) => ends.get(id)!(r) }
}

const videoFlow = (config: Record<string, unknown>): [WorkflowNode[], WorkflowEdge[]] => [
  [
    n('a', 'trigger.ticket', { event: 'status', status: 'progress' }),
    n('v', 'action.video', config),
    n('z', 'action.notify', { text: 'rendered' }),
  ],
  [e('a', 'v'), e('v', 'z')],
]

test('action.video: fills the path with ticket variables and renders, and goes to the next node only when done', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: ' /v/{{ticket.key}}/episode.json ', final: true }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  expect(video.started).toEqual([{ episode: '/v/PIT-7/episode.json', final: true }])
  expect(r.runs()[0]!.steps.v).toBe('running')
  expect(r.notices).toEqual([])
  video.end('v1', { status: 'done' })
  await flush()
  expect(r.notices).toEqual(['rendered'])
  expect(r.runs()[0]!.status).toBe('done')
  expect(video.canceled).toEqual([])
})

test('action.video: when the render fails or someone cancels it, the run ends as failed', async () => {
  for (const [end, said] of [
    [{ status: 'failed', error: 'scene 3: unknown field' }, 'scene 3: unknown field'],
    [{ status: 'canceled' }, 'The render was canceled'],
  ] as const) {
    const video = fakeVideo()
    const r = rig({ video: video.port })
    r.add(...videoFlow({ episode: '/v/episode.json' }))
    r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
    video.end('v1', end)
    await flush()
    expect(r.runs()[0]!.status).toBe('failed')
    expect(r.runs()[0]!.error).toBe(`v(v): ${said}`)
    expect(r.notices).toEqual([])
  }
})

test('action.video: cancelling the run cancels the render too', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: '/v/episode.json' }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  r.engine.cancel(r.runs()[0]!.id)
  await flush()
  expect(video.canceled).toEqual(['v1'])
  expect(r.runs()[0]!.status).toBe('canceled')
  expect(r.runs()[0]!.steps.v).toBe('skipped')
})

test('action.video: when the time limit passes, stops the render and ends as failed', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: '/v/episode.json', timeoutMin: 2 }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  await vi.advanceTimersByTimeAsync(119_000)
  expect(r.runs()[0]!.status).toBe('running')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(video.canceled).toEqual(['v1'])
  expect(r.runs()[0]!.status).toBe('failed')
  expect(r.runs()[0]!.error).toBe('v(v): The render did not finish within 2 minutes and was stopped')
})

test('action.video: with no path, a wrong path or no engine, it cannot start and fails', async () => {
  const cases: [Record<string, unknown>, boolean, string][] = [
    [{ episode: '' }, true, 'There is no path to the episode file (episode.json)'],
    [{ episode: '/v/missing/episode.json' }, true, 'there is no episode.json file: /v/missing/episode.json'],
    [{ episode: '/v/episode.json', timeoutMin: 0 }, true, 'The wait time is not valid: 0'],
    [{ episode: '/v/episode.json' }, false, 'This server has no video engine'],
  ]
  for (const [config, has, said] of cases) {
    const video = fakeVideo()
    const r = rig(has ? { video: video.port } : {})
    r.add(...videoFlow(config))
    r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
    await flush()
    expect(r.runs()[0]!.error).toBe(`v(v): ${said}`)
    expect(video.started).toEqual([])
  }
})

function reviewRig(answers: string[]) {
  const order: string[] = [],
    prompts: string[] = []
  const r = rig({
    work: async (m, ref, prompt) => {
      order.push(m.name + '@' + ref.worktreeId)
      prompts.push(prompt)
      return answers.shift() ?? '[수정 1]\nstill failing'
    },
  })
  const id = r.add(
    [
      n('start', 'trigger.manual'),
      n('fix', 'agent.assign', { who: 'm1', chatOnly: false }),
      n('test', 'agent.assign', { who: 'm2', chatOnly: false }),
      n('qa', 'agent.assign', { who: 'm2', chatOnly: false, reviewTargets: ['fix'] }),
    ],
    [e('start', 'fix'), e('fix', 'test'), e('test', 'qa')],
  )
  return { ...r, id, order, prompts }
}
test('passes the review comments to the assignee for fixes and completes the regression check and the re-review', async () => {
  const r = reviewRig([
    'First draft',
    'Test',
    '[수정 1]\nInput error',
    'Fixed',
    'Tests pass',
    '[통과]\nNot reproduced.',
  ])
  r.engine.start(r.id)
  await flush()
  await flush()
  expect(r.order).toEqual(['m1@wt', 'm2@wt', 'm2@wt', 'm1@wt', 'm2@wt', 'm2@wt'])
  expect(r.prompts[3]).toContain('Input error')
  expect(r.runs()[0]?.status).toBe('done')
  expect(r.runs()[0]?.replies?.at(-1)?.text).toContain('Re-review passed')
})
test.each(['There is a problem', '[수정 2]\nOut of scope', '[수정 1]', '[FIX 0]\nInvalid', '[FIX 1]', '[P**ASS]'])(
  'refuses an ambiguous or disallowed review result: %s',
  async (answer) => {
    const r = reviewRig(['First draft', 'Verified', answer])
    r.engine.start(r.id)
    await flush()
    expect(r.runs()[0]?.status).toBe('failed')
    expect(r.order).toHaveLength(3)
  },
)
test('when it still fails after three fixes, it is not completed', async () => {
  const r = reviewRig([])
  r.engine.start(r.id)
  for (let i = 0; i < 6; i++) await flush()
  expect(r.runs()[0]?.status).toBe('failed')
  expect(r.runs()[0]?.reworks).toHaveLength(3)
  expect(r.order).toHaveLength(12)
})

test('English review verdicts repeat only the designated work and pass re-review', async () => {
  const r = reviewRig(['Draft', 'Verified', '[FIX 1]\nInput error', 'Fixed', 'Verified', '[PASS]\nChecked'])
  r.engine.start(r.id)
  await flush()
  await flush()
  expect(r.order).toEqual(['m1@wt', 'm2@wt', 'm2@wt', 'm1@wt', 'm2@wt', 'm2@wt'])
  expect(r.runs()[0]?.status).toBe('done')
})
test.each(['[STOP]', '[중단]'])('ends review on %s without dispatching another step', async (marker) => {
  const answer = marker + '\nCannot verify.'
  const r = reviewRig(['Draft', 'Verified', answer])
  r.engine.start(r.id)
  await flush()
  expect(r.runs()[0]?.status).toBe('canceled')
  expect(r.runs()[0]?.replies?.at(-1)?.text).toBe(answer)
  expect(r.order).toHaveLength(3)
})
