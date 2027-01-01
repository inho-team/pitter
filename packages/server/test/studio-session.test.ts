import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { snapUs, validateTimeline, timelineLayers, normalizeLayers } from '../src/video/studio-time.js'
import { Studio } from '../src/video/studio.js'

// Keep file revisions, persistence and proposal handling real. Only simulate the engine boundary.
function fixture(broken?: 'rate' | 'overlap' | 'negative' | 'inverted') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'studio-session-')))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const episode = join(dir, 'episode.json')
  const raw = JSON.stringify({
    lines: ['a', 'b'].map((id) => ({ id, narration: id })),
    scenes: ['a', 'b'].map((id) => ({
      kind: 'title',
      heading: id,
      lines: [id],
      background: '#123456',
      camera_path: { keys: [1] },
    })),
  })
  writeFileSync(episode, raw)
  let now = 1000
  async function engine(args: string[]) {
    const ok = (data: unknown) => ({ out: JSON.stringify(data), err: '', code: 0 })
    if (args[0] === 'check') return ok({ ok: true })
    if (args[0] === 'frame') {
      writeFileSync(args[args.indexOf('--out') + 1]!, JSON.parse(readFileSync(args[1]!, 'utf8')).scenes[0].heading)
      return ok({})
    }
    if (args[0] !== 'timeline') throw Error('Unexpected engine call')
    const doc = JSON.parse(readFileSync(args[2]!, 'utf8'))
    const fault = args[2] !== episode ? broken : undefined
    const span = (i: number) => ({ start: i, end: i + 1 })
    const sceneSpan = (i: number) => {
      if (fault === 'overlap' && i === 1) return { start: 0.8, end: 2 }
      if (fault === 'negative' && i === 0) return { start: -0.001, end: 1 }
      if (fault === 'inverted' && i === 0) return { start: 1, end: 0 }
      return span(i)
    }
    return ok({
      totalSecs: 2,
      fps: fault === 'rate' ? 24 : 30,
      lines: doc.lines.map(({ id }: { id: string }, i: number) => ({
        ...span(i),
        id,
        gainDb: doc.audio?.narration_gain_db?.[id] ?? 0,
      })),
      scenes: doc.scenes.map(({ kind }: { kind: string }, i: number) => ({ ...sceneSpan(i), kind })),
    })
  }
  const start = () => new Studio(engine, dir, join(dir, 'state'), () => now)
  const open = { action: 'open', episode } as const
  return {
    start,
    episode,
    raw,
    open,
    expire: () => {
      now += 31000
    },
    read: () => readFileSync(episode, 'utf8'),
  }
}

test('draft previews expire, proposals survive restart, and approval and undo preserve the original', async () => {
  const { start, episode, raw, open, read, expire } = fixture()
  const s = start()
  const [{ project: p }, other] = await Promise.all([s.request(open), s.request(open)])
  expect(other.project).toEqual(p)
  expect(await s.request({ action: 'recent' })).toEqual({ recent: [episode] })
  expect(await s.request({ action: 'poll', episode, since: p!.seq })).toEqual({})
  const base = { episode, revision: p!.revision }
  const edit = { target: 'scene', index: 0, field: 'heading', value: 'new' } as const
  const actor = 'editor'
  const draft = await s.request({ ...base, action: 'cursor', at: 0, edit, actor })
  const draftId = draft.project!.cursors![0]!.draftId!
  const preview = { ...base, action: 'preview', at: 0 } as const
  expect((await s.request({ ...preview, draftId })).image).toBe('data:image/png;base64,bmV3')
  expire()
  await expect(s.request({ ...preview, draftId })).rejects.toThrow(/expired/)
  const proposal = await s.request({ ...base, action: 'propose', actor, edit })
  const id = proposal.project!.pending[0]!.id
  await expect(s.request({ ...base, action: 'edit', edit })).rejects.toThrow(/pending/)
  expect(read()).toBe(raw)
  const next = start()
  expect((await next.request({ ...preview, proposal: id })).image).toBe('data:image/png;base64,bmV3')
  const accepted = await next.request({ ...base, action: 'review', id, accept: true })
  expect(JSON.parse(read()).scenes[0].heading).toBe('new')
  expect(accepted.project!.history[0]!.status).toBe('accepted')
  await expect(next.request({ ...base, action: 'undo' })).rejects.toThrow(/changed/)
  await start().request({ episode, revision: accepted.project!.revision, action: 'undo' })
  expect(read()).toBe(raw)
})

test('moving scenes keeps narration and gain together and invalid edits leave files intact', async () => {
  const { start, episode, open, read, raw } = fixture()
  const s = start()
  const base = { episode, revision: (await s.request(open)).project!.revision }
  const gain = { target: 'line', index: 0, field: 'gain_db', value: '-14' } as const
  await expect(s.request({ ...base, action: 'edit', edit: { ...gain, value: '13' } })).rejects.toThrow(/level/)
  await expect(s.request({ ...base, action: 'move', from: 0, to: 0 })).rejects.toThrow(/different/)
  for (const value of ['{', '{}']) {
    await expect(
      s.request({ ...base, action: 'edit', edit: { target: 'scene', field: 'camera_path', index: 0, value } }),
    ).rejects.toThrow(/camera/)
  }
  expect(read()).toBe(raw)
  const saved = await s.request({ ...base, action: 'edit', edit: gain })
  const moved = await s.request({ episode, revision: saved.project!.revision, action: 'move', from: 0, to: 1 })
  expect(moved.project!.lines.map((l) => [l.id, l.gainDb])).toEqual([
    ['b', 0],
    ['a', -14],
  ])
  expect(JSON.parse(read()).scenes[1].lines).toEqual(['a'])
  const edit = { target: 'scene', index: 1, field: 'camera_path', value: '{"keys":[2]}' } as const
  const before = read()
  const revision = moved.project!.revision
  const proposed = await s.request({ episode, revision, action: 'propose', actor: 'editor', edit })
  const id = proposed.project!.pending[0]!.id
  const rejected = await s.request({ episode, revision, action: 'review', id, accept: false })
  expect(rejected.project!.pending).toEqual([])
  expect(read()).toBe(before)
})

