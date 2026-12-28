import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { StudioResult } from '@pitter/protocol'
import { mountVideoRoutes, mountVideoCliRoutes } from '../src/video/video-routes.js'
import { VideoService } from '../src/video/video.js'
import { tempStore } from './temp-store.js'

const root = fileURLToPath(new URL('../../video-engine/', import.meta.url))
const engine = join(root, 'out/bin/vengine')
test.skipIf(!existsSync(engine))(
  'Studio shares proposals, validates a real frame, prevents stale edits and undoes exactly',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-'))
    const episode = join(dir, 'episode.json')
    copyFileSync(join(root, 'examples/hello/episode.json'), episode)
    const before = readFileSync(episode, 'utf8')
    const video = new VideoService({ store: tempStore(), engine, themesDir: dir, log: () => {} })
    const app = new Hono()
    mountVideoRoutes(app, video)
    mountVideoCliRoutes(app, video)
    const post = (body: object, cli = false) =>
      app.request((cli ? '' : '/api/v1') + '/video/studio', {
        method: 'POST',
        body: JSON.stringify({ episode, ...body }),
      })
    const run = async (body: object, cli = false) => {
      const r = await post(body, cli)
      const data = await r.json()
      expect(r.status, JSON.stringify(data).slice(0, 300)).toBe(200)
      return StudioResult.parse(data)
    }
    try {
      const [desktop, phone] = await Promise.all([run({ action: 'open' }), run({ action: 'open' })])
      expect(phone.project).toEqual(desktop.project)
      const p = desktop.project!
      expect(p.scenes).toHaveLength(5)
      expect(p.draft).toBe(true)
      const revision = p.revision
      expect((await run({ action: 'preview', revision, at: 0.5 }, true)).image).toMatch(/^data:image\/png;base64,iVBOR/)
      const edit = { target: 'scene', index: 0, field: 'heading', value: 'Revised' }
      const q = { action: 'propose', actor: 'Editor', edit, revision }
      const pending = (await run(q, true)).project!.pending[0]!
      expect((await post(q, true)).status).toBe(400)
      expect((await run({ action: 'poll', since: p.seq })).project!.pending).toHaveLength(1)
      const review = { action: 'review', id: pending.id, accept: true, revision }
      expect((await post(review, true)).status).toBe(400)
      expect(readFileSync(episode, 'utf8')).toBe(before)
      const changed = (await run(review)).project!
      expect(changed.scenes[0]?.heading).toBe('Revised')
      expect((await post({ action: 'edit', edit, revision })).status).toBe(400)
      await run({ action: 'undo', revision: changed.revision })
      expect(readFileSync(episode, 'utf8')).toBe(before)
      writeFileSync(episode, before + '\n')
      expect((await post({ action: 'edit', edit, revision })).status).toBe(400)
      expect(readFileSync(episode, 'utf8')).toBe(before + '\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60000,
)

test.skipIf(!existsSync(engine))(
  'Studio saves reviews and undo, expires cursors and moves narration with scenes',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-'))
    const episode = join(dir, 'episode.json')
    copyFileSync(join(root, 'examples/hello/episode.json'), episode)
    const before = readFileSync(episode, 'utf8')
    let time = Date.now()
    const restart = () =>
      new VideoService({
        store: tempStore(),
        engine,
        themesDir: dir,
        studioDir: join(dir, 'state'),
        now: () => time,
        log: () => {},
      }).studio
    try {
      let service = restart()
      const open = async () => (await service.request({ action: 'open', episode })).project!
      const { revision } = await open()
      const base = { episode, revision }
      const cursor = (await service.request({ ...base, action: 'cursor', actor: 'A', at: 1 })).project!
      expect(cursor.cursors?.[0]?.at).toBe(1)
      const edit = { target: 'scene', index: 0, field: 'heading', value: 'Live title' } as const
      const draft = { ...base, action: 'cursor', actor: 'Writer', at: 0, edit } as const
      const live = StudioResult.parse(await service.request(draft)).project!
      expect(live.cursors?.[0]?.edit).toEqual(edit)
      expect(live.pending).toHaveLength(0)
      expect(live.cursors?.[1]?.actor).toBe('A')
      const token = live.cursors![0]!.draftId!
      expect(token).toBeTruthy()
      const frame = { ...base, action: 'preview', at: 0.5, draftId: token } as const
      expect((await service.request(frame)).image).toMatch(/^data:image/)
      expect(readFileSync(episode, 'utf8')).toBe(before)
      await service.request({ ...draft, edit: { ...edit, value: 'Revised draft' } })
      await expect(service.request(frame)).rejects.toThrow()
      await expect(service.request({ ...draft, revision: 'stale' })).rejects.toThrow()
      await expect(service.request({ ...draft, edit: { ...edit, index: 999 } })).rejects.toThrow()
      time += 31000
      expect((await service.request({ action: 'poll', episode, since: cursor.seq })).project?.cursors).toEqual([])
      const move = { ...base, action: 'move', from: 0, to: 2 } as const
      await expect(service.request({ ...move, to: 4 })).rejects.toThrow()
      await service.request({
        ...base,
        action: 'propose',
        actor: 'Director',
        edit: { target: 'scene', index: 0, field: 'order', value: '2' },
      })
      service = restart()
      expect((await service.request({ action: 'recent' })).recent).toEqual([cursor.episode])
      const pending = (await open()).pending[0]!
      await expect(service.request(move)).rejects.toThrow()
      await service.request({ ...base, action: 'review', id: pending.id, accept: true })
      service = restart()
      const moved = await open()
      expect(moved.history[0]?.actor).toBe('Director')
      expect(moved.lines.map((l) => l.id)).toEqual(['n02', 'n03', 'n01', 'n04'])
      expect(moved.scenes[2]?.kind).toBe('card')
      await service.request({ action: 'undo', episode, revision: moved.revision })
      expect(readFileSync(episode, 'utf8')).toBe(before)
      const edited = (await service.request(move)).project!
      writeFileSync(episode, readFileSync(episode, 'utf8') + '\n')
      service = restart()
      expect((await open()).canUndo).toBe(false)
      expect((await open()).history).toEqual(edited.history)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60000,
)

test.skipIf(!existsSync(engine))(
  'sound drafts are transient, reviewed by the user and stored against line IDs',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-audio-'))
    const episode = join(dir, 'episode.json')
    copyFileSync(join(root, 'examples/hello/episode.json'), episode)
    const source = readFileSync(episode, 'utf8')
    const studio = new VideoService({ store: tempStore(), engine, themesDir: dir, log: () => {} }).studio
    try {
      const p = (await studio.request({ action: 'open', episode })).project!
      const base = { episode, revision: p.revision }
      const edit = { target: 'line', index: 1, field: 'gain_db', value: '-6' } as const
      const share = { ...base, action: 'cursor', edit, actor: 'Mix', at: p.lines[1]!.start } as const
      await expect(studio.request({ ...share, edit: { ...edit, value: '600' } })).rejects.toThrow()
      const draft = (await studio.request(share)).project!
      expect(draft.cursors?.[0]?.draftId).toBeTruthy()
      const proposed = (await studio.request({ ...base, action: 'propose', actor: 'Mix', edit })).project!
      const id = proposed.pending[0]!.id
      expect(proposed.cursors?.[0]?.proposalId).toBe(id)
      expect(proposed.cursors?.[0]?.draftId).toBeUndefined()
      expect(readFileSync(episode, 'utf8')).toEqual(source)
      const saved = (await studio.request({ ...base, action: 'review', accept: true, id })).project!
      expect(saved.cursors).toEqual([])
      expect(saved.lines.map((l) => l.gainDb)).toEqual([0, -6, 0, 0])
      expect(JSON.parse(readFileSync(episode, 'utf8')).audio.narration_gain_db).toEqual({ n02: -6 })
      await studio.request({ action: 'undo', episode, revision: saved.revision })
      expect(readFileSync(episode, 'utf8')).toEqual(source)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  30000,
)
