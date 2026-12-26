// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { CHECK_FILL, FOCUS, IS_FILE, ON_DROPDOWN, PREPARE_FILL, SELECT } from '../src/in-page.js'
import { evaluate, fakeClock, invoke, keys, mouse, setup } from './action-page.js'

fakeClock()
afterEach(() => {
  document.body.replaceChildren()
})

const target = 'loc=css:#field'
const insert = 'Input.insertText'
const upload = 'DOM.setFileInputFiles'
type Invocation = { functionDeclaration: string; arguments?: { value: unknown }[] }

// The fake transport forwards the driver's actual declarations and serialized arguments into a DOM.
async function field(html: string, write?: (el: HTMLInputElement, text: string) => void) {
  document.body.innerHTML = html
  const el = document.body.firstElementChild as HTMLInputElement
  el.id = 'field'
  const rect = new DOMRect(10, 10, 50, 20)
  Object.assign(el, { getClientRects: () => [rect], getBoundingClientRect: () => rect })
  const events: string[] = []
  for (const type of ['focus', 'input', 'change']) el.addEventListener(type, () => events.push(type))
  const p = await setup({
    [evaluate]: ({ expression, contextId }: { expression: string; contextId?: number }) => {
      if (expression === ON_DROPDOWN) return { result: { value: window.eval(expression) } }
      if (!contextId) return { result: { type: 'undefined' } }
      const matches = window.eval(expression)
      expect(matches).toEqual([el])
      return { result: { objectId: 'matches' } }
    },
    'Runtime.getProperties': () => ({
      result: [
        { name: '0', value: { objectId: 'matched' } },
        { name: 'length', value: { value: 1 } },
      ],
    }),
    'DOM.describeNode': () => ({ node: { backendNodeId: 5, nodeName: el.tagName } }),
    [invoke]: ({ functionDeclaration, arguments: args }: Invocation) => {
      const fn = window.Function('return (' + functionDeclaration + ')')()
      const value = fn.apply(
        el,
        args?.map((a) => a.value),
      )
      return { result: value === el ? { objectId: 'element' } : { value } }
    },
    [insert]: ({ text }: { text: string }) => {
      expect(document.activeElement).toBe(el)
      if (write) write(el, text)
      else el.setRangeText(text)
    },
    [keys]: ({ type, key }: { type: string; key: string }) => {
      if (type === 'rawKeyDown' && key === 'Delete') el.setRangeText('')
    },
  })
  const args = (fn: string) =>
    p
      .calls(invoke)
      .filter((c) => c.functionDeclaration === fn)
      .map((c) => c.arguments)
  return { ...p, el, events, args }
}

it('focuses and replaces the old selection before checking the exact inserted text', async () => {
  const p = await field('<input value="original">')
  const text = '다음 "value"'
  const run = p.run({ do: 'fill', target, text })
  await vi.advanceTimersByTimeAsync(100)
  expect(await run).toEqual({ receipt: {}, point: { x: 35, y: 20 } })
  expect(p.el.value).toBe(text)
  expect(p.events).toEqual(['focus'])
  expect(p.args(PREPARE_FILL)).toEqual([[{ value: text }]])
  expect(p.calls(insert)).toEqual([{ text }])
  expect(p.args(CHECK_FILL)).toEqual([[{ value: text }]])
  expect(p.calls(keys)).toEqual([])
})

it('sets a date with native events without keyboard input or a redundant check', async () => {
  const p = await field('<input type="date">')
  const run = p.run({ do: 'fill', target, text: '2028-02-29' })
  await vi.advanceTimersByTimeAsync(100)
  await run
  expect(p.el.value).toBe('2028-02-29')
  expect(p.events).toEqual(['focus', 'input', 'change'])
  expect(p.calls(insert)).toEqual([])
  expect(p.args(CHECK_FILL)).toEqual([])
})

it.each([
  ['<input type="date">', 'does not accept this value'],
  ['<select></select>', 'Use select'],
  ['<input type="file">', 'Use upload'],
  ['<div></div>', 'does not take the focus'],
  ['<input readonly>', 'disabled'],
])('reports an unusable field without inserting anything into %s', async (html, message) => {
  const p = await field(html)
  const check = expect(p.run({ do: 'fill', target, text: 'bad', timeout: 300 })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining(message),
  })
  await vi.advanceTimersByTimeAsync(300)
  await check
  expect(p.calls(insert)).toEqual([])
  expect(p.calls(keys)).toEqual([])
})

it('clears a populated input with Delete and skips the key when already empty', async () => {
  const p = await field('<input value="old">')
  for (let i = 0; i < 2; i++) {
    const clear = p.run({ do: 'fill', target, text: '' })
    await vi.advanceTimersByTimeAsync(100)
    await clear
    expect(p.el.value).toBe('')
  }
  expect(p.calls(keys)).toMatchObject([
    { type: 'rawKeyDown', key: 'Delete' },
    { type: 'keyUp', key: 'Delete' },
  ])
  expect(p.calls(insert)).toEqual([])
  expect(p.args(CHECK_FILL)).toHaveLength(2)
})

