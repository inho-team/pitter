import { describe, expect, it } from 'vitest'
import {
  BrowserAct,
  BrowserPageAction,
  CliBrowserAct,
  BrowserProfileName,
  isLoopbackHost,
  canPreview,
  addressOf,
  BrowserOpen,
  BrowserAddress,
  BrowserDocOpen,
  BrowserPrefsPatch,
  BrowserPermissionSet,
  BrowserProbe,
  BrowserSearchSet,
  BrowserAnswer,
  BrowserTake,
  BrowserReturn,
  BrowserImport,
  BrowserScreenInput,
} from '../src/index.js'

const doc = { hostId: 'h', worktreeId: 'w', path: 'docs/index.html' }
const url = 'https://a.example'
describe('browser.ts actions', () => {
  const actions = [
    { do: 'forward' },
    { do: 'stop' },
    { do: 'hardReload' },
    { do: 'zoom', to: 'in' },
    { do: 'find', text: 'word' },
    { do: 'findEnd' },
    { do: 'devtools' },
    { do: 'external' },
    { do: 'view', id: 'tablet' },
    { do: 'scheme', to: null },
    { do: 'fit', on: true },
    { do: 'mute', on: false },
    { do: 'print' },
    { do: 'forgetSite' },
    { do: 'answer', id: 'x', ok: true },
    { do: 'passkey', id: 'x', to: 'cancel' },
    { do: 'popup', open: false },
    { do: 'docAllow', path: 'docs/a.md' },
    { do: 'via', host: null },
    { do: 'trust' },
  ] satisfies BrowserAct[]
  it.each(actions)('round trips $do and rejects extra keys', (action) => {
    expect(BrowserAct.safeParse(action).data).toEqual(action)
    expect(BrowserAct.safeParse({ ...action, extra: true }).success).toBe(false)
  })
  it('covers every action in the union', () => {
    expect(actions.map((a) => a.do).sort()).toEqual(BrowserAct.options.map((o) => o.shape.do.value).sort())
  })
  it.each([
    { do: 'goto', url },
    { do: 'zoom', to: 'max' },
    { do: 'find', text: '' },
    { do: 'view', id: 'unknown' },
    { do: 'answer', ok: true },
    { do: 'docAllow', path: '../secret' },
  ])('rejects %j', (action) => expect(BrowserAct.safeParse(action).success).toBe(false))
})
describe('browser.ts navigation and profiles', () => {
  const maxUrl = url.padEnd(8192, 'x')
  it('BrowserOpen bounds the URL', () => {
    expect(BrowserOpen.safeParse({ url: maxUrl }).success).toBe(true)
    expect(BrowserOpen.safeParse({ url: maxUrl + 'x' }).success).toBe(false)
  })
  it('BrowserAddress requires a nonempty host override', () => {
    expect(BrowserAddress.safeParse({ url, typed: true }).success).toBe(true)
    expect(BrowserAddress.safeParse({ url, host: '' }).success).toBe(false)
    expect(BrowserAddress.safeParse({ url: maxUrl + 'x' }).success).toBe(false)
  })
  it('BrowserDocOpen requires a relative path', () => {
    expect(BrowserDocOpen.safeParse(doc).success).toBe(true)
    expect(BrowserDocOpen.safeParse({ ...doc, path: '/a' }).success).toBe(false)
  })
  it('BrowserPrefsPatch accepts discrete zoom levels', () => {
    expect(BrowserPrefsPatch.safeParse({ zoom: 125 }).success).toBe(true)
    expect(BrowserPrefsPatch.safeParse({ zoom: 126 }).success).toBe(false)
  })
  it('BrowserPermissionSet supports clearing a grant', () => {
    expect(BrowserPermissionSet.safeParse({ origin: url, kind: 'camera', allow: null }).success).toBe(true)
    expect(BrowserPermissionSet.safeParse({ origin: url, kind: 'camera' }).success).toBe(false)
  })
  it('BrowserProbe validates each TCP port', () => {
    expect(BrowserProbe.safeParse({ ports: [1, 65535] }).success).toBe(true)
    expect(BrowserProbe.safeParse({ ports: [0] }).success).toBe(false)
    expect(BrowserProbe.safeParse({ ports: [65536] }).success).toBe(false)
    expect(BrowserProbe.safeParse({ ports: [1.5] }).success).toBe(false)
  })
  it('BrowserProbe limits batch size', () => {
    expect(BrowserProbe.safeParse({ ports: Array(100).fill(80) }).success).toBe(true)
    expect(BrowserProbe.safeParse({ ports: Array(101).fill(80) }).success).toBe(false)
  })
  it('BrowserSearchSet recognizes search engines', () => {
    expect(BrowserSearchSet.safeParse({ engine: 'kagi' }).success).toBe(true)
    expect(BrowserSearchSet.safeParse({ engine: 'unknown' }).success).toBe(false)
  })
  it('BrowserAnswer requires a decision', () => {
    expect(BrowserAnswer.safeParse({ ask: 'id', allow: false }).success).toBe(true)
    expect(BrowserAnswer.safeParse({ ask: 'id' }).success).toBe(false)
  })
  it('BrowserTake rejects a nonboolean remote flag', () => {
    expect(BrowserTake.safeParse({ remote: false }).success).toBe(true)
    expect(BrowserTake.safeParse({ remote: 1 }).success).toBe(false)
  })
  it('BrowserReturn bounds the saved site', () => {
    expect(BrowserReturn.safeParse({ saveSite: 'a.example' }).success).toBe(true)
    expect(BrowserReturn.safeParse({ saveSite: 'a'.repeat(301) }).success).toBe(false)
  })
  const source = { source: 'chrome', profile: 'personal', into: 'default', cookies: true, history: false }
  it('BrowserImport distinguishes omitted sites from an empty selection', () => {
    expect(BrowserImport.safeParse(source).success).toBe(true)
    expect(BrowserImport.safeParse({ ...source, sites: [] }).success).toBe(false)
  })
  it('trims profile names before checking their length', () => {
    const name = 'x'.repeat(50)
    expect(BrowserProfileName.safeParse({ name: ' ' + name + ' ' }).data).toEqual({ name })
    for (const invalid of ['   ', name + 'x'])
      expect(BrowserProfileName.safeParse({ name: invalid }).success).toBe(false)
  })
  it('recognizes local hostnames without matching lookalike domains', () => {
    for (const host of ['localhost', 'app.LOCALHOST', '127.0.1.2', '[::1]']) expect(isLoopbackHost(host)).toBe(true)
    for (const host of ['example.com', 'localhost.example', 'notlocalhost', '127.0.0.1.example'])
      expect(isLoopbackHost(host)).toBe(false)
  })
  it('shows a preview path instead of its internal URL', () => {
    expect(canPreview('track.FLAC')).toBe(true)
    expect(canPreview('DOC.PDF')).toBe(true)
    expect(canPreview('index.html.js')).toBe(false)
    expect(addressOf({ url })).toBe(url)
    expect(addressOf({ url: 'pitter-preview://page', doc })).toBe(doc.path)
  })
})
describe('browser-screen.ts', () => {
  const touch = { type: 'touch', phase: 'begin', x: 0, y: 1 }
  it('BrowserScreenInput bounds touch ratios', () => {
    expect(BrowserScreenInput.safeParse(touch).success).toBe(true)
    expect(BrowserScreenInput.safeParse({ ...touch, x: -0.01 }).success).toBe(false)
    expect(BrowserScreenInput.safeParse({ ...touch, y: 1.01 }).success).toBe(false)
  })
  const wheel = { type: 'wheel', x: 0.5, y: 0.5, dx: -5000, dy: 5000 }
  it('BrowserScreenInput limits scroll distance', () => {
    expect(BrowserScreenInput.safeParse(wheel).success).toBe(true)
    expect(BrowserScreenInput.safeParse({ ...wheel, dx: -5001 }).success).toBe(false)
    expect(BrowserScreenInput.safeParse({ ...wheel, dy: 5001 }).success).toBe(false)
  })
  it('BrowserScreenInput bounds pane dimensions', () => {
    expect(BrowserScreenInput.safeParse({ type: 'size', width: 200, height: 2000 }).success).toBe(true)
    expect(BrowserScreenInput.safeParse({ type: 'size', width: 199, height: 2000 }).success).toBe(false)
  })
  it('BrowserScreenInput requires positive arrival numbers', () => {
    expect(BrowserScreenInput.safeParse({ type: 'arrived', n: 1 }).success).toBe(true)
    expect(BrowserScreenInput.safeParse({ type: 'arrived', n: 0 }).success).toBe(false)
  })
})

