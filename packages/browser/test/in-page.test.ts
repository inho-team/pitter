// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  PROBE,
  QUERY,
  CHECK_FILL,
  PREPARE_FILL,
  SELECT,
  IS_FILE,
  FOCUS,
  ON_DROPDOWN,
  guard,
  setGuard,
} from '../src/in-page.js'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function fixture(html: string) {
  document.body.innerHTML = html
  return document.body.firstElementChild as HTMLElement
}

// Execute the function declarations exactly as Runtime.callFunctionOn receives them.
function call(source: string, el: Node, ...args: unknown[]): unknown {
  return window
    .Function('return (' + source + ')')()
    .apply(el, args)
}

it('finds matches in document and open shadow trees and limits the result to 20', () => {
  const host = fixture('<div></div><button id="outside"></button>')
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = '<button id="inside"></button>'
  const query = (css: string) => call(QUERY, host, css)
  expect(query('#inside')).toEqual([root.firstChild])
  expect(query('.missing')).toEqual([])
  expect(query('button')).toEqual([host.nextSibling, root.firstChild])
  expect(() => query('[')).toThrow()
  root.innerHTML = '<button></button>'.repeat(25)
  expect(query('button')).toHaveLength(20)
})

function layout(el: Element, ...boxes: DOMRect[]) {
  Object.assign(el, { getClientRects: () => boxes, getBoundingClientRect: () => boxes[0] })
}

it.each([
  ['<button style="visibility:hidden"></button>', 'hidden'],
  ['<button disabled></button>', 'disabled'],
  ['<div inert><button></button></div>', 'disabled'],
  ['<div aria-disabled="true"><button></button></div>', 'disabled'],
])('checks visibility and disabled ancestors before hit testing %s', (html, error) => {
  fixture(html)
  expect(call(PROBE, document.querySelector('button')!, true)).toEqual({ error })
})

it('distinguishes detached nodes, zero area and a box exactly beyond the viewport', () => {
  const el = fixture('<button></button>')
  layout(el, new DOMRect(0, 10, 0, 5))
  expect(call(PROBE, el, true)).toEqual({ error: 'hidden' })
  layout(el, new DOMRect(innerWidth, 10, 20, 30))
  expect(call(PROBE, el, true)).toEqual({ error: 'outside' })
  el.remove()
  expect(call(PROBE, el, true)).toEqual({ error: 'detached' })
})

it('clips each line to the viewport and returns offsets from the original box for a text node', () => {
  const el = fixture('<button>Next</button><aside id="banner">  Blocked  </aside>')
  layout(el, new DOMRect(-20, 10, 60, 20), new DOMRect(0, 30, 40, 20))
  const hit = vi.fn().mockReturnValueOnce(el.nextSibling).mockReturnValue(el)
  document.elementFromPoint = hit
  expect(call(PROBE, el.firstChild!, true)).toEqual({ left: -20, top: 10, x: 40, y: 30 })
  expect(hit.mock.calls).toEqual([
    [20, 20],
    [20, 40],
  ])
  hit.mockReturnValue(el.nextSibling)
  expect(call(PROBE, el, true)).toEqual({ error: 'covered', by: 'aside#banner Blocked' })
  expect(call(PROBE, el, false)).toEqual({ left: -20, top: 10, x: 40, y: 10 })
})

it('accepts a hit on a linked label but prevents opening the native color picker through it', () => {
  const el = fixture('<input id="c" type="color"><label for="c">Color</label>')
  layout(el, new DOMRect(4, 6, 20, 10))
  document.elementFromPoint = () => document.querySelector('label')
  expect(call(PROBE, el, true)).toMatchObject({ x: 10, y: 5 })
  for (const target of [el, el.nextSibling!])
    expect(call(PROBE, target, 'click')).toEqual({ error: 'use', use: 'fill' })
})

it('recognizes a focused dropdown inside a shadow root and leaves a list box usable', () => {
  const root = fixture('<div></div>').attachShadow({ mode: 'open' })
  const el = document.createElement('select')
  root.append(el)
  expect(call(FOCUS, el)).toEqual({})
  expect(window.eval(ON_DROPDOWN)).toBe(true)
  expect(call(PROBE, el, 'click')).toEqual({ error: 'use', use: 'select' })
  el.size = 2
  layout(el, new DOMRect(10, 10, 20, 20))
  Object.assign(root, { elementFromPoint: () => el })
  expect(call(PROBE, el, 'click')).toMatchObject({ x: 10, y: 10 })
  expect(window.eval(ON_DROPDOWN)).toBe(false)
})

it.each([
  ['<input readonly>', { error: 'disabled' }],
  ['<input type="checkbox">', { error: 'use', use: 'click' }],
  ['<input type="radio">', { error: 'use', use: 'click' }],
  ['<input type="file">', { error: 'use', use: 'upload' }],
  ['<select></select>', { error: 'use', use: 'select' }],
  ['<div></div>', { error: 'focus' }],
])('does not type into %s', (html, problem) => {
  const el = fixture(html)
  expect(call(PREPARE_FILL, el, 'attempt')).toEqual(problem)
  expect(document.activeElement).toBe(document.body)
})

function changes(el: Element) {
  const kinds: string[] = []
  for (const type of ['input', 'change']) el.addEventListener(type, (e) => kinds.push(e.type))
  return kinds
}

