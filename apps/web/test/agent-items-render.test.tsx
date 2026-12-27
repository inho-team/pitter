import type { AgentItem } from '@pitter/protocol'
import { fireEvent, render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

const drawn: string[] = []
vi.mock('../src/agent/LazyMarkdown.js', () => ({
  Markdown: ({ text }: { text: string }) => {
    drawn.push(text)
    return <p>{text}</p>
  },
}))
const { AgentItems } = await import('../src/agent/AgentItems.js')
const { I18nProvider } = await import('../src/i18n/index.js')

test('redraws only the changed answer', () => {
  const onApprove = () => undefined
  const onAnswer = async () => 'sent' as const
  const ui = (items: AgentItem[]) => (
    <I18nProvider lang="ko">
      <AgentItems items={items} working onApprove={onApprove} onAnswer={onAnswer} />
    </I18nProvider>
  )
  const first: AgentItem = { id: 'a1', revision: 1, kind: 'assistant', text: 'Earlier answer' }
  const r = render(ui([first, { id: 'a2', revision: 1, kind: 'assistant', text: 'Wri' }]))
  drawn.length = 0
  r.rerender(ui([first, { id: 'a2', revision: 2, kind: 'assistant', text: 'Writing' }]))
  expect(drawn).toEqual(['Writing'])
})

test('the approval buttons cannot be pressed while disconnected', () => {
  const onApprove = vi.fn()
  const item: AgentItem = {
    id: 'p1',
    revision: 1,
    kind: 'approval',
    approval: { title: 'Bash', state: 'pending', options: [{ id: 'y', label: '허용', intent: 'allow' }] },
  }
  const ui = (offline: boolean) => (
    <I18nProvider lang="ko">
      <AgentItems
        items={[item]}
        working={false}
        offline={offline}
        onApprove={onApprove}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>
  )
  const r = render(ui(true))
  fireEvent.click(r.getByRole('button', { name: '허용' }))
  expect(onApprove).not.toHaveBeenCalled()
  r.rerender(ui(false))
  fireEvent.click(r.getByRole('button', { name: '허용' }))
  expect(onApprove).toHaveBeenCalledWith('p1', 1, 'y')
})

test('a gap splits adjacent tools, and omitted output is fetched only on request', async () => {
  const { ToolOutputContext } = await import('../src/agent/ToolLines.js')
  const read = vi.fn(async () => ({ text: 'lazy result' }))
  const load = vi.fn()
  const tool: AgentItem = {
    id: 'one',
    revision: 3,
    kind: 'tool',
    tool: { name: 'bash', state: 'completed', input: 'pwd', outputBytes: 11 },
  }
  const r = render(
    <I18nProvider lang="en">
      <ToolOutputContext.Provider value={read}>
        <AgentItems
          items={[tool, { ...tool, id: 'two' }]}
          gaps={[{ id: 'gap', beforeId: 'two', state: 'ready', load }]}
          working={false}
          onApprove={() => undefined}
          onAnswer={async () => 'sent'}
        />
      </ToolOutputContext.Provider>
    </I18nProvider>,
  )
  fireEvent.click(r.getByRole('button', { name: 'Messages skipped · Load more' }))
  expect(load).toHaveBeenCalledTimes(1)
  expect(read).not.toHaveBeenCalled()
  fireEvent.click(r.getAllByRole('button', { name: /pwd/ })[0]!)
  fireEvent.click(r.getByRole('button', { name: 'Show full output' }))
  expect(read).toHaveBeenCalledWith('one', 3)
  expect(await r.findByText('lazy result')).toBeTruthy()
})
