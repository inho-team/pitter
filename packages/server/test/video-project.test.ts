import { Hono } from 'hono'
import { symlinkSync, writeFileSync, unlinkSync, linkSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { expect, test } from 'vitest'
import { mountVideoRoutes } from '../src/video/video-routes.js'
import { setup, outputs } from './fake-video.js'

function project() {
  const t = setup({ tools: ['ffmpeg', 'sculta', 'node'] })
  const app = new Hono()
  mountVideoRoutes(app, t.video)
  const post = (path: string, body: object) =>
    app.request('/api/v1/video/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { ...t, post, root: dirname(t.episode) }
}

test('rejects output escapes before starting tools', async () => {
  const { post, children, episode, dir, root } = project()
  const model = join(root, 'part.sculta')
  writeFileSync(model, '')
  const out = join(dir, 'outside')
  for (const [path, body] of [
    ['frame', { episode, at: '1', out: out + '.png' }],
    ['frame', { episode, at: '1', out: root + sep + '..' + sep + 'f.png' }],
    ['model', { model, out: out + '.glb' }],
    ['shorts', { episode, from: 'a', to: 'b', out: out + '.json' }],
    ['jobs', { kind: 'render', episode, out: out + '.mp4' }],
    ['check', { episode, audio: dir }],
  ] as const) {
    const response = await post(path, body)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: expect.stringMatching(/inside the project/) })
  }
  expect(children).toHaveLength(0)
})

test('checks nested image, clip, chart, model and audio paths before any engine call', async () => {
  const { post, episode, children, dir, root } = project()
  symlinkSync(dir, join(root, 'external'), 'junction')
  for (const asset of [
    { file: '../model.glb' },
    { file: join(dir, 'picture.png') },
    { clip: '..\\clip.mp4' },
    { image: 'external/pic.png' },
    { data_file: 'C:\\outside.csv' },
    { file: '//server/share/a.png' },
  ]) {
    writeFileSync(episode, JSON.stringify({ scenes: [{ kind: 'demo', items: [asset] }] }))
    expect((await post('check', { episode })).status).toBe(400)
    expect((await post('studio', { action: 'open', episode })).status).toBe(400)
  }
  for (const config of [
    { base_dir: '..' },
    { audio_dir: '../audio' },
    { audio: { music: { file: '/outside.wav' } } },
  ]) {
    writeFileSync(episode, JSON.stringify(config))
    expect((await post('draft', { episode })).status).toBe(400)
  }
  expect(children).toHaveLength(0)
})

test('revalidates queued jobs when an asset directory changes', async () => {
  const { episode, dir, root, video, children } = project()
  video.create({ kind: 'render', episode })
  writeFileSync(episode, JSON.stringify({ scenes: [{ file: 'assets/icon.png' }] }))
  const second = video.create({ kind: 'render', episode })
  symlinkSync(dir, join(root, 'assets'), 'junction')
  await children[0]!.exit(1)
  expect(video.get(second.id).status).toBe('failed')
  expect(children).toHaveLength(1)
})

test('rechecks download links after the movie is replaced by a hard link', async () => {
  const { episode, video, children, root, dir } = project()
  const job = video.create({ kind: 'render', episode })
  const path = join(root, 'out.mp4')
  outputs(path)
  await children[0]!.exit(0)
  const token = video.link(job.id, 'out.mp4').url.split('/').at(-1)!
  expect(video.linked(token)).toBe(path)
  const outside = join(dir, 'outside.mp4')
  writeFileSync(outside, 'other')
  unlinkSync(path)
  linkSync(outside, path)
  expect(video.linked(token)).toBeUndefined()
})