describe('browser-agent.ts page actions', () => {
  const target = 'button'
  const actions = [
    { do: 'goto', url },
    { do: 'back' },
    { do: 'reload' },
    { do: 'click', target },
    { do: 'hover', target },
    { do: 'fill', target, text: 'value' },
    { do: 'press', keys: 'Enter' },
    { do: 'select', target, values: ['a'] },
    { do: 'scroll', dy: 10 },
    { do: 'drag', from: 'a', to: 'b' },
    { do: 'upload', target, paths: ['a.txt'] },
    { do: 'waitForText', text: 'Ready' },
    { do: 'waitForSelector', target },
    { do: 'waitForURL', url },
    { do: 'evaluate', code: '1' },
    { do: 'screenshot' },
    { do: 'snapshot' },
    { do: 'dialog', accept: false },
  ] satisfies BrowserPageAction[]
  it.each(actions)('routes $do through a numbered CLI page', (action) => {
    const request = { page: 'p1', action }
    expect(CliBrowserAct.safeParse(request).data).toEqual(request)
    expect(CliBrowserAct.safeParse({ ...request, page: 'p0' }).success).toBe(false)
  })
  it('covers every page action', () => {
    expect(actions.map((a) => a.do).sort()).toEqual(BrowserPageAction.options.map((o) => o.shape.do.value).sort())
  })
  it('validates URL and timeout limits on goto', () => {
    const max = url.padEnd(8192, 'x')
    const action = { do: 'goto', url: max, timeout: 60000 }
    expect(BrowserPageAction.safeParse(action).success).toBe(true)
    expect(BrowserPageAction.safeParse({ ...action, url: max + 'x' }).success).toBe(false)
    expect(BrowserPageAction.safeParse({ ...action, timeout: 99 }).success).toBe(false)
    expect(BrowserPageAction.safeParse({ ...action, timeout: 60001 }).success).toBe(false)
  })
})
