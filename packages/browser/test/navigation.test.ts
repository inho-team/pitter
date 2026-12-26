import { expect, it, vi } from 'vitest'
import { capture, fakeClock, setup, pending, ax, save, invoke } from './action-page.js'

fakeClock()
const url = 'https://b.example/path'
const navigate = 'Page.navigate'
const history = 'Page.navigateToHistoryEntry'
const tree = 'Page.getFrameTree'
const frame = { id: 'f', loaderId: 'new', url }
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

it('waits for the main load and paints before the next queued operation', async () => {
  const p = await setup({ [navigate]: () => ({ frameId: 'f', loaderId: 'new' }), [capture]: () => ({ data: 'paint' }) })
  const open = p.run({ do: 'goto', url })
  const next = p.run({ do: 'snapshot' })
  await tick(0)
  expect(p.calls(navigate)).toEqual([{ url }])
  p.emit('Page.frameNavigated', { frame })
  p.emit('Page.domContentEventFired', {})
  p.emit('Page.loadEventFired', {}, 'child')
  p.emit('Page.frameStoppedLoading', { frameId: 'other' })
  await tick(100)
  expect(p.calls(capture)).toEqual([])
  expect(p.calls(ax)).toEqual([])
  p.emit('Page.loadEventFired', {})
  p.emit('Page.frameStoppedLoading', { frameId: 'f' })
  await tick(50)
  expect(await open).toEqual({ receipt: {} })
  expect(p.calls(capture)).toEqual([{ format: 'jpeg', quality: 1 }])
  expect((await next).receipt.value).toContain('Save')
  expect(p.sent.findIndex((s) => s.method === capture)).toBeLessThan(p.sent.findIndex((s) => s.method === ax))
})

it('does not wait for a new loader when only the fragment changes', async () => {
  const p = await setup({ [navigate]: () => ({ frameId: 'f' }) })
  await expect(p.run({ do: 'goto', url: url + '#section' })).resolves.toEqual({ receipt: {} })
  expect(p.calls(capture)).toEqual([])
  await expect(p.run({ do: 'waitForURL', url: 'a.example' })).resolves.toEqual({ receipt: {} })
})

it('distinguishes a download from a network failure and restores readiness in either case', async () => {
  let errorText = 'net::ERR_ABORTED'
  const p = await setup({ [navigate]: () => ({ frameId: 'f', errorText }) })
  const download = await p.run({ do: 'goto', url })
  expect(download.receipt.notes).toEqual([expect.stringContaining('downloads a file')])
  errorText = 'net::ERR_NAME_NOT_RESOLVED'
  await expect(p.run({ do: 'goto', url })).rejects.toMatchObject({
    code: 'navigation_failed',
    message: expect.stringContaining(errorText),
  })
  await expect(p.run({ do: 'waitForURL', url: 'a.example' })).resolves.toEqual({ receipt: {} })
  expect(p.calls(capture)).toHaveLength(0)
})

it('reports a missing document before a short navigation deadline', async () => {
  const p = await setup({ [navigate]: () => ({ loaderId: 'new', frameId: 'f' }) })
  const check = expect(p.run({ do: 'goto', url, timeout: 100 })).rejects.toMatchObject({
    code: 'timeout',
    message: 'The page did not open in time.',
  })
  await tick(100)
  await check
  expect(p.calls(capture)).toEqual([])
})

it('returns a warning for a usable DOM with slow images', async () => {
  const p = await setup({ [navigate]: () => ({ loaderId: 'new', frameId: 'f' }) })
  const open = p.run({ do: 'goto', url, timeout: 250 })
  await tick(0)
  p.emit('Page.frameNavigated', { frame })
  p.emit('Page.domContentEventFired', {})
  await tick(200)
  expect((await open).receipt.notes).toEqual(['The page has not fully loaded yet.'])
  expect(p.calls(capture)).toEqual([])
})

it('treats a stopped reload as complete and tolerates four failed paint attempts', async () => {
  const p = await setup({
    [capture]: () => {
      throw new Error('Unable to capture screenshot')
    },
  })
  const open = p.run({ do: 'reload' })
  await tick(0)
  expect(p.calls('Page.reload')).toEqual([{}])
  p.emit('Page.frameStoppedLoading', { frameId: 'f' })
  await tick(350)
  expect(await open).toEqual({ receipt: {} })
  expect(p.calls(capture)).toHaveLength(4)
  await tick(500)
  expect(p.calls(capture)).toHaveLength(4)
})

