import type { AgentItem } from '@pitter/protocol'
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { MAX_READINGS, savedReading, saveReading } from '../src/agent/reading-position.js'
import { createPitterStore, usePitter, type AgentTab } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const ROW = 300
const VIEW = 400
let grown = 0
const scrollerOf = (el: Element) => el.closest('.transcript-viewport')?.firstElementChild as HTMLElement | null
const heightOf = (view: HTMLElement) => {
  const list = view.querySelector<HTMLElement>('[data-virtual-rows]')
  return (list ? parseFloat(list.style.height) : view.querySelectorAll('[data-message-id]').length * ROW) + grown
}

beforeEach(() => {
  grown = 0
  const tops = new WeakMap<Element, number>()
  // jsdom has no layout. Messages are 300px high in a 400px view, or sit where the virtual list puts them.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW)
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    const view = scrollerOf(this)
    return view ? heightOf(view) : 0
  })
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
    return tops.get(this) ?? 0
  })
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, value: number) {
    const top = Math.max(0, Math.min(value, this.scrollHeight - VIEW))
    if (top === (tops.get(this) ?? 0)) return
    tops.set(this, top)
    requestAnimationFrame(() => act(() => void this.dispatchEvent(new Event('scroll'))))
  })
  Element.prototype.scrollTo = function (this: Element, to?: ScrollToOptions | number) {
    if (typeof to === 'object' && to.top !== undefined) this.scrollTop = to.top
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const view = scrollerOf(this)
    if (!view || view === this) return { top: 0, bottom: VIEW } as DOMRect
    const row = this.closest<HTMLElement>('[data-index]')
    const message = this.closest('[data-message-id]')
    const index = [...view.querySelectorAll('[data-message-id]')].indexOf(message!)
    const top = (row ? parseFloat(row.style.top) : Math.max(0, index) * ROW) - view.scrollTop
    return { top, bottom: top + (message ? ROW : heightOf(view)) } as DOMRect
  })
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

const message = (i: number): AgentItem => ({ id: `m${i}`, revision: 1, kind: 'user', text: `Question ${i}` })
const messages = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => message(from + i))

function rig() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  const sessions = ['s1', 's2'].map((sessionId) => summary({ sessionId }))
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['claude'] })
  const open = async (items: AgentItem[], sessionId = 's1') => {
    store.attachAgent('h1', sessionId)
    const tab = store.get().tabs.find((t) => t.kind === 'agent' && t.sessionId === sessionId) as AgentTab
    const pane = (active: boolean) => (
      <I18nProvider lang="en">
        <div style={{ display: active ? 'flex' : 'none' }}>
          <AgentPane store={store} tab={tab} active={active} />
        </div>
      </I18nProvider>
    )
    const ui = render(pane(true))
    const view = ui.container.querySelector('.transcript-viewport')!.firstElementChild as HTMLElement
    const send = (next: AgentItem[]) =>
      act(async () => fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId, items: next, working: false }))
    await act(async () => undefined)
    await send(items)
    return {
      view,
      send,
      close: ui.unmount,
      hide: () => ui.rerender(pane(false)),
      read(top: number) {
        fireEvent.wheel(view, { deltaY: -100 })
        view.scrollTop = top
        fireEvent.scroll(view)
      },
      yOf: (id: string) => view.querySelector(`[data-message-id="${id}"]`)?.getBoundingClientRect().top,
    }
  }
  return { open, store, emit: fake.emit }
}

test('a pane drawn again shows the same message at the same height', async () => {
  const { open } = rig()
  const first = await open(messages(10, 20))
  first.read(1000)
  expect(first.yOf('m13')).toBe(-100)
  first.close()
  // Older messages arrived in between, so the same pixel position would show another message.
  const second = await open(messages(5, 20))
  expect(second.yOf('m13')).toBe(-100)
  await second.send(messages(5, 21))
  expect(second.yOf('m13')).toBe(-100)
})

