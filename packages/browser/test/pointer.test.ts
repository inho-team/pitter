import { expect, it, vi } from 'vitest'
import { PROBE } from '../src/in-page.js'
import { save, setup, invoke, mouse, fakeClock } from './action-page.js'

fakeClock()
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const box = 'DOM.getBoxModel'
const drag = 'Input.dispatchDragEvent'
const intercept = 'Input.setInterceptDrags'
const scroll = 'DOM.scrollIntoViewIfNeeded'
const probe =
  (value: unknown) =>
  ({ functionDeclaration }: { functionDeclaration: string }) => ({
    result: functionDeclaration === PROBE ? { value } : { objectId: 'element' },
  })

it('uses the first stable hover point and never presses the button', async () => {
  const positions = [0, 1, 1.5]
  const p = await setup({
    [invoke]: probe({ x: 25, y: 10 }),
    [box]: () => {
      const x = positions.shift()!
      return { model: { border: [x + 50, 30, x, 30, x, 10, x + 50, 10] } }
    },
  })
  const hover = p.run({ do: 'hover', target: save })
  await tick(59)
  expect(p.calls(mouse)).toEqual([])
  await tick(61)
  expect((await hover).point).toEqual({ x: 26.5, y: 20 })
  expect(p.calls(scroll)).toEqual(Array(3).fill({ backendNodeId: 5 }))
  expect(p.calls(mouse)).toEqual([{ type: 'mouseMoved', x: 26.5, y: 20, buttons: 0 }])
})

it('checks the position again after showing the cursor and increments right-click counts in pairs', async () => {
  const shown = Promise.withResolvers<void>()
  const onAim = vi.fn(() => shown.promise)
  let left = 10
  const p = await setup(
    { [box]: () => ({ model: { border: [left, 10, left + 50, 10, left + 50, 30, left, 30] } }) },
    { onAim },
  )
  const run = p.run({ do: 'click', target: 'text=Save', button: 'right', count: 2 })
  await tick(100)
  expect(onAim).toHaveBeenCalledWith({ x: 15, y: 15, press: true })
  expect(p.calls(mouse)).toEqual([])
  left = 40
  shown.resolve()
  await tick(90)
  expect((await run).point).toEqual({ x: 45, y: 15 })
  expect(p.calls(mouse)).toMatchObject([
    { type: 'mouseMoved', x: 45, y: 15 },
    { type: 'mousePressed', buttons: 2, button: 'right', clickCount: 1 },
    { type: 'mouseReleased', buttons: 0, button: 'right', clickCount: 1 },
    { type: 'mousePressed', buttons: 2, button: 'right', clickCount: 2 },
    { type: 'mouseReleased', buttons: 0, button: 'right', clickCount: 2 },
  ])
})

it('releases outside the viewport if a click fails while the mouse is down', async () => {
  const p = await setup({
    [mouse]: ({ type }: { type: string }) => {
      if (type === 'mousePressed') throw new Error('input rejected')
    },
  })
  const check = expect(p.run({ do: 'click', target: save, button: 'right' })).rejects.toThrow('input rejected')
  await tick(30)
  await check
  expect(p.calls(mouse).at(-1)).toEqual({
    type: 'mouseReleased',
    button: 'right',
    buttons: 0,
    clickCount: 1,
    x: -1,
    y: -1,
  })
})

it.each([
  [{}, 400, 300, 0, 480],
  [{ dx: -45 }, 400, 300, -45, 0],
  [{ target: save, dy: -90 }, 15, 15, 0, -90],
  [{ target: save, dx: 12, dy: 0 }, 15, 15, 12, 0],
] as const)('dispatches wheel input at the viewport or target for %j', async (options, x, y, deltaX, deltaY) => {
  const p = await setup()
  const run = p.run({ do: 'scroll', ...options })
  await tick(230)
  await run
  expect(p.calls(mouse)).toEqual([{ type: 'mouseWheel', x, y, deltaX, deltaY }])
  expect(p.calls(scroll)).toHaveLength('target' in options ? 2 : 0)
})

it('scrolls a target into view without a wheel when no deltas are given', async () => {
  const p = await setup()
  const run = p.run({ do: 'scroll', target: save })
  await tick(30)
  expect((await run).point).toEqual({ x: 15, y: 15 })
  expect(p.calls(scroll)).toHaveLength(2)
  expect(p.calls(mouse)).toEqual([])
})

