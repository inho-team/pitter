import { expect, it, vi } from 'vitest'
import { ax, evaluate, fakeClock, invoke, mouse, pending, save, setup } from './action-page.js'

fakeClock()
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const describe = 'DOM.describeNode'
const resolve = 'DOM.resolveNode'
const world = 'Page.createIsolatedWorld'
const snapshot = 'DOMSnapshot.captureSnapshot'
const css = 'loc=css:#save'

function tree(names: string[], role = 'button') {
  const children = names.map((value, i) => ({
    nodeId: String(i + 2),
    parentId: '1',
    ignored: false,
    role: { value: role },
    name: { value },
    backendDOMNodeId: 5 + i,
    childIds: [],
  }))
  return {
    nodes: [
      {
        nodeId: '1',
        ignored: false,
        role: { value: 'RootWebArea' },
        name: { value: 'Example' },
        childIds: children.map((n) => n.nodeId),
      },
      ...children,
    ],
  }
}

it.each([save, 'text=Save', css])('never guesses among ambiguous matches for %s', async (target) => {
  const p = await setup({
    [ax]: () => tree(['Save', 'Save']),
    [evaluate]: () => ({ result: { objectId: 'list' } }),
    'Runtime.getProperties': () => ({
      result: ['first', 'second'].map((objectId, i) => ({
        name: String(i),
        value: { objectId, description: objectId },
      })),
    }),
    [describe]: ({ objectId }: { objectId: string }) => ({
      node: { backendNodeId: objectId === 'first' ? 5 : 6, nodeName: 'BUTTON' },
    }),
  })
  await expect(p.run({ do: 'click', target })).rejects.toMatchObject({
    code: 'ambiguous',
    message: expect.stringMatching(
      target === css
        ? /2 elements match: first, second.*narrower target/
        : /2 elements match: @1 .*@2 .*narrower target/,
    ),
  })
  expect(p.calls(resolve)).toEqual([])
  expect(p.calls(mouse)).toEqual([])
})

it.each(['text=Missing', 'loc=role:link', css])('stops searching for %s without dispatching input', async (target) => {
  const p = await setup({
    [evaluate]: () => ({ result: { objectId: 'empty' } }),
    'Runtime.getProperties': () => ({
      result: [
        { name: 'length', value: { value: 0 } },
        { name: 'prototype', value: { objectId: 'proto' } },
      ],
    }),
  })
  const check = expect(p.run({ do: 'click', target, timeout: 500 })).rejects.toMatchObject({
    code: 'not_found',
    message: expect.stringContaining('snapshot'),
  })
  await tick(500)
  await check
  expect(p.calls(target === css ? 'Runtime.getProperties' : ax)).toHaveLength(3)
  expect(p.calls(describe)).toEqual([])
  expect(p.calls(mouse)).toEqual([])
})

it('quotes a malformed selector before evaluation and does not traverse a failed result', async () => {
  const p = await setup({ [evaluate]: () => ({ exceptionDetails: { text: 'SyntaxError' } }) })
  const selector = '[name="bad\\selector"'
  await expect(p.run({ do: 'hover', target: 'loc=css:' + selector })).rejects.toMatchObject({
    code: 'bad_request',
    message: 'Invalid CSS selector: ' + selector,
  })
  const query = p.calls(evaluate).at(-1)!
  expect(query.contextId).toBe(7)
  expect(query.expression).toContain('(' + JSON.stringify(selector) + ')')
  expect(p.calls('Runtime.getProperties')).toEqual([])
})

it.each(['text=Save', save])('finds a replacement by %s and rebuilds the destroyed world', async (target) => {
  let changed = false
  const p = await setup({
    [ax]: () => tree(changed ? ['Other', 'Save'] : ['Save']),
    [world]: () => ({ executionContextId: changed ? 8 : 7 }),
    [resolve]: () => {
      if (!changed) {
        changed = true
        throw new Error('Execution context was destroyed')
      }
      return { object: { objectId: 'replacement' } }
    },
  })
  const run = p.run({ do: 'hover', target })
  await tick(190)
  expect((await run).point).toEqual({ x: 15, y: 15 })
  expect(p.calls(world)).toHaveLength(2)
  expect(p.calls(resolve).filter((x) => x.executionContextId)).toEqual([
    { backendNodeId: 5, executionContextId: 7 },
    { backendNodeId: 6, executionContextId: 8 },
    { backendNodeId: 6, executionContextId: 8 },
  ])
  expect(p.calls(mouse)).toHaveLength(1)
})

it('does not retry a detached numbered ref against an identically named replacement', async () => {
  const p = await setup({
    [resolve]: () => {
      throw new Error('No node found')
    },
  })
  expect((await p.run({ do: 'snapshot' })).receipt.value).toContain('[ref=1]')
  await expect(p.run({ do: 'hover', target: '@1' })).rejects.toMatchObject({
    code: 'stale_ref',
    message: expect.stringContaining('snapshot'),
  })
  expect(p.calls(ax)).toHaveLength(1)
  expect(p.calls(resolve)).toHaveLength(1)
  expect(p.calls(mouse)).toEqual([])
})

it('invalidates refs and isolated worlds across document changes even with the same backend id', async () => {
  let loaderId = 'old'
  const p = await setup({
    'Page.getFrameTree': () => ({ frameTree: { frame: { id: 'f', loaderId, url: 'https://example.org' } } }),
  })
  await p.run({ do: 'snapshot' })
  await p.run({ do: 'waitForSelector', target: '@1' })
  loaderId = 'new'
  p.emit('Page.frameNavigated', { frame: { id: 'f', loaderId } })
  await expect(p.run({ do: 'click', target: '@1' })).rejects.toMatchObject({ code: 'stale_ref' })
  await p.run({ do: 'waitForSelector', target: '@1', gone: true })
  expect((await p.run({ do: 'snapshot' })).receipt.value).toContain('[ref=2]')
  await p.run({ do: 'waitForSelector', target: '@2' })
  expect(p.calls(world)).toHaveLength(2)
  expect(p.calls(invoke)).toHaveLength(2)
})

