import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { executionApi } from '../src/api/client/execution.js'
import { connectedHost, fakeClient } from './fake-client.js'

test('첫 화면에서 폰 접속을 열고 유일한 담당자와 워크트리 없이 채널을 만든다', async () => {
  const { client } = fakeClient({ hosts: [connectedHost()] })
  const request = async <T,>() => ({ projects: [], grants: [] }) as T
  client.remote.execution = executionApi({ call: request, admin: request })
  const status = async () => ({ peers: [], conflicts: [] })
  client.remote.peers = {
    status,
    join: status,
    group: status,
    remove: status,
    invite: async () => {
      throw Error()
    },
  }
  await client.teams.createMember({ name: 'Pitter', engine: 'codex' })
  const store = createPitterStore(client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  const heading = await screen.findByText('무엇부터 할까요?')
  const start = within(heading.parentElement!)
  expect(start.queryByRole('button', { name: '이 컴퓨터 연결' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '기기 추가' }))
  const connections = within(await screen.findByRole('dialog', { name: '기기 추가' }))
  expect(await connections.findByText('원격 실행')).toBeTruthy()
  expect(connections.getByText('컴퓨터 동기화')).toBeTruthy()
  fireEvent.click(connections.getByRole('button', { name: '닫기' }))
  fireEvent.click(start.getByRole('button', { name: '폰 접속' }))
  const phone = await screen.findByRole('dialog', { name: '폰 접속' })
  fireEvent.click(within(phone).getByRole('button', { name: '닫기' }))
  fireEvent.click(start.getByRole('button', { name: '채널 만들기' }))
  const dialog = within(screen.getByRole('dialog', { name: '채널 만들기' }))
  const save = dialog.getByRole('button', { name: '저장' })
  expect(save.hasAttribute('disabled')).toBe(true)
  const member = dialog.getByRole('checkbox', { name: /Pitter/ }) as HTMLInputElement
  expect(member.checked).toBe(true)
  expect(dialog.getByRole('button', { name: /^Pitter.*담당자$/ })).toBeTruthy()
  fireEvent.change(dialog.getByLabelText('채널 이름'), { target: { value: '검수' } })
  expect(save.hasAttribute('disabled')).toBe(false)
  fireEvent.click(member)
  expect(save.hasAttribute('disabled')).toBe(true)
  // Removing a selected Bot moves it back into the available list.
  const available = dialog.getByRole('checkbox', { name: 'Pitter' })
  expect(available).toHaveProperty('checked', false)
  fireEvent.click(available)
  expect(save.hasAttribute('disabled')).toBe(false)
  fireEvent.click(save)
  expect(await screen.findByRole('button', { name: '# 검수' })).toBeTruthy()
  expect(heading.isConnected).toBe(false)
})
