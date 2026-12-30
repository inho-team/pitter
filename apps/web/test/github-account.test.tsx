import { render, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { reportClient } from '@pitter/protocol'
import { ReportSource } from '../src/errors/BugReport.js'
import { ErrorLog } from '../src/errors/recovery.js'
import { GitHubAccount } from '../src/settings/GitHubAccount.js'

const profile = {
  available: true,
  connected: true,
  canManage: true,
  canReport: true,
  needsReauth: false,
  temporary: false,
  login: 'example',
  avatarUrl: 'https://avatars.githubusercontent.com/u/45',
}
test('the in-app report sends exactly the visible masked preview after consent and publication', async () => {
  const request = vi.fn(async (path: string, _method: string, _body?: unknown) =>
    path === '/api/v1/reports'
      ? { issueNumber: 7, issueUrl: 'https://github.com/inho-team/pitter-releases/issues/7' }
      : profile,
  )
  render(
    <ReportSource.Provider value={{ reports: reportClient(request), hosts: () => [], tab: () => undefined }}>
      <ErrorLog />
    </ReportSource.Provider>,
  )
  fireEvent.click(screen.getByText('Report a bug'))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Problem' } })
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Me me@example.com @other' } })
  fireEvent.click(screen.getByText('Preview'))
  expect(request).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  const submit = await screen.findByText('Publish issue now')
  expect(request).toHaveBeenCalledTimes(1)
  const body = screen.getByText(/Reported via @example/).textContent
  expect(body).not.toContain('me@example.com')
  expect(body).toContain('@\u200bother')
  fireEvent.click(submit)
  expect(await screen.findByText(/Open issue #7/)).toBeTruthy()
  expect(request).toHaveBeenLastCalledWith('/api/v1/reports', 'POST', {
    body,
    title: 'Problem',
    login: 'example',
    consent: true,
  })
})
test('disconnect removes the GitHub name and avatar', async () => {
  let connected = true
  const client = reportClient(async (_path, method) => {
    if (method === 'DELETE') connected = false
    return connected ? profile : { ...profile, connected: false, login: undefined, avatarUrl: undefined }
  })
  render(<GitHubAccount client={client} />)
  await screen.findByText('@example')
  expect(document.querySelector('img')).toBeTruthy()
  fireEvent.click(screen.getByText('Disconnect GitHub'))
  await waitFor(() => expect(screen.queryByText('@example')).toBeNull())
  expect(document.querySelector('img')).toBeNull()
})