const move = { do: 'drag', from: save, to: 'loc=css:#drop' } as const
async function dragPage() {
  return setup({
    'Runtime.evaluate': () => ({ result: { objectId: 'matches' } }),
    'Runtime.getProperties': () => ({ result: [{ name: '0', value: { objectId: 'destination' } }] }),
    'DOM.describeNode': () => ({ node: { backendNodeId: 12, nodeName: 'DIV' } }),
    'DOM.resolveNode': ({ backendNodeId }: { backendNodeId: number }) => ({
      object: { objectId: 'node' + backendNodeId },
    }),
    [invoke]: ({ objectId, functionDeclaration }: { objectId: string; functionDeclaration: string }) => ({
      result: functionDeclaration === PROBE ? { value: { x: 5, y: 5 } } : { objectId },
    }),
    [box]: ({ objectId }: { objectId: string }) => ({
      model: { border: objectId === 'node5' ? [10, 10, 60, 10, 60, 30, 10, 30] : [90, 50, 140, 50, 140, 70, 90, 70] },
    }),
  })
}

it('interpolates eight held moves from source to destination before releasing', async () => {
  const p = await dragPage()
  const run = p.run(move)
  await tick(170)
  expect((await run).point).toEqual({ x: 95, y: 55 })
  const events = p.calls(mouse)
  expect(events.slice(0, 4)).toMatchObject([
    { type: 'mouseMoved', x: 15, y: 15, buttons: 0 },
    { type: 'mousePressed', x: 15, y: 15, buttons: 1 },
    { type: 'mouseMoved', x: 18, y: 18, buttons: 1 },
    { type: 'mouseMoved', x: 23, y: 23, buttons: 1 },
  ])
  expect(events.slice(4, -1)).toEqual(
    Array.from({ length: 8 }, (_, i) => ({
      type: 'mouseMoved',
      button: 'left',
      buttons: 1,
      x: 25 + i * 10,
      y: 20 + i * 5,
    })),
  )
  expect(events.at(-1)).toMatchObject({ type: 'mouseReleased', x: 95, y: 55, buttons: 0 })
  expect(p.calls(drag)).toEqual([])
  expect(p.calls(intercept)).toEqual([{ enabled: true }, { enabled: false }])
})

it('forwards intercepted drag data to enter, over and drop and resets interception', async () => {
  const p = await dragPage()
  const data = { items: [{ mimeType: 'text/plain', data: 'item' }], dragOperationsMask: 1 }
  const run = p.run(move)
  await tick(40)
  p.emit('Input.dragIntercepted', { data })
  await tick(130)
  await run
  expect(p.calls(drag)).toEqual(['dragEnter', 'dragOver', 'drop'].map((type) => ({ type, x: 95, y: 55, data })))
  expect(p.calls(mouse)).toHaveLength(5)
  expect(p.calls(mouse).at(-1)).toMatchObject({ type: 'mouseReleased', x: 95, y: 55 })
  expect(p.calls(intercept).at(-1)).toEqual({ enabled: false })
})

it('cancels a drag outside the screen without dropping or resuming after the pause', async () => {
  const p = await dragPage()
  const stop = new AbortController()
  const run = p.run(move, stop.signal)
  await tick(40)
  expect(p.calls(mouse).at(-1)).toHaveProperty('buttons', 1)
  stop.abort()
  await expect(run).rejects.toMatchObject({ code: 'run_ended' })
  await tick(500)
  expect(p.calls(mouse)).toHaveLength(5)
  expect(p.calls(mouse).at(-1)).toMatchObject({ type: 'mouseReleased', x: -1, y: -1, buttons: 0 })
  expect(p.calls(drag)).toEqual([])
  expect(p.calls(intercept)).toEqual([{ enabled: true }, { enabled: false }])
})

it('validates the destination before touching the source', async () => {
  const p = await setup()
  await expect(p.run({ ...move, to: '@99' })).rejects.toMatchObject({ code: 'stale_ref' })
  expect(p.calls(mouse)).toEqual([])
  expect(p.calls(intercept)).toEqual([])
  expect(p.calls(scroll)).toEqual([])
})
