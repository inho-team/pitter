// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Measured, MeasuredFocus } from '@pitter/protocol'
import { INSTALL, READY } from '../src/measure-page.js'
import { evaluate, fakeClock, keys, pending, setup } from './action-page.js'

fakeClock()
const black = 'rgb(0, 0, 0)'
const base = {
  visibility: 'visible',
  display: 'block',
  position: 'static',
  transform: 'none',
  opacity: '1',
  mixBlendMode: 'normal',
  filter: 'none',
  color: black,
  webkitTextFillColor: black,
  fontSize: '16px',
  fontWeight: '400',
  borderTopColor: black,
  borderBottomColor: black,
  borderLeftColor: black,
  borderRightColor: black,
  overflowX: 'visible',
  overflowY: 'visible',
  backgroundColor: 'rgba(0, 0, 0, 0)',
  backgroundImage: 'none',
  backdropFilter: 'none',
  boxShadow: 'none',
  outlineStyle: 'none',
  outlineWidth: '0px',
  outlineColor: black,
  content: 'none',
}
const rect = new DOMRect(10, 20, 80, 32)
type Look = (el: Element, pseudo?: string | null) => Partial<Record<string, string>>
let style: Look
function property(target: object, name: string, value: unknown) {
  Object.defineProperty(target, name, { value, configurable: true, writable: true })
}

// jsdom supplies the DOM and focus behavior. Explicit geometry and CSS replace the missing renderer.
beforeEach(() => {
  style = () => ({})
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {}
      }
    },
  )
  vi.stubGlobal('CSS', { escape: (s: string) => s })
  vi.stubGlobal('getComputedStyle', (el: Element, pseudo?: string) => ({ ...base, ...style(el, pseudo) }))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect)
  property(Element.prototype, 'checkVisibility', () => true)
  property(Element.prototype, 'getAnimations', () => [])
  property(Range.prototype, 'getClientRects', () => [rect])
  property(document, 'fonts', { ready: Promise.resolve() })
  property(document, 'getAnimations', () => [])
  property(document, 'elementsFromPoint', () => [])
  property(document, 'elementFromPoint', () => null)
  property(document.documentElement, 'clientWidth', innerWidth)
  property(document.documentElement, 'scrollWidth', innerWidth)
})
afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(window, 'pitterMeasure')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Installed = {
  measure(limit: number): Pick<Measured, 'nodes' | 'skipped' | 'document'>
  tab: { start(): string; step(): Promise<string>; finish(): Promise<{ focus: MeasuredFocus[]; lost: boolean }> }
}

function install() {
  window.eval(INSTALL)
  return window.eval('pitterMeasure') as Installed
}