test('a pane left at the bottom follows new messages again', async () => {
  const { open } = rig()
  const first = await open(messages(0, 10))
  first.read(500)
  first.close()
  const second = await open(messages(0, 10))
  second.view.scrollTop = 99999
  fireEvent.scroll(second.view)
  second.close()
  const third = await open(messages(0, 12))
  expect(third.view.scrollTop).toBe(12 * ROW - VIEW)
  await third.send(messages(0, 13))
  expect(third.view.scrollTop).toBe(13 * ROW - VIEW)
})

test('keeps the position of a pane that was hidden before it closed', async () => {
  const { open } = rig()
  const first = await open(messages(0, 10))
  first.read(700)
  first.hide()
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(0)
  first.close()
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  const second = await open(messages(0, 10))
  expect(second.view.scrollTop).toBe(700)
})

test('starts at the bottom in another chat and when the message is gone', async () => {
  const { open } = rig()
  const first = await open(messages(0, 10))
  first.read(700)
  first.close()
  const other = await open(messages(0, 10), 's2')
  expect(other.view.scrollTop).toBe(10 * ROW - VIEW)
  other.close()
  const second = await open(messages(50, 60))
  expect(second.view.scrollTop).toBe(10 * ROW - VIEW)
})

test('keeps each position when the assistant tab moves to another chat in place', async () => {
  const { store, emit } = rig()
  const bind = (sessionId: string) =>
    act(async () =>
      emit({
        v: 1,
        type: 'teams.changed',
        teams: [],
        members: [],
        assistant: { hostId: 'h1', sessionId, worktreeId: 'w1' },
      }),
    )
  const load = (sessionId: string, items: AgentItem[]) =>
    act(async () => emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId, items, working: false }))
  await bind('s1')
  store.openAssistant()
  const Pane = () => {
    const tab = usePitter(store, (s) => s.tabs.find((t) => t.kind === 'agent' && t.assistant)) as AgentTab
    return <AgentPane store={store} tab={tab} active />
  }
  const ui = render(
    <I18nProvider lang="en">
      <Pane />
    </I18nProvider>,
  )
  const view = ui.container.querySelector('.transcript-viewport')!.firstElementChild as HTMLElement
  await load('s1', messages(0, 10))
  fireEvent.wheel(view, { deltaY: -100 })
  view.scrollTop = 700
  fireEvent.scroll(view)

  await bind('s2')
  await load('s2', messages(20, 40))
  expect(ui.container.contains(view)).toBe(true)
  expect.soft(view.scrollTop).toBe(20 * ROW - VIEW)

  await bind('s1')
  await load('s1', messages(0, 10))
  expect.soft(view.scrollTop).toBe(700)
  expect(view.querySelector('[data-message-id="m2"]')!.getBoundingClientRect().top).toBe(-100)
})

test('finds a message that the virtual list has not drawn yet', async () => {
  const { open } = rig()
  const frames = () => act(() => new Promise((done) => setTimeout(done, 200)))
  const first = await open(messages(0, 300))
  await frames()
  first.read(4000)
  await frames()
  const rows = [...first.view.querySelectorAll('[data-message-id]')]
  const id = rows.find((el) => el.getBoundingClientRect().bottom > 0)!.getAttribute('data-message-id')!
  const y = first.yOf(id)!
  first.close()
  const second = await open(messages(0, 300))
  await frames()
  expect(Math.abs(second.yOf(id)! - y)).toBeLessThanOrEqual(1)
})

test('forgets the chat scrolled longest ago past the limit', () => {
  for (let i = 0; i <= MAX_READINGS; i++) saveReading(`chat ${i}`, { top: i })
  expect(savedReading('chat 0')).toBeUndefined()
  expect(savedReading('chat 1')?.top).toBe(1)
  expect(savedReading(`chat ${MAX_READINGS}`)?.top).toBe(MAX_READINGS)
})