it.each([
  ['disabled', 'disabled'],
  ['hidden', 'not visible'],
  ['outside', 'scrolled into view'],
  ['covered', 'aside#banner'],
  ['detached', 'disappearing'],
])('explains a persistent %s probe without sending a click', async (error, why) => {
  const p = await setup({ [invoke]: () => ({ result: { value: { error, by: 'aside#banner' } } }) })
  const check = expect(p.run({ do: 'click', target: save, timeout: 300 })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining(why),
  })
  await tick(300)
  await check
  expect(p.calls(invoke)).toHaveLength(3)
  expect(p.calls(mouse)).toEqual([])
})

const covered = { result: { value: { error: 'covered', by: 'aside#banner' } } }
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

it('keeps the reason of the last check when time runs out during a slower one', async () => {
  const p = await setup({
    [invoke]: async () => {
      await pause(300)
      return covered
    },
  })
  const check = expect(p.run({ do: 'click', target: save, timeout: 600 })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('covers it (aside#banner)'),
    timedOut: true,
  })
  await tick(600)
  await check
  expect(p.calls(invoke)).toHaveLength(2)
  expect(p.calls(mouse)).toEqual([])
})

it('says that an element is missing when time runs out during a later search', async () => {
  const p = await setup({
    [ax]: async () => {
      await pause(250)
      return tree(['Other'])
    },
  })
  const check = expect(p.run({ do: 'click', target: save, timeout: 600 })).rejects.toMatchObject({
    code: 'not_found',
    timedOut: true,
  })
  await tick(600)
  await check
  expect(p.calls(ax)).toHaveLength(2)
})

it('reports a timeout when no check finished in time', async () => {
  const p = await setup({ [invoke]: pending })
  const check = expect(p.run({ do: 'click', target: save, timeout: 300 })).rejects.toMatchObject({ code: 'timeout' })
  await tick(300)
  await check
})

it.each([
  ['a cover', { [invoke]: [covered] }],
  ['a missing element', { [ax]: [tree([])] }],
])('does not blame %s that is gone when the click itself stalls', async (_name, first) => {
  const [[method, queue]] = Object.entries(first) as [[string, unknown[]]]
  const ready = method === ax ? tree(['Save']) : { result: { objectId: 'o', value: { x: 5, y: 5 } } }
  const p = await setup({ [method]: () => queue.shift() ?? ready, [mouse]: pending })
  const check = expect(p.run({ do: 'click', target: save, timeout: 600 })).rejects.toMatchObject({ code: 'timeout' })
  await tick(600)
  await check
  expect(p.calls(mouse).length).toBeGreaterThan(0)
})

it('abandons an element whose box keeps moving', async () => {
  let n = 0
  const p = await setup({ 'DOM.getBoxModel': () => ({ model: { border: [++n, 0, n + 10, 0, n + 10, 10, n, 10] } }) })
  const check = expect(p.run({ do: 'hover', target: save, timeout: 300 })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('keeps moving'),
  })
  await tick(300)
  await check
  expect(n).toBeGreaterThan(2)
  expect(p.calls(mouse)).toEqual([])
})

it('retries a snapshot during navigation, scopes an offscreen subtree and preserves its ref', async () => {
  let count = 0
  const p = await setup({
    [ax]: () => {
      if (++count === 1) throw new Error('Frame detached')
      return tree(['Save', 'Offscreen'])
    },
  })
  const visible = p.run({ do: 'snapshot' })
  await tick(100)
  const text = (await visible).receipt.value
  expect(text).toContain('Save')
  expect(text).not.toContain('Offscreen')
  const full = await p.run({ do: 'snapshot', full: true, interactive: true })
  expect(full.receipt.value).toContain('button "Offscreen" [ref=2]')
  const scoped = await p.run({ do: 'snapshot', within: '@2' })
  expect(scoped.receipt.value).toBe('button "Offscreen" [ref=2]')
  expect(p.calls(ax)).toEqual(Array(4).fill({ frameId: 'f' }))
  expect(p.calls(snapshot)).toEqual(Array(3).fill({ computedStyles: [] }))
})

it('rejects a snapshot if its scoped element disappears between lookup and read', async () => {
  let calls = 0
  const p = await setup({ [ax]: () => tree(++calls === 1 ? ['Save'] : []) })
  await expect(p.run({ do: 'snapshot', within: save })).rejects.toMatchObject({ code: 'stale_ref' })
  expect(calls).toBe(2)
})

it('omits static content in interactive mode and truncates only on complete line boundaries', async () => {
  const p = await setup({
    [ax]: () =>
      tree(
        Array.from({ length: 40 }, (_, i) => i + '-' + 'x'.repeat(350)),
        'StaticText',
      ),
  })
  const read = async (max?: number, interactive = false) =>
    String((await p.run({ do: 'snapshot', full: true, max, interactive })).receipt.value)
  const all = await read(20000)
  const budget = all.length + 1
  expect(budget).toBeGreaterThan(12000)
  expect(await read(budget)).toBe(all)
  expect(await read(budget - 1)).not.toContain('39-')
  const normal = await read()
  expect(normal).toContain('truncated (12000 of ' + budget + ' characters)')
  const short = await read(500)
  expect(short).toContain('truncated (500 of ' + budget + ' characters)')
  expect(short.split('\n').slice(0, -1)).toEqual(all.split('\n').slice(0, 2))
  expect(await read(500, true)).toBe(all.split('\n')[0])
})
