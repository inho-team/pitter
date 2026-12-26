import { expect, test } from 'vitest'
import { SceneFiles } from '../src/files.js'
import { readFrameMessage, readView, SCENE_CSP } from '../src/index.js'

test('decodes each file without sharing mutable bytes', () => {
  const files = new SceneFiles({ 'tile.png': 'AAD+/w==', empty: '' })
  const bytes = files.bytes('tile.png')
  expect([...bytes]).toEqual([0, 0, 254, 255])
  bytes.fill(1)
  expect([...files.bytes('tile.png')]).toEqual([0, 0, 254, 255])
  expect(files.bytes('empty')).toHaveLength(0)
  expect(() => files.url('missing.png')).toThrow(/missing\.png/)
  expect(() => new SceneFiles({ bad: '%' }).bytes('bad')).toThrow()
})

test.each([
  ['a.PNG', 'image/png'],
  ['a.b.jpg', 'image/jpeg'],
  ['b.webp', 'image/webp'],
  ['model.GLB', 'model/gltf-binary'],
  ['raw', 'application/octet-stream'],
])('creates a local cached URL with the MIME type for %s', async (path, type) => {
  const files = new SceneFiles({ [path]: 'YWJj' })
  const url = files.url(path)
  try {
    expect(url).toMatch(/^blob:/)
    expect(files.url(path)).toBe(url)
    const data = await fetch(url)
    expect(data.headers.get('content-type')).toBe(type)
    expect(await data.text()).toBe('abc')
  } finally {
    URL.revokeObjectURL(url)
  }
})

test('a new scene version does not reuse the old blob for an identical file name', async () => {
  const a = new SceneFiles({ same: 'YQ==' }).url('same')
  const b = new SceneFiles({ same: 'Yg==' }).url('same')
  try {
    expect(a).not.toBe(b)
    expect(await (await fetch(a)).text()).toBe('a')
    expect(await (await fetch(b)).text()).toBe('b')
  } finally {
    URL.revokeObjectURL(a)
    URL.revokeObjectURL(b)
  }
})

const view = { x: 1, y: 2, z: 3, yaw: 0, pitch: -0.4, drone: true }
test.each(['x', 'y', 'z', 'yaw', 'pitch'])('rejects invalid %s in a view and a stats frame', (key) => {
  for (const v of [NaN, Infinity, -Infinity, undefined, '1', null]) {
    const bad = { ...view, [key]: v }
    expect(readView(bad)).toBeUndefined()
    expect(readFrameMessage({ pitterScene: { kind: 'stats', fps: 60, view: bad } })).toBeUndefined()
  }
})
test('sanitizes frame fields and clips errors before handing them to the host', () => {
  expect(readView({ ...view, drone: 1, extra: true })).toEqual({ ...view, drone: false })
  expect(readFrameMessage({ pitterScene: { kind: 'stats', fps: 0, view, extra: 'ignored' } })).toEqual({
    kind: 'stats',
    fps: 0,
    view,
  })
  expect(readFrameMessage({ pitterScene: { kind: 'stats', fps: Infinity, view } })).toBeUndefined()
  expect(readFrameMessage({ pitterScene: { kind: 'error', message: 'a'.repeat(550) } })).toEqual({
    kind: 'error',
    message: 'a'.repeat(500),
  })
  for (const kind of ['ready', 'loaded', 'leave']) {
    expect(readFrameMessage({ pitterScene: { kind, view } })).toEqual({ kind })
  }
  expect(readFrameMessage({ pitterScene: { kind: 'start' } })).toBeUndefined()
  expect(SCENE_CSP.split('; ')).toContain('connect-src blob:')
})