it('navigates to the immediate predecessor and waits for DOM readiness after back', async () => {
  let currentIndex = 0
  const p = await setup({
    'Page.getNavigationHistory': () => ({ currentIndex, entries: [{ id: 9 }, { id: 17 }, { id: 23 }] }),
  })
  await expect(p.run({ do: 'back' })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('no page'),
  })
  expect(p.calls(history)).toEqual([])
  currentIndex = 2
  const back = p.run({ do: 'back' })
  await tick(0)
  expect(p.calls(history)).toEqual([{ entryId: 17 }])
  p.emit('Page.frameStartedNavigating', { frameId: 'f', navigationType: 'differentDocument' })
  await tick(60)
  p.emit('Page.frameNavigated', { frame })
  await tick(50)
  expect(p.calls(capture)).toEqual([])
  p.emit('Page.domContentEventFired', {})
  await tick(50)
  expect(await back).toEqual({ receipt: {} })
  expect(p.calls(capture)).toHaveLength(1)
})

it('gives an input-triggered navigation its own grace period then reports incomplete navigation', async () => {
  const p = await setup()
  const action = p.run({ do: 'press', keys: 'Enter', timeout: 100 })
  await tick(0)
  p.emit('Page.frameStartedNavigating', { frameId: 'f', navigationType: 'differentDocument' })
  const done = vi.fn()
  void action.then(done)
  await tick(1800)
  expect(done).not.toHaveBeenCalled()
  await tick(200)
  expect((await action).receipt.notes).toEqual(['The navigation has not finished yet.'])
})

it('polls URL fragments and requires the new DOM even when the address already matches', async () => {
  let urlFragment = ''
  const p = await setup({ [tree]: () => ({ frameTree: { frame: { ...frame, urlFragment } } }) })
  const before = p.calls(tree).length
  const wait = p.run({ do: 'waitForURL', url: '/path#done' })
  await tick(0)
  urlFragment = '#done'
  p.emit('Page.frameNavigated', { frame })
  await tick(150)
  expect(p.calls(tree)).toHaveLength(before + 2)
  p.emit('Page.domContentEventFired', {})
  await tick(150)
  expect(await wait).toEqual({ receipt: {} })
  expect(p.calls(tree)).toHaveLength(before + 3)
})

it.each([
  { do: 'waitForURL', url: 'never', timeout: 400 },
  { do: 'waitForText', text: 'Save', gone: true, timeout: 400 },
  { do: 'waitForSelector', target: 'text=never', timeout: 400 },
] as const)('stops polling $do with actionable guidance', async (action) => {
  const p = await setup()
  const check = expect(p.run(action)).rejects.toMatchObject({
    code: 'timeout',
    message: expect.stringContaining('snapshot'),
  })
  await tick(400)
  await check
  const count = p.sent.length
  await tick(1000)
  expect(p.sent).toHaveLength(count)
})

it.each([true, false])('polls the accessibility tree for a visibility transition (gone=%s)', async (gone) => {
  let shown = gone
  const p = await setup({ [invoke]: () => ({ result: { value: { error: shown ? 'disabled' : 'hidden' } } }) })
  const wait = p.run({ do: 'waitForSelector', target: save, gone })
  await tick(149)
  expect(p.calls(ax)).toHaveLength(1)
  shown = !shown
  await tick(1)
  expect(await wait).toEqual({ receipt: {} })
  expect(p.calls(ax)).toHaveLength(2)
  expect(p.calls(invoke)).toMatchObject([{ arguments: [{ value: false }] }, { arguments: [{ value: false }] }])
})

it('retries a missing CSS result and counts an offscreen match as shown', async () => {
  let found = false
  const p = await setup({
    'Runtime.evaluate': () => ({ result: { objectId: 'list' } }),
    'Runtime.getProperties': () => ({ result: found ? [{ name: '0', value: { objectId: 'button' } }] : [] }),
    'DOM.describeNode': () => ({ node: { backendNodeId: 5, nodeName: 'BUTTON' } }),
    [invoke]: () => ({ result: { value: { error: 'outside' } } }),
  })
  const wait = p.run({ do: 'waitForSelector', target: 'loc=css:#save' })
  await tick(149)
  expect(p.calls(invoke)).toEqual([])
  found = true
  await tick(1)
  expect(await wait).toEqual({ receipt: {} })
  expect(p.calls('Runtime.getProperties')).toEqual(Array(2).fill({ objectId: 'list', ownProperties: true }))
})

it.each([100, 30000])('bounds a hanging load command at %i ms', async (ms) => {
  const p = await setup({ [navigate]: pending })
  const failed = vi.fn()
  const result = p.run({ do: 'goto', url, ...(ms === 100 ? { timeout: ms } : {}) }).catch(failed)
  await tick(ms - 1)
  expect(failed).not.toHaveBeenCalled()
  await tick(1)
  await result
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'timeout' }))
})