it('distinguishes rejected text from a page formatter and avoids leaking a password into either receipt', async () => {
  let keep = 0
  const p = await field('<input type="password">', (el, text) => {
    el.value = text.slice(0, keep)
  })
  const fill = () => p.run({ do: 'fill', target, text: 'private-value' })
  const check = expect(fill()).rejects.toMatchObject({
    code: 'not_actionable',
    message: target + ': The text did not go in.',
  })
  await vi.advanceTimersByTimeAsync(100)
  await check
  keep = 7
  const run = fill()
  await vi.advanceTimersByTimeAsync(100)
  const result = await run
  expect(result.receipt.notes).toEqual([expect.stringContaining('differs')])
  expect(JSON.stringify(result)).not.toContain('private')
})

it('sends the entire selection as one argument and never partially applies missing options', async () => {
  const p = await field('<select multiple><option value="a">Alpha</option><option value="b">Beta</option></select>')
  const values = ['Beta', 'a']
  const run = p.run({ do: 'select', target, values })
  await vi.advanceTimersByTimeAsync(60)
  await run
  expect(p.args(SELECT)).toEqual([[{ value: values }]])
  expect([...document.querySelectorAll('option')].map((o) => o.selected)).toEqual([true, true])
  await expect(p.run({ do: 'select', target, values: ['a', 'c'] })).rejects.toMatchObject({
    code: 'not_found',
    message: expect.stringContaining('Options: Alpha, Beta'),
  })
  expect(p.events).toEqual(['focus', 'input', 'change'])
})

it('rejects several values for a single select and blocks keyboard shortcuts that open it', async () => {
  const p = await field('<select><option>A</option><option>B</option></select>')
  await expect(p.run({ do: 'select', target, values: ['A', 'B'] })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('Only one'),
  })
  for (const key of ['ArrowDown', 'ArrowUp', 'F4', 'Space']) {
    await expect(p.run({ do: 'press', target, keys: key })).rejects.toMatchObject({
      code: 'not_actionable',
      message: expect.stringContaining('Choose dropdown items with select'),
    })
  }
  expect(p.calls(keys)).toEqual([])
  expect(p.events).toEqual(['focus'])
})

it('rejects paste before focus, and sends a modifier mask for an allowed shortcut', async () => {
  const p = await field('<input>')
  await expect(p.run({ do: 'press', target, keys: 'Meta+Shift+V' })).rejects.toMatchObject({
    code: 'bad_request',
    message: expect.stringContaining('clipboard'),
  })
  expect(p.args(FOCUS)).toEqual([])
  expect(p.calls(keys)).toEqual([])
  const run = p.run({ do: 'press', target, keys: 'Meta+Shift+A' })
  await vi.advanceTimersByTimeAsync(60)
  await run
  expect(p.args(FOCUS)).toEqual([[]])
  const common = { key: 'A', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 12 }
  expect(p.calls(keys)).toEqual([
    { type: 'rawKeyDown', ...common, commands: ['selectAll'] },
    { type: 'keyUp', ...common },
  ])
})

it('sends printable text only on key down and does not query the dropdown for ordinary characters', async () => {
  const p = await field('<input>')
  const run = p.run({ do: 'press', keys: 'Shift+a' })
  await vi.advanceTimersByTimeAsync(60)
  await run
  expect(p.calls(keys)).toMatchObject([
    { type: 'keyDown', key: 'A', text: 'A' },
    { type: 'keyUp', key: 'A' },
  ])
  expect(p.calls(keys)[1]).not.toHaveProperty('text')
  expect(p.calls(evaluate).some((c) => c.expression === ON_DROPDOWN)).toBe(false)
})

it('validates file multiplicity before sending paths to the resolved backend node', async () => {
  const p = await field('<input type="file">')
  const paths = ['/fixtures/a.txt', '/fixtures/b.txt']
  await expect(p.run({ do: 'upload', target, paths })).rejects.toMatchObject({
    code: 'not_actionable',
    message: expect.stringContaining('accepts only one file'),
  })
  expect(p.calls(upload)).toEqual([])
  p.el.multiple = true
  const run = p.run({ do: 'upload', target, paths })
  await vi.advanceTimersByTimeAsync(60)
  await run
  expect(p.args(IS_FILE)).toEqual([[], []])
  expect(p.calls(upload)).toEqual([{ files: paths, backendNodeId: 5 }])
  expect(p.calls(mouse)).toEqual([])
})

it('reports a blocked file chooser once and clears the note on the next action', async () => {
  const p = await field('<button>Browse</button>')
  document.elementFromPoint = () => p.el
  const click = p.run({ do: 'click', target })
  await vi.advanceTimersByTimeAsync(35)
  p.emit('Page.fileChooserOpened', { backendNodeId: 5, mode: 'selectSingle' })
  await vi.advanceTimersByTimeAsync(60)
  expect((await click).receipt.notes).toEqual([expect.stringContaining('Use upload to add files')])
  const next = p.run({ do: 'press', keys: 'Escape' })
  await vi.advanceTimersByTimeAsync(60)
  expect((await next).receipt.notes).toBeUndefined()
  expect(p.calls(upload)).toEqual([])
})
