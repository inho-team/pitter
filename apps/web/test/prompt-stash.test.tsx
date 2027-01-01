import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { DraftTools } from '../src/agent/DraftTools.js'
import type { ComposerModel } from '../src/agent/use-composer.js'
import { I18nProvider, useI18n } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

beforeEach(() => localStorage.clear())

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  store.attachAgent('h1', 's2')
  const pane = (i: number) => (
    <I18nProvider lang="ko">
      <div style={{ width: 280 }}>
        <AgentPane store={store} tab={store.get().tabs[i] as AgentTab} active mobile />
      </div>
    </I18nProvider>
  )
  const view = render(pane(0))
  await act(async () => {})
  return { fake, store, show: (i: number) => view.rerender(pane(i)) }
}
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

test('keeps each unsent conversation in memory until its tab closes', async () => {
  const { show, store } = await setup()
  type('first')
  show(1)
  expect(field().value).toBe('')
  type('second')
  show(0)
  expect(field().value).toBe('first')
  expect(localStorage.getItem('pitter.stash.v1')).toBeNull()
  act(() => {
    store.closeTab(store.get().tabs[0]!.id)
    store.attachAgent('h1', 's1')
  })
  show(1)
  expect(field().value).toBe('')
})

test.each([
  ['sending', 'finish sending'],
  ['listening', 'voice input'],
  ['busy', 'pending request'],
  ['reply', 'cancel your reply'],
])('explains why an otherwise valid draft is blocked while %s', (reason, message) => {
  function Tools() {
    const { t } = useI18n()
    const model = {
      t,
      files: [],
      prompt: { text: 'Draft' },
      hasDraft: true,
      input: {},
      p: { busy: reason === 'busy' },
      [reason]: true,
    } as unknown as ComposerModel
    return <DraftTools model={model} />
  }
  render(
    <I18nProvider lang="en">
      <Tools />
    </I18nProvider>,
  )
  click('Draft stash')
  fireEvent.change(screen.getByLabelText('Draft name'), { target: { value: 'Example' } })
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Stash' })
  expect(save.disabled).toBe(true)
  expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')?.textContent).toContain(message)
})

test('explains how to enable saving next to the stash button', async () => {
  await setup()
  const composer = field()
  click('초안 보관함')
  const button = screen.getByRole<HTMLButtonElement>('button', { name: '보관하기' })
  const name = screen.getByLabelText('초안 이름')
  const hint = () => document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent
  expect(button.disabled).toBe(true)
  expect(hint()).toContain('글')
  fireEvent.change(name, { target: { value: '예정' } })
  expect(button.disabled).toBe(true)
  expect(hint()).toContain('파일')
  fireEvent.change(name, { target: { value: '  ' } })
  fireEvent.change(composer, { target: { value: '본문' } })
  expect(button.disabled).toBe(true)
  expect(hint()).toContain('이름')
  fireEvent.change(name, { target: { value: '새 글' } })
  expect(button.disabled).toBe(false)
  expect(button.hasAttribute('aria-describedby')).toBe(false)
  click('보관하기')
  expect(JSON.parse(localStorage.getItem('pitter.stash.v1')!)[0]).toEqual({ name: '새 글', text: '본문', files: [] })
})

test('named local drafts wrap at narrow widths and restore only text in a second conversation', async () => {
  const { fake, show } = await setup()
  const name = '긴한글이름'.repeat(14)
  type('본문')
  fireEvent.change(document.querySelector('[data-attach-input]')!, {
    target: { files: [new File(['secret'], 'a.txt')] },
  })
  click('초안 보관함')
  const empty = '보관한 메시지 초안이 없어요.'
  expect(screen.getByText(empty)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('초안 이름'), { target: { value: name } })
  click('보관하기')
  expect(field().value).toBe('')
  expect(JSON.parse(localStorage.getItem('pitter.stash.v1')!)[0]).toEqual({
    name,
    text: '본문',
    files: [{ path: 'a.txt', size: 6 }],
  })
  show(1)
  click('초안 보관함')
  expect(screen.queryByText(empty)).toBeNull()
  expect(screen.getByText(name).closest('li')?.style.overflowWrap).toBe('anywhere')
  expect(screen.getByText(/a.txt.*6 B/)).toBeTruthy()
  click('꺼내기')
  expect(field().value).toBe('본문')
  expect(screen.getByText(/다시 첨부/)).toBeTruthy()
  expect(fake.sent.filter((m) => ['agent.send', 'agent.create', 'agent.approve'].includes(m.type))).toEqual([])
})

test('refuses to overwrite an unsaved draft or corrupt local storage', async () => {
  await setup()
  localStorage.setItem('pitter.stash.v1', JSON.stringify([{ name: 'saved', text: 'earlier', files: [] }]))
  type('new draft')
  click('초안 보관함')
  click('꺼내기')
  expect(screen.getByDisplayValue('new draft')).toBeTruthy()
  click('초안 보관함')
  localStorage.setItem('pitter.stash.v1', 'broken')
  click('초안 보관함')
  expect(screen.getByRole('alert').textContent).toContain('저장 공간')
  expect(localStorage.getItem('pitter.stash.v1')).toBe('broken')
  expect(screen.getByDisplayValue('new draft')).toBeTruthy()
})

test('a full stash keeps all entries until a draft is explicitly deleted', async () => {
  await setup()
  const rows = Array.from({ length: 20 }, (_, i) => ({ name: 'draft ' + i, text: 'text', files: [] }))
  localStorage.setItem('pitter.stash.v1', JSON.stringify(rows))
  type('unsaved')
  click('초안 보관함')
  fireEvent.change(screen.getByLabelText('초안 이름'), { target: { value: 'new' } })
  const button = screen.getByRole('button', { name: '보관하기' })
  expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toContain('가득')
  click('보관하기')
  expect(screen.getByDisplayValue('unsaved')).toBeTruthy()
  expect(JSON.parse(localStorage.getItem('pitter.stash.v1')!)).toEqual(rows)
  fireEvent.click(screen.getAllByText('삭제')[0]!)
  click('보관하기')
  expect(JSON.parse(localStorage.getItem('pitter.stash.v1')!)).toEqual([
    { name: 'new', text: 'unsaved', files: [] },
    ...rows.slice(1),
  ])
})
