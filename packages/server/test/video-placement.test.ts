import { expect, test } from 'vitest'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { Hono } from 'hono'
import { mountVideoRoutes } from '../src/video/video-routes.js'
import { setup } from './fake-video.js'
import { clipTimeline, placeClip } from '../src/video/video-placement.js'
import { digest } from '../src/video/production.js'
import type { VideoCheck, VideoJob } from '@pitter/protocol'

function fixture() {
  const { episode, video } = setup()
  const dir = dirname(episode)
  const original = {
    channel: 'example',
    format: { fps: 30, aspect: '16:9' },
    lines: [
      { id: 'a', narration: '우산을 봐.' },
      { id: 'b', narration: '빨간색이네.' },
    ],
    scenes: [
      { kind: 'card', lines: ['a'], heading: '제목' },
      { kind: 'card', lines: ['b'], heading: '뒷장', overlays: [{ text: '우산' }] },
    ],
  }
  writeFileSync(episode, JSON.stringify(original))
  mkdirSync(join(dir, 'audio'))
  for (const id of ['a', 'b']) writeFileSync(join(dir, 'audio', id + '.wav'), id)
  const out = join(dir, 'clip.mp4')
  writeFileSync(out, '0000ftypabc')
  const clip: VideoJob = {
    id: 'c',
    kind: 'clip',
    episode,
    out,
    clipHash: digest(readFileSync(out)),
    createdAt: 0,
    status: 'done',
  }
  const check: VideoCheck = {
    ok: true,
    errors: [],
    warnings: [],
    audio: 'ok',
    spans: [
      [0, 2],
      [2, 5],
    ],
  }
  video.check = async () => check
  const probe = async () => 4
  return { episode, dir, original, clip, video, probe }
}
test('places the clip in a separate review and keeps the script, timing, overlays, assets and audio', async () => {
  const { episode, dir, original, clip, video, probe } = fixture()
  const plan = await clipTimeline(video, clip, {}, probe)
  expect(plan.scenes[1]).toMatchObject({ start: 2, end: 5, text: '빨간색이네.' })
  const result = await placeClip(video, clip, { revision: plan.revision, scene: 1, from: 0.5, fit: 'contain' }, probe)
  const copy = JSON.parse(readFileSync(result.episode, 'utf8'))
  expect(copy.lines).toEqual(original.lines)
  expect(copy.scenes[0]).toEqual(original.scenes[0])
  expect(copy.scenes[1]).toMatchObject({
    kind: 'footage',
    lines: ['b'],
    in: 0.5,
    out: 3.5,
    fit: 'contain',
    composition_sha256: clip.clipHash,
    overlays: original.scenes[1]!.overlays,
  })
  expect(copy.scenes[1].heading).toBeUndefined()
  expect(readFileSync(join(dir, copy.scenes[1].clip))).toEqual(readFileSync(clip.out!))
  expect(copy.base_dir).toBe(dir)
  expect(readFileSync(join(result.audio, 'b.wav'), 'utf8')).toBe('b')
  expect(result.episode).not.toBe(episode)
  expect(JSON.parse(readFileSync(episode, 'utf8'))).toEqual(original)
  expect(JSON.parse(readFileSync(join(dirname(result.episode), 'production.json'), 'utf8')).shots).toHaveLength(2)
})
test('rejects stale edits, unconfirmed freezes and changed media without leaving a partial draft', async () => {
  const { episode, dir, clip, video, probe } = fixture()
  const plan = await clipTimeline(video, clip, {}, probe)
  const req = { revision: plan.revision, scene: 1, from: 2, fit: 'cover' as const }
  await expect(placeClip(video, clip, req, probe)).rejects.toThrow(/hold/i)
  writeFileSync(join(dir, 'audio', 'a.wav'), 'x')
  await expect(placeClip(video, clip, { ...req, hold: true }, probe)).rejects.toThrow(/changed/i)
  writeFileSync(join(dir, 'audio', 'a.wav'), 'a')
  const original = readFileSync(episode)
  writeFileSync(episode, original + ' ')
  await expect(placeClip(video, clip, { ...req, hold: true }, probe)).rejects.toThrow(/changed/i)
  writeFileSync(episode, original)
  const initial = video.check
  video.check = async (q) =>
    q.deep ? { ok: false, errors: [{ code: 'bad', message: 'bad footage' }], warnings: [] } : initial(q)
  await expect(placeClip(video, clip, { ...req, hold: true }, probe)).rejects.toThrow(/bad footage/)
  writeFileSync(clip.out!, '0000ftypbad')
  await expect(clipTimeline(video, clip, {}, probe)).rejects.toThrow(/changed/i)
  expect(readdirSync(dir).filter((n) => n.startsWith('pitter-edit-'))).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'the placement route uses the measured timeline and rejects stale edits',
  async () => {
    const { video, clip, dir, episode, original } = fixture()
    // Stand in for the external media tool while exercising the real duration probe.
    writeFileSync(join(dirname(dir), 'bin', 'ffprobe'), '#!/bin/sh\necho 4.5\n', { mode: 0o755 })
    const get = video.get.bind(video)
    video.get = (id) => (id === clip.id ? clip : get(id))
    const app = new Hono()
    mountVideoRoutes(app, video)
    const post = (action: string, body: object) =>
      app.request(`/api/v1/video/jobs/${clip.id}/${action}`, { method: 'POST', body: JSON.stringify(body) })

    const timeline = await post('timeline', {})
    expect(timeline.status).toBe(200)
    const plan = await timeline.json()
    expect(plan.duration).toBe(4.5)
    const edit = { revision: plan.revision, scene: 1, from: 1, fit: 'cover' }
    const placed = await post('place', edit)
    expect(placed.status).toBe(200)
    const copy = JSON.parse(readFileSync((await placed.json()).episode, 'utf8'))
    expect(copy.scenes[1]).toMatchObject({ kind: 'footage', in: 1, out: 4, fit: 'cover' })

    original.lines[0]!.narration = 'Updated narration'
    writeFileSync(episode, JSON.stringify(original))
    const stale = await post('place', edit)
    expect(stale.status).toBe(400)
    expect(await stale.json()).toMatchObject({
      code: 'bad_request',
      message: expect.stringMatching(/reload the timeline/i),
    })
    expect(readdirSync(dir).filter((name) => name.startsWith('pitter-edit-'))).toHaveLength(1)
  },
)