async function measure(focus = false, tab?: () => void) {
  const p = await setup({
    [evaluate]: async ({ contextId, expression }: { contextId?: number; expression: string }) => {
      if (!contextId) return { result: {} }
      expect(contextId).toBe(7)
      return { result: { value: await window.eval(expression) } }
    },
    [keys]: ({ type }: { type: string }) => {
      if (type === 'rawKeyDown') tab?.()
    },
  })
  const result = await p.driver.measure({ width: innerWidth, height: innerHeight }, focus, new AbortController().signal)
  expect(p.calls('Emulation.setEmulatedMedia')).toEqual([
    { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
    { features: [] },
  ])
  expect(
    p
      .calls(evaluate)
      .filter((x) => x.contextId)
      .every((x) => x.awaitPromise && x.returnByValue),
  ).toBe(true)
  return result
}

it('runs the complete measurement script, filters inherited marks and never returns typed values', async () => {
  document.body.innerHTML = `
 <h1> Account   settings </h1>
 <section data-design-ignore="target,unknown">
 <button class="save" data-design-ignore="target contrast">Save</button>
 <input type="password" aria-label="Password" value="private-value">
 <textarea placeholder="Notes">personal-notes</textarea>
 <img alt="avatar"><canvas></canvas><iframe></iframe>
 </section>`
  property(document.querySelector('iframe')!, 'contentDocument', null)
  const result = await measure()
  expect(result.nodes).toMatchObject([
    {
      selector: 'h1',
      shape: 'h1',
      kind: 'heading',
      text: 'Account settings',
      fontPx: 16,
      weight: 400,
      grounds: ['rgb(255, 255, 255)'],
    },
    {
      selector: 'button.save',
      shape: 'button.save',
      kind: 'control',
      text: 'Save',
      rect: { x: 10, y: 20, w: 80, h: 32 },
      ignore: ['target', 'contrast'],
      target: { inline: false },
    },
    { selector: 'input', text: 'Password', ignore: ['target'] },
    { selector: 'textarea', text: 'Notes' },
  ])
  expect(JSON.stringify(result)).not.toMatch(/private-value|personal-notes/)
  expect(result.skipped).toEqual({ canvas: 1, frames: 1, nodes: 0, focus: false })
})

it('keeps the first 5000 emitted targets and counts only omitted visible nodes', async () => {
  document.body.innerHTML =
    ('<div>' + '<button></button>'.repeat(100) + '</div>').repeat(50) +
    '<button></button><button></button><script></script>'
  const result = await measure()
  expect(result.nodes).toHaveLength(5000)
  expect(result.nodes.at(-1)?.selector).toBe('body > div:nth-of-type(50) > button:nth-of-type(100)')
  expect(result.skipped.nodes).toBe(2)
}, 15000)

it('resolves nested shadow selectors, distinct siblings and inherited disabled state', () => {
  document.body.innerHTML = '<div id="host" aria-disabled="true"></div>'
  const root = document.querySelector('#host')!.attachShadow({ mode: 'open' })
  root.innerHTML = '<button>A</button><button>B</button>'
  property(root, 'elementFromPoint', () => null)
  const result = install().measure(2)
  expect(result.nodes).toMatchObject([
    { selector: '#host >> button:nth-of-type(1)', text: 'A', disabled: true },
    { selector: '#host >> button:nth-of-type(2)', text: 'B', disabled: true },
  ])
  expect(result.skipped.nodes).toBe(0)
})

it('reports the outer overflow source once, ignoring fixed and fully transparent siblings', () => {
  document.body.innerHTML =
    '<div id="wide"><button>Wide</button></div><button id="fixed"></button><button id="hidden"></button>'
  property(document.documentElement, 'scrollWidth', innerWidth + 120)
  for (const el of document.body.querySelectorAll('*'))
    property(el, 'getBoundingClientRect', () => new DOMRect(innerWidth, 0, 120, 40))
  style = (el) => (el.id === 'fixed' ? { position: 'fixed' } : el.id === 'hidden' ? { opacity: '0' } : {})
  const result = install().measure(10)
  expect(result.document).toEqual({ width: innerWidth + 120, client: innerWidth, wide: ['#wide'] })
  expect(result.nodes.map((n) => n.text)).toEqual(['Wide', ''])
})

it('includes a linked label in the target area and excludes clicks blocked by another element', () => {
  document.body.innerHTML = '<label for="x">Name</label><input id="x"><aside></aside>'
  const label = document.querySelector('label')!
  property(label, 'getBoundingClientRect', () => new DOMRect(0, 0, 40, 20))
  property(document, 'elementFromPoint', () => label)
  expect(install().measure(10).nodes.at(-1)?.rect).toEqual({ x: 0, y: 0, w: 90, h: 52 })
  property(document, 'elementFromPoint', () => document.querySelector('aside'))
  expect(
    install()
      .measure(10)
      .nodes.map((n) => n.selector),
  ).toEqual(['label'])
})

it('waits at most three seconds each for stalled fonts and finite animations', async () => {
  property(document, 'fonts', { ready: pending() })
  const animations = vi.fn(() => [moving(100)])
  property(document, 'getAnimations', animations)
  const done = vi.fn()
  const work = window.eval(READY).then(done)
  await vi.advanceTimersByTimeAsync(2999)
  expect(animations).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(3000)
  expect(animations).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await work
  expect(done).toHaveBeenCalledOnce()
})

function moving(endTime: number) {
  return { playState: 'running', effect: { getComputedTiming: () => ({ endTime }) }, finished: pending() }
}

function start() {
  document.body.innerHTML = '<button id="first">First</button><button id="next">Next</button>'
  const tools = install()
  tools.measure(10)
  expect(tools.tab.start()).toBe('lead')
  expect(document.activeElement?.id).toBe('first')
  return tools.tab
}

it.each([
  ['unchanged', {}, false],
  ['transparent outline', { outlineStyle: 'solid', outlineWidth: '2px', outlineColor: 'transparent' }, false],
  ['visible outline', { outlineStyle: 'solid', outlineWidth: '2px' }, true],
  ['border', { borderTopWidth: '2px', borderTopStyle: 'solid' }, true],
  ['background', { backgroundColor: 'rgb(0, 0, 255)' }, true],
  ['shadow', { boxShadow: 'rgb(0, 0, 0) 0px 0px 0px 2px' }, true],
  ['zero shadow', { boxShadow: 'rgb(0, 0, 0) 0px 0px 0px 0px' }, false],
  ['transparent shadow', { boxShadow: 'rgba(0, 0, 0, 0) 0px 0px 0px 2px' }, false],
] as const)('compares the focused and blurred styles for %s', async (_, change, changed) => {
  style = (el, pseudo) => (!pseudo && el === document.activeElement ? change : {})
  const tab = start()
  expect(await tab.step()).toBe('next')
  const result = await tab.finish()
  expect(result.focus).toMatchObject([{ selector: '#first', changed }])
  expect(document.activeElement).toBe(document.body)
})

it.each(['::before', '::after'])('counts a visible %s indicator on the parent of a focused control', async (pseudo) => {
  style = (el, p) =>
    el === document.body && p === pseudo && document.activeElement?.id === 'first'
      ? { content: '""', backgroundColor: black }
      : {}
  const tab = start()
  await tab.step()
  expect((await tab.finish()).focus[0]?.changed).toBe(true)
})

it('does not attribute the next sibling’s focus ring to the previous button and restores the initial focus', async () => {
  document.body.innerHTML = '<button id="a">A</button><button id="b" data-design-ignore="focus unknown">B</button>'
  const a = document.querySelector('button')!
  const b = document.querySelectorAll('button')[1]!
  a.focus()
  style = (el, p) => (el === b && b === document.activeElement && !p ? { backgroundColor: black } : {})
  const result = await measure(true, () => {
    ;(document.activeElement === a ? b : a).focus()
  })
  expect(result.focus).toMatchObject([
    { selector: '#a', changed: false },
    { selector: '#b', changed: true, ignore: ['focus'] },
  ])
  expect(result.skipped.focus).toBe(false)
  expect(document.activeElement).toBe(a)
})

it('drops a control removed before comparison and marks the focus run incomplete', async () => {
  const tab = start()
  await tab.step()
  document.activeElement!.remove()
  document.querySelector('button')!.focus()
  await tab.step()
  const end = await tab.finish()
  expect(end.lost).toBe(true)
  expect(end.focus.map((item) => item.selector)).toEqual(['#next'])
})

it('bounds finite transitions at 400ms and ignores perpetual animations', async () => {
  const tab = start()
  property(document.body, 'getAnimations', () => [moving(700), moving(Infinity)])
  const done = vi.fn()
  const started = Date.now()
  const work = tab.step().then(done)
  await vi.advanceTimersByTimeAsync(399)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await work
  expect(done).toHaveBeenCalledWith('next')
  property(document.body, 'getAnimations', () => [moving(Infinity)])
  await tab.finish()
  expect(Date.now() - started).toBe(400)
})

it('shields Tab inside an editor only during inspection and recognizes the caret as an indicator', async () => {
  document.body.innerHTML = '<textarea>private</textarea>'
  const el = document.querySelector('textarea')!
  const seen = vi.fn()
  el.addEventListener('keydown', seen)
  const send = (key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const tools = install()
  tools.measure(10)
  tools.tab.start()
  expect(send('Tab')).toBe(true)
  expect(seen).not.toHaveBeenCalled()
  send('a')
  expect(seen).toHaveBeenCalledOnce()
  await tools.tab.step()
  expect((await tools.tab.finish()).focus).toMatchObject([{ text: '', changed: true }])
  send('Tab')
  expect(seen).toHaveBeenCalledTimes(2)
})
