import { expect, it, vi } from 'vitest'
import { PageDriver, type Cdp } from '../src/index.js'
import { page } from './fake-page.js'
import { evaluate, fakeClock, invoke, mouse } from './action-page.js'
import { PROBE } from '../src/in-page.js'

fakeClock()
const hit = 'DOM.getNodeForLocation'
const owner = 'DOM.getFrameOwner'
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

// Top document -> iframe at (100, 50) -> iframe at (20, 10) -> button at (10, 10).
async function nested(covered = false) {
  const listeners = new Set<Parameters<Cdp['on']>[0]>()
  const emit = (event: string, data: object, session?: string) => listeners.forEach((fn) => fn(event, data, session))
  const calls: { method: string; params: object; session?: string }[] = []
  const sent = (name: string) => calls.filter((c) => c.method === name)
  const contexts: Record<string, number> = { top: 11, outer: 22, inner: 33 }
  const hits: Record<string, number> = { top: covered ? 90 : 7, outer: 6, inner: 5 }
  const fallback = page()
  const cdp: Cdp = {
    on(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async send(method, params = {}, session) {
      calls.push({ method, params, session })
      const id = session ?? 'top'
      switch (method) {
        case 'Page.getFrameTree':
          return { frameTree: { frame: { id, loaderId: 'loader-' + id, url: 'https://' + id + '.example/' } } }
        case evaluate:
          return { result: { objectId: 'list-' + id } }
        case 'Runtime.getProperties':
          return { result: id === 'inner' ? [{ name: '0', value: { objectId: 'button' } }] : [] }
        case 'DOM.describeNode':
          return { node: { backendNodeId: 5, nodeName: 'BUTTON' } }
        case 'Page.createIsolatedWorld':
          return { executionContextId: contexts[id] }
        case invoke:
          return {
            result:
              'functionDeclaration' in params && params.functionDeclaration === PROBE
                ? { value: { x: 5.4, y: 5.6 } }
                : { objectId: 'element' },
          }
        case 'Page.getLayoutMetrics':
          return { cssLayoutViewport: { pageX: 2, pageY: 7, clientWidth: 800, clientHeight: 600 } }
        case hit:
          return { frameId: id, backendNodeId: hits[id] }
        case owner:
          return { backendNodeId: id === 'outer' ? 6 : 7 }
        case 'DOM.getBoxModel':
          if (id !== 'inner')
            return {
              model: {
                content: id === 'outer' ? [20, 10, 100, 10, 100, 80, 20, 80] : [100, 50, 300, 50, 300, 200, 100, 200],
              },
            }
      }
      return fallback.cdp.send(method, params, session)
    },
  }
  const driver = await PageDriver.attach(cdp)
  await tick(0)
  emit('Target.attachedToTarget', { sessionId: 'outer', waitingForDebugger: true })
  await tick(0)
  emit('Target.attachedToTarget', { sessionId: 'inner', waitingForDebugger: true }, 'outer')
  await tick(0)
  const hover = () => driver.run({ do: 'hover', target: 'loc=css:#nested', timeout: 300 }, new AbortController().signal)
  return { driver, listeners, emit, sent, hover, calls }
}

it('routes probes through the nested session and checks each scrolled document before dispatching in the top viewport', async () => {
  const p = await nested()
  const run = p.hover()
  await tick(90)
  expect((await run).point).toEqual({ x: 135.4, y: 75.6 })
  expect(p.sent('Runtime.runIfWaitingForDebugger').map((c) => c.session)).toEqual(['outer', 'inner'])
  expect(p.sent('DOM.resolveNode')[0]).toMatchObject({
    session: 'inner',
    params: { backendNodeId: 5, executionContextId: 33 },
  })
  expect(p.sent(invoke).map((c) => c.session)).toEqual(['inner', 'inner', 'inner', 'inner'])
  expect(p.sent(owner).slice(0, 2)).toMatchObject([
    { session: 'outer', params: { frameId: 'inner' } },
    { session: undefined, params: { frameId: 'outer' } },
  ])
  expect(p.sent(hit).slice(0, 3)).toMatchObject([
    { session: 'inner', params: { x: 17, y: 23 } },
    { session: 'outer', params: { x: 37, y: 33 } },
    { session: undefined, params: { x: 137, y: 83 } },
  ])
  expect(p.sent(mouse)).toMatchObject([{ session: undefined, params: { type: 'mouseMoved', x: 135.4, y: 75.6 } }])
})

it('never dispatches input through an overlay outside the iframe', async () => {
  const p = await nested(true)
  const check = expect(p.hover()).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('outside the iframe'),
  })
  await tick(300)
  await check
  expect(p.sent(mouse)).toEqual([])
  expect(p.sent(hit).filter((c) => !c.session)).toHaveLength(3)
})

it('stops querying a detached child and unregisters both listeners on disposal', async () => {
  const p = await nested()
  p.emit('Target.detachedFromTarget', { sessionId: 'inner' }, 'outer')
  const before = p.calls.length
  const check = expect(p.hover()).rejects.toMatchObject({ code: 'not_found' })
  await tick(300)
  await check
  expect(p.calls.slice(before).some((c) => c.session === 'inner')).toBe(false)
  expect(p.listeners.size).toBe(2)
  p.driver.dispose()
  expect(p.listeners.size).toBe(0)
  const after = p.calls.length
  p.emit('Target.attachedToTarget', { sessionId: 'later' })
  p.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'late' })
  await tick(0)
  expect(p.calls).toHaveLength(after)
  expect(p.driver.waitingDialog).toBeUndefined()
})
