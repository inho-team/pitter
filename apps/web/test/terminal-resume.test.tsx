import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ExitCard } from '../src/terminal/ExitCard.js'
import { fakeClient, connectedHost } from './fake-client.js'

async function card(lost: boolean, available: boolean) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const pane = { hostId: 'h1', terminalId: 'krill:old', title: 'sh', worktreeId: 'w' }
  store.attachTerminal('h1', pane.terminalId, pane.title, 'w')
  const shell = vi.spyOn(store, 'createTerminal').mockResolvedValue('plain')
  render(
    <I18nProvider lang="ko">
      <ExitCard store={store} pane={pane} lost={lost} />
    </I18nProvider>,
  )
  const requests = () => fake.sent.filter((m) => m.type === 'terminal.resume')
  expect(requests().map((m) => m.action)).toEqual(['check'])
  await act(async () => fake.emit({ v: 1, type: 'terminal.resumeResult', reqId: requests()[0]!.reqId, available }))
  expect(requests()).toHaveLength(1)
  expect(shell).not.toHaveBeenCalled()
  return { fake, store, requests, shell }
}
test.each([true, false])('resume requires a click and replaces the ended pane (lost=%s)', async (lost) => {
  const { fake, store, requests, shell } = await card(lost, true)
  expect(screen.getByRole('button', { name: '다시 시작' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '이어서 다시 시작' }))
  expect(requests().map((m) => m.action)).toEqual(['check', 'start'])
  expect(requests()[1]).not.toHaveProperty('command')
  await act(async () =>
    fake.emit({
      v: 1,
      type: 'terminal.resumeResult',
      reqId: requests()[1]!.reqId,
      available: true,
      made: { terminalId: 'krill:new', worktreeId: 'w' },
    }),
  )
  expect(store.get().tabs[0]).toMatchObject({ panes: [{ terminalId: 'krill:new', worktreeId: 'w' }] })
  expect(shell).not.toHaveBeenCalled()
})
test.each([true, false])('ordinary restart only opens a shell (available=%s)', async (available) => {
  const { requests, shell } = await card(false, available)
  expect(!!screen.queryByRole('button', { name: '이어서 다시 시작' })).toBe(available)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '다시 시작' }))
  })
  expect(requests()).toHaveLength(1)
  expect(shell).toHaveBeenCalledTimes(1)
})