test('fractional frame rates and sample boundaries snap once', () => {
  for (const [fps, expected] of [
    [23.976, 41708],
    [29.97, 33367],
    [59.94, 16683],
  ] as const) {
    expect(snapUs(1_000_000 / fps, fps)).toBe(expected)
    expect(snapUs(expected, fps)).toBe(expected)
    expect(snapUs(1_001_000_000, fps)).toBe(1_001_000_000)
  }
  expect(snapUs(23, 48000)).toBe(21)
  const layers = timelineLayers(
    {
      fps: 30,
      lines: [{ id: 'a', start: 0, end: 1 }],
      scenes: [
        { start: -1, end: 1 },
        { start: 0.9, end: 2 },
      ],
    },
    [['a'], ['missing']],
  )
  expect(validateTimeline(layers, 30).map((e) => e.code)).toEqual(
    expect.arrayContaining(['NegativeLayerStart', 'LayerOverlap', 'MissingReference']),
  )
  const clean = normalizeLayers(layers, 30)
  expect(normalizeLayers(clean, 30)).toEqual(clean)
  expect(validateTimeline(clean, 30).map((e) => e.code)).toEqual(['MissingReference'])
  expect(validateTimeline([{ ...layers[0]!, startUs: 5, endUs: 1 }], 30).map((e) => e.code)).toEqual(
    expect.arrayContaining(['InvalidRange', 'OffGridLayerBoundary']),
  )
})

test('history lock protects undo, redo and named checkpoints past eviction', async () => {
  const { start, open, episode, read, raw, expire } = fixture()
  const studio = start()
  let revision = (await studio.request(open)).project!.revision
  const history = (operation: 'lock' | 'release' | 'checkpoint' | 'restore' | 'redo', lockId?: string, name?: string) =>
    studio.request({ action: 'history', episode, revision, operation, lockId, name })
  const { lockId } = await history('lock')
  expect(lockId).toBeTruthy()
  await expect(history('lock')).rejects.toThrow(/session/)
  await history('checkpoint', lockId, 'first')
  for (let i = 0; i < 201; i++) {
    const result = await studio.request({
      action: 'edit',
      episode,
      revision,
      edit: { target: 'scene', field: 'heading', index: 0, value: 'version ' + i },
    })
    revision = result.project!.revision
  }
  const latest = read()
  await expect(studio.request({ action: 'undo', episode, revision })).rejects.toThrow(/session/)
  await expect(history('restore', undefined, 'first')).rejects.toThrow(/session/)
  revision = (await history('restore', lockId, 'first')).project!.revision
  expect(read()).toBe(raw)
  revision = (await studio.request({ action: 'undo', episode, revision, lockId })).project!.revision
  expect(read()).toBe(latest)
  await expect(history('redo')).rejects.toThrow(/session/)
  revision = (await history('redo', lockId)).project!.revision
  expect(read()).toBe(raw)
  expire()
  await expect(history('release', lockId)).rejects.toThrow(/session/)
  expect((await history('lock')).lockId).not.toBe(lockId)
}, 20000)

test.each(['rate', 'negative', 'overlap', 'inverted'] as const)(
  'rejects %s from the staged timeline before replacing the episode',
  async (fault) => {
    const { start, open, episode, raw, read } = fixture(fault)
    const studio = start()
    const revision = (await studio.request(open)).project!.revision
    await expect(
      studio.request({
        action: 'edit',
        episode,
        revision,
        edit: { target: 'scene', index: 0, field: 'heading', value: 'new' },
      }),
    ).rejects.toThrow(/timing/)
    expect(read()).toBe(raw)
    expect((await studio.request(open)).project!.canUndo).toBe(false)
  },
)

test('redo survives restart and a new edit discards the forward branch', async () => {
  const { start, open, episode, raw, read } = fixture()
  const studio = start()
  const revision = (await studio.request(open)).project!.revision
  const edit = { target: 'scene', index: 0, field: 'heading', value: 'new' } as const
  const changed = (await studio.request({ action: 'edit', episode, revision, edit })).project!
  const saved = read()
  await studio.request({ action: 'undo', episode, revision: changed.revision })
  expect(read()).toBe(raw)
  const next = start()
  expect((await next.request(open)).project!.canRedo).toBe(true)
  const redone = await next.request({ action: 'history', operation: 'redo', episode, revision })
  expect(read()).toBe(saved)
  await next.request({ action: 'undo', episode, revision: redone.project!.revision })
  const fork = (await next.request({ action: 'edit', episode, revision, edit: { ...edit, value: 'other' } })).project!
  expect(fork.canRedo).toBe(false)
  await expect(
    next.request({ action: 'history', operation: 'redo', episode, revision: fork.revision }),
  ).rejects.toThrow(/available/)
})
