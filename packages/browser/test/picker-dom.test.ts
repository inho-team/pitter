// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { PageDriver, ActionError, pickOnce, stepElement, withFrames, markElements } from '../src/index.js'
import { PICK_CALL, PICK_WATCH, PICK_WORLD, pickAnswer } from '../src/remote.js'
import { capture, evaluate, fakeClock, invoke, mouse, setup } from './action-page.js'

fakeClock()
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('exports the public driver, error and picking entry points', () => {
  for (const entry of [PageDriver, ActionError, pickOnce, stepElement, withFrames, markElements])
    expect(entry).toBeTypeOf('function')
})

it('runs the actual collection function on a password field without copying its original value', async () => {
  document.body.innerHTML = '<label for="pwd">Password</label><input id="pwd" type="password" value="do-not-copy">'
  const el = document.querySelector('input')!
  const p = await pickPage(el)
  const result = await p.driver.pickAt({ x: 0.25, y: 0.5 })
  expect(result).toMatchObject({ selector: '#pwd', ref: 'f:5' })
  expect(result?.html).not.toContain('do-not-copy')
  expect(el.value).toBe('do-not-copy')
  expect(p.calls(mouse)).toEqual([])
})

async function pickPage(el: Element) {
  vi.stubGlobal('CSS', { escape: (s: string) => s })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(-10, 20, 50, 40))
  return setup({
    [invoke]: ({ functionDeclaration, objectId }: { functionDeclaration: string; objectId?: string }) => ({
      result: {
        value: window
          .Function('return (' + functionDeclaration + ')')()
          .call(objectId ? el : window),
      },
    }),
    'Page.getLayoutMetrics': () => ({
      cssLayoutViewport: { pageX: 12, pageY: 36, clientWidth: 400, clientHeight: 300 },
      cssVisualViewport: { zoom: 1.5 },
    }),
    'DOM.getNodeForLocation': () => ({ backendNodeId: 5 }),
    'DOM.getBoxModel': () => ({ model: { border: [-10, 20, 40, 20, 40, 60, -10, 60] } }),
    [capture]: () => ({ data: 'image' }),
  })
}

it('avoids capturing exposed secrets identified by external labels and clips zoomed screenshots after clearing them', async () => {
  document.body.innerHTML =
    '<label for="token">인증 번호</label><section id="box"><input id="token" value="123456"><input type="hidden" value="hidden-value"><script>privateCode()</script></section>'
  const box = document.querySelector('section')!
  const p = await pickPage(box)
  const at = { x: 0.251, y: 0.5 }
  const result = await p.driver.pickAt(at)
  expect(p.calls('DOM.getNodeForLocation')).toEqual([{ x: 112, y: 186 }])
  expect(result).toMatchObject({ secret: true, selector: '#box' })
  expect(result?.html).not.toMatch(/123456|hidden-value|privateCode/)
  expect(result).not.toHaveProperty('image')
  expect(p.calls(capture)).toEqual([])
  document.querySelector('input')!.value = ''
  expect(await p.driver.pickAt(at)).toMatchObject({ secret: false, image: 'image' })
  expect(p.calls(capture)).toEqual([{ format: 'png', clip: { x: 18, y: 84, width: 60, height: 60, scale: 1 } }])
})

it('returns no pick or screenshot when hit testing has no backend node', async () => {
  const p = await setup({ 'DOM.getNodeForLocation': () => ({ frameId: 'f' }) })
  expect(await p.driver.pickAt({ x: 1, y: 1 })).toBeUndefined()
  expect(p.calls('DOM.resolveNode')).toEqual([])
  expect(p.calls(capture)).toEqual([])
})

it('installs one picker watch, ignores synthetic clicks and applies answers only to the tapped field', () => {
  document.body.innerHTML = '<iframe></iframe>'
  const w = document.querySelector('iframe')!.contentWindow as Window & typeof globalThis
  const doc = w.document
  doc.body.innerHTML =
    '<input><select><option>A</option><optgroup disabled><option>B</option></optgroup><option>C</option></select>'
  const select = doc.querySelector('select')!
  const other = doc.querySelector('input')!
  const binding = vi.fn()
  Object.assign(w, { [PICK_CALL]: binding })
  const add = vi.spyOn(w, 'addEventListener')
  w.eval(PICK_WATCH)
  w.eval(PICK_WATCH)
  const clicks = add.mock.calls.filter(([name]) => name === 'click')
  expect(clicks).toHaveLength(1)
  select.click()
  expect(binding).not.toHaveBeenCalled()
  // jsdom cannot create trusted OS clicks. Invoke the installed listener with the browser event fields.
  const click = clicks[0]![1] as (event: Pick<Event, 'isTrusted' | 'composedPath'>) => void
  const tap = (el: Element) => click({ isTrusted: true, composedPath: () => [el] })
  tap(select.options[0]!)
  expect(JSON.parse(binding.mock.calls[0]![0])).toEqual({
    kind: 'select',
    multiple: false,
    options: [{ label: 'A', selected: true }, { label: 'B', disabled: true }, { label: 'C' }],
  })
  other.focus()
  const changed = vi.fn()
  select.addEventListener('change', changed)
  w.eval(pickAnswer([2]))
  expect(select.value).toBe('C')
  expect(other.value).toBe('')
  expect(doc.activeElement).toBe(other)
  select.disabled = true
  w.eval(pickAnswer([0]))
  select.remove()
  w.eval(pickAnswer([0]))
  expect(changed).toHaveBeenCalledOnce()
  expect(select.value).toBe('C')
})

it('discards a late remote picker answer after control changes and a canceled answer before it', async () => {
  const decision = Promise.withResolvers<string>()
  const onPick = vi.fn().mockResolvedValueOnce(undefined).mockReturnValueOnce(decision.promise)
  const p = await setup({}, { who: 'remote', onPick })
  expect(p.calls('Runtime.addBinding')).toEqual([{ name: PICK_CALL, executionContextName: PICK_WORLD }])
  expect(p.calls('Page.addScriptToEvaluateOnNewDocument')).toContainEqual({ source: PICK_WATCH, worldName: PICK_WORLD })
  const ask = () =>
    p.emit('Runtime.bindingCalled', {
      name: PICK_CALL,
      executionContextId: 42,
      payload: JSON.stringify({ kind: 'input', input: 'date', value: '' }),
    })
  ask()
  await vi.advanceTimersByTimeAsync(0)
  ask()
  await p.driver.control('user')
  decision.resolve('2028-02-29')
  await vi.advanceTimersByTimeAsync(0)
  expect(onPick).toHaveBeenCalledTimes(2)
  expect(p.calls(evaluate).filter((c) => c.contextId === 42)).toEqual([])
})