it.each([
  ['date', '2028-02-29'],
  ['time', '13:42'],
  ['color', '#112233'],
  ['range', '42'],
  ['month', '2026-12'],
  ['week', '2026-W04'],
  ['datetime-local', '2026-12-08T15:20'],
])('sets %s through the native setter and bubbles events once', (type, value) => {
  const form = fixture('<form><label for="x">When</label><input id="x"></form>')
  const el = form.querySelector('input')!
  el.type = type
  const events = changes(form)
  expect(call(PREPARE_FILL, form.firstChild!, value)).toEqual({ done: true })
  expect(el.value).toBe(value)
  expect(events).toEqual(['input', 'change'])
})

it('rejects an invalid date without announcing a change but allows clearing it', () => {
  const el = fixture('<input type="date">')
  const events = changes(el)
  expect(call(PREPARE_FILL, el, '2027-02-29')).toEqual({ error: 'value' })
  expect(events).toEqual([])
  expect(call(PREPARE_FILL, el, '')).toEqual({ done: true })
  expect(events).toEqual(['input', 'change'])
})

it('selects the whole field and compares normalized newlines without returning field contents', () => {
  const label = fixture('<label for="t">Notes</label><textarea id="t">a\nb</textarea>')
  const el = document.querySelector('textarea')!
  expect(call(PREPARE_FILL, label, 'new')).toEqual({ empty: false })
  expect([el.selectionStart, el.selectionEnd]).toEqual([0, 3])
  expect(call(CHECK_FILL, label, 'a\r\nb')).toBe('ok')
  expect(call(CHECK_FILL, label, 'new')).toBe('differs')
  el.value = ''
  expect(call(PREPARE_FILL, el, 'new')).toEqual({ empty: true })
  expect(call(CHECK_FILL, el, 'new')).toBe('empty')
  el.remove()
  expect(call(CHECK_FILL, el, 'new')).toBe('ok')
})

it('replaces a multi-selection by value or normalized label, preferring exact values', () => {
  const select = fixture(
    '<select multiple><option value="old" selected>b</option><option value="b">Blue</option><option value="g">Deep   Green</option></select>',
  ) as HTMLSelectElement
  const events = changes(select)
  expect(call(SELECT, select, ['b', 'Deep Green'])).toEqual({})
  expect([...select.options].map((o) => o.selected)).toEqual([false, true, true])
  expect(events).toEqual(['input', 'change'])
  expect(call(SELECT, select, ['Blue', 'absent'])).toEqual({ error: 'option', options: ['b', 'Blue', 'Deep Green'] })
  expect([...select.selectedOptions].map((o) => o.value)).toEqual(['b', 'g'])
  expect(events).toHaveLength(2)
})

it('preserves the old single selection if more than one value was requested', () => {
  const select = fixture('<select><option>A</option><option>B</option></select>') as HTMLSelectElement
  const events = changes(select)
  expect(call(SELECT, select, ['B', 'A'])).toEqual({ error: 'single' })
  expect(select.value).toBe('A')
  expect(events).toEqual([])
})

it('reports file multiplicity only on a connected file field', () => {
  const input = fixture('<input type="file" multiple>') as HTMLInputElement
  expect(call(IS_FILE, input)).toEqual({ multiple: true })
  input.multiple = false
  expect(call(IS_FILE, input)).toEqual({ multiple: false })
  input.type = 'text'
  expect(call(IS_FILE, input)).toEqual({ error: 'use', use: 'click' })
  input.remove()
  expect(call(IS_FILE, input)).toEqual({ error: 'detached' })
})

it('toggles native UI restrictions in an isolated window without swallowing links, wheel, or normal typing', () => {
  const frame = fixture('<iframe></iframe>') as HTMLIFrameElement
  const w = frame.contentWindow as Window & typeof globalThis
  const doc = w.document
  doc.body.innerHTML = '<select></select><input type="date"><a href="#ok">go</a><input list="cities">'
  const dropdown = doc.querySelector('select')!
  const date = doc.querySelector('input')!
  const field = doc.querySelector<HTMLInputElement>('[list]')!
  const print = vi.fn()
  w.print = print
  const exec = vi.fn(() => true)
  w.Document.prototype.execCommand = exec
  w.eval(guard(true))
  const allowed = (el: Element, type: string, key = '') =>
    el.dispatchEvent(new w.KeyboardEvent(type, { key, bubbles: true, cancelable: true }))
  expect(allowed(dropdown, 'mousedown')).toBe(false)
  expect(allowed(dropdown, 'keydown', 'ArrowDown')).toBe(false)
  expect(allowed(date, 'click')).toBe(false)
  expect(allowed(date, 'keydown', 'F4')).toBe(false)
  expect(allowed(field, 'keydown', 'a')).toBe(true)
  expect(allowed(doc.querySelector('a')!, 'click')).toBe(true)
  expect(allowed(dropdown, 'wheel')).toBe(true)
  field.focus()
  expect(field.hasAttribute('list')).toBe(false)
  field.blur()
  expect(field.getAttribute('list')).toBe('cities')
  w.print()
  expect(print).not.toHaveBeenCalled()
  expect(doc.execCommand('COPY')).toBe(false)
  expect(exec).not.toHaveBeenCalled()
  w.eval(setGuard(false))
  expect(allowed(dropdown, 'mousedown')).toBe(true)
  expect(allowed(date, 'click')).toBe(true)
  expect(doc.execCommand('cut')).toBe(true)
  w.print()
  expect(print).toHaveBeenCalledOnce()
  w.eval(setGuard(true))
  expect(allowed(date, 'click')).toBe(false)
})
