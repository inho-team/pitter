import type { AgentItem } from '@pitter/protocol'
import { act, fireEvent, render, type RenderResult } from '@testing-library/react'
import { useMemo, useRef, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { DisclosureScope, MAX_OPEN, useDisclosure } from '../src/agent/disclosures.js'
import { TranscriptContext, type Navigation } from '../src/agent/VirtualRows.js'
import { I18nProvider } from '../src/i18n/index.js'

beforeEach(() => {
  // jsdom has no layout. Every row is 20px high inside a 400px view.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const tool = (id: string, input = id): AgentItem => ({
  id,
  revision: 1,
  kind: 'tool',
  tool: { name: 'Bash', input, state: 'completed', output: `output of ${id}` },
})
const say = (id: string): AgentItem => ({ id, revision: 1, kind: 'assistant', text: id })
const thought = (id: string): AgentItem => ({ id, revision: 1, kind: 'reasoning', text: `thinking ${id}` })
const long = (...first: AgentItem[]) => [...first, ...Array.from({ length: 200 }, (_, i) => say(`a${i}`))]

function View({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const navigation = useRef<Navigation | null>(null)
  const viewport = useMemo(() => ({ scroller, navigation, settle: () => undefined }), [])
  return (
    <div ref={scroller} data-testid="view">
      <TranscriptContext.Provider value={viewport}>{children}</TranscriptContext.Provider>
    </div>
  )
}
const chat = (id: string, items: AgentItem[], more: { newAt?: string } = {}) => (
  <I18nProvider lang="en">
    <View>
      <AgentItems
        items={items}
        visuals={{ chat: id }}
        working={false}
        onApprove={() => undefined}
        onAnswer={async () => 'sent'}
        {...more}
      />
    </View>
  </I18nProvider>
)
/** The list measures its scroller, so the scroller has to be on the page before a long chat arrives. */
function show(id: string, items: AgentItem[]) {
  const ui = render(chat(id, []))
  ui.rerender(chat(id, items))
  return ui
}
const frame = () => act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))))
async function scrollTo(ui: RenderResult, top: number) {
  const view = ui.getByTestId('view')
  view.scrollTop = top
  fireEvent.scroll(view)
  await frame()
}
const press = (ui: RenderResult, name: RegExp) => fireEvent.click(ui.getByRole('button', { name }))

test('an open tool and thought are open again after leaving the virtual list', async () => {
  const items = long(tool('t1'), say('x'), thought('r1'))
  const first = show('leave', items)
  press(first, /t1/)
  press(first, /Thought/)
  first.unmount()
  // Rows drawn by a new list were never clicked there, so nothing holds them in it.
  const ui = show('leave', items)
  expect(ui.getByText('output of t1')).toBeTruthy()
  await scrollTo(ui, 5000)
  expect(ui.queryByRole('button', { name: /t1/ })).toBeNull()
  await scrollTo(ui, 0)
  expect(ui.getByText('output of t1')).toBeTruthy()
  expect(ui.getByRole('button', { name: /Thought/ }).getAttribute('aria-expanded')).toBe('true')
})

test('a tool closed by the reader stays closed after leaving the virtual list', async () => {
  const ui = show('closed', long(tool('t1')))
  press(ui, /t1/)
  press(ui, /t1/)
  await frame()
  await scrollTo(ui, 5000)
  await scrollTo(ui, 0)
  expect(ui.getByRole('button', { name: /t1/ }).getAttribute('aria-expanded')).toBe('false')
})

test('an open tool stays open when a new message mark appears above it', () => {
  const ui = show('mark', [tool('t1')])
  press(ui, /t1/)
  ui.rerender(chat('mark', [tool('t1')], { newAt: 't1' }))
  expect(ui.getByText('output of t1')).toBeTruthy()
})

test('an open tool stays open when the chat grows into a virtual list', () => {
  const ui = show('grow', [tool('t1'), say('x')])
  press(ui, /t1/)
  ui.rerender(chat('grow', long(tool('t1'), say('x'))))
  expect(ui.getByText('output of t1')).toBeTruthy()
})

test('a group and the tool inside it are remembered separately', () => {
  const items = [tool('t1'), tool('t2')]
  const first = show('group', items)
  press(first, /2/)
  expect(first.getByRole('button', { name: /t1/ }).getAttribute('aria-expanded')).toBe('false')
  press(first, /t1/)
  first.unmount()
  const ui = show('group', items)
  expect(ui.getByText('output of t1')).toBeTruthy()
  expect(ui.queryByText('output of t2')).toBeNull()
})

test('an open tool stays in view when a second tool joins it in a group', () => {
  const ui = show('join', [tool('t1')])
  press(ui, /t1/)
  ui.rerender(chat('join', [tool('t1'), tool('t2')]))
  expect(ui.getByText('output of t1')).toBeTruthy()
  // Closing the tool leaves the group open, and the group still closes as a whole.
  press(ui, /t1/)
  expect(ui.getByRole('button', { name: /t2/ })).toBeTruthy()
  press(ui, /2 tool calls/)
  expect(ui.queryByRole('button', { name: /t2/ })).toBeNull()
})

test('an open thought stays in view when tools around it become a group', () => {
  const ui = show('around', [tool('t1'), thought('r1')])
  press(ui, /Thought/)
  ui.rerender(chat('around', [tool('t1'), thought('r1'), tool('t2')]))
  expect(ui.getByRole('button', { name: /Thought/ }).getAttribute('aria-expanded')).toBe('true')
})

test('an open group stays open when older history adds tools to its start', () => {
  const ui = show('older', [tool('t2'), tool('t3')])
  press(ui, /2 tool calls/)
  ui.rerender(chat('older', [tool('t1'), tool('t2'), tool('t3')]))
  expect(ui.getByRole('button', { name: /t3/ })).toBeTruthy()
  press(ui, /3 tool calls/)
  expect(ui.queryByRole('button', { name: /t3/ })).toBeNull()
})

test('a closed tool does not open the group it joins', () => {
  const ui = show('joined closed', [tool('t1')])
  press(ui, /t1/)
  press(ui, /t1/)
  ui.rerender(chat('joined closed', [tool('t1'), tool('t2')]))
  expect(ui.queryByRole('button', { name: /t1/ })).toBeNull()
})

test('the same item in another chat or pane keeps its own state', () => {
  const one = show('pane-1', [tool('t1')])
  const two = show('pane-2', [tool('t1')])
  fireEvent.click(one.container.querySelector('.tool-line')!)
  expect(one.container.querySelector('.tool-detail')).toBeTruthy()
  expect(two.container.querySelector('.tool-detail')).toBeNull()
  // A pane that moves on to another chat does not carry the open line with it.
  one.rerender(chat('pane-3', [tool('t1')]))
  expect(one.container.querySelector('.tool-detail')).toBeNull()
})

test('forgets the line opened longest ago past the limit', () => {
  const Line = ({ id }: { id: string }) => {
    const [open, toggle] = useDisclosure(id, 'tool', true)
    return <button aria-expanded={open} data-testid={id} onClick={toggle} />
  }
  const ids = Array.from({ length: MAX_OPEN + 1 }, (_, i) => `n${i}`)
  const ui = render(
    <DisclosureScope.Provider value="limit">
      {ids.map((id) => (
        <Line key={id} id={id} />
      ))}
    </DisclosureScope.Provider>,
  )
  for (const id of ids) fireEvent.click(ui.getByTestId(id))
  expect(ui.container.querySelectorAll('[aria-expanded=true]')).toHaveLength(MAX_OPEN)
  expect(ui.getByTestId('n0').getAttribute('aria-expanded')).toBe('false')
})
