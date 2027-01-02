import { expect, test, vi } from 'vitest'
import { chatDiff, patchPreview, type AgentItem } from '@pitter/protocol'
import { AgentItems } from '../src/agent/AgentItems.js'
import { ChatFileScope } from '../src/agent/ChatFiles.js'
import { TurnActivity } from '../src/agent/TurnActivity.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fireEvent, render } from '@testing-library/react'

const path = 'src/index.ts'

test('distinguishes headers from changed content and follows both sides of each hunk', () => {
  const text = '--- a/file\n+++ b/file\n@@ -4,2 +8,2 @@ title\n same\n--- old\n+++ new\n@@ -20 +30 @@\n-x\n+y'
  const item = { id: 'one', kind: 'diff', revision: 1, text } as const
  expect(chatDiff(item)).toMatchObject({ added: 2, removed: 2, created: false, deleted: false })
  expect(patchPreview(text, false).lines).toEqual([
    { text: '--- a/file', tone: 'meta' },
    { text: '+++ b/file', tone: 'meta' },
    { text: '@@ -4,2 +8,2 @@ title', tone: 'hunk' },
    { text: ' same', tone: 'context', old: 4, next: 8 },
    { text: '--- old', tone: 'remove', old: 5 },
    { text: '+++ new', tone: 'add', next: 9 },
    { text: '@@ -20 +30 @@', tone: 'hunk' },
    { text: '-x', tone: 'remove', old: 20 },
    { text: '+y', tone: 'add', next: 30 },
  ])
  expect(chatDiff({ ...item, text: '--- /dev/null\n+++ b/file\n+new' }).created).toBe(true)
  expect(chatDiff({ ...item, text: '@@ -1 +0,0 @@\n-gone' }).deleted).toBe(true)
  expect(patchPreview('+new', false).lines).toEqual([{ text: '+new', tone: 'add' }])
  expect(patchPreview('x'.repeat(40000), false).more).toBe(true)
})
const patch = '@@ -1 +1 @@\n-before\n+after'

function chat(text: string) {
  const select = vi.fn()
  const scope = { select, invalidate: vi.fn(), exists: async () => true, plugin: undefined }
  const item: AgentItem = { id: 'd', revision: 1, kind: 'diff', label: path, text }
  const view = render(
    <I18nProvider lang="en">
      <ChatFileScope.Provider value={scope}>
        <AgentItems items={[item]} working={false} onApprove={vi.fn()} onAnswer={vi.fn()} />
      </ChatFileScope.Provider>
    </I18nProvider>,
  )
  return { ...view, select }
}

test('opens the file separately and mounts the patch only while expanded', async () => {
  const r = chat(patch)
  expect(r.getByText('+1')).toBeTruthy()
  expect(r.getByText('−1')).toBeTruthy()
  fireEvent.keyDown(await r.findByRole('link', { name: path }), { key: 'Enter' })
  expect(r.select).toHaveBeenCalledWith(expect.objectContaining({ target: { path } }), false)
  const toggle = r.getByRole('button', { expanded: false })
  expect(r.queryByText('+after')).toBeNull()
  fireEvent.click(toggle)
  expect(r.getByText('+after').closest('[data-scroll-x]')).toBeTruthy()
  expect(r.getByText('-before')).toBeTruthy()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(toggle)
  expect(r.queryByText('+after')).toBeNull()
})

test('copies the original patch and reports both outcomes, but displays clean text', async () => {
  const raw = '\x1b[32m+after\x1b[0m\x07\r\n'
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error())
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    const r = chat(raw)
    const copy = r.getByRole('button', { name: /Copy/ })
    fireEvent.click(copy)
    expect(await r.findByText('Copied')).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(raw)
    fireEvent.click(copy)
    expect(await r.findByText("Couldn't copy")).toBeTruthy()
    fireEvent.click(r.getByRole('button', { expanded: false }))
    expect(r.getByText('+after').textContent).toBe('+after')
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test('omits controls for empty patches and bounds large previews', () => {
  const empty = chat('')
  expect(empty.queryByRole('button')).toBeNull()
  empty.unmount()
  const r = chat('+line\n'.repeat(500) + '+last')
  fireEvent.click(r.getByRole('button', { expanded: false }))
  expect(r.queryByText('+last')).toBeNull()
  fireEvent.click(r.getByRole('button', { name: /Show full/ }))
  expect(r.getByText('+last')).toBeTruthy()
})

test('turn summaries retain totals and use the same lazy patch view', () => {
  const file = { path, added: 4, removed: 2, deleted: false, partial: true, patches: [patch] }
  const r = render(
    <I18nProvider lang="en">
      <TurnActivity summary={{ files: new Map([[path, file]]), opened: new Map() }} pr={undefined} />
    </I18nProvider>,
  )
  expect(r.getByText('Partial diff')).toBeTruthy()
  expect(r.queryByText(path)).toBeNull()
  fireEvent.click(r.getByRole('button', { name: /^Files changed: 1/ }))
  expect(r.getAllByText('+4')).toHaveLength(2)
  expect(r.queryByText('+after')).toBeNull()
  fireEvent.click(r.getByText(path))
  expect(r.getByText('+after').closest('[data-scroll-x]')).toBeTruthy()
})
