import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { McpManager } from '../src/settings/McpManager.js'
import type { McpPage } from '../src/settings/mcp-mode.js'

test('reviews full launch details and key names without showing the original paste', async () => {
  const page: McpPage = { page: 'mcp', items: [], allowed: [] }
  const fingerprint = 'a'.repeat(64)
  const command = 'bin/' + 'long-'.repeat(30) + 'node'
  const reviewed: McpPage = {
    ...page,
    preview: {
      projects: [],
      servers: [
        { name: 'local', transport: 'command', command, args: ['first argument', 'second'], env: ['KEY'], fingerprint },
        { name: 'remote', transport: 'http', url: 'https://example.org/mcp', headers: ['Authorization'], fingerprint },
      ],
    },
  }
  const submit = vi.fn(async () => reviewed)
  render(
    <I18nProvider lang="en">
      <McpManager page={page} mode={{ op: 'add' }} close={() => {}} submit={submit} />
    </I18nProvider>,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'sensitive input' } })
  fireEvent.click(screen.getByRole('button', { name: 'Review servers' }))
  expect(await screen.findByText(command)).toBeTruthy()
  expect(screen.getByText(/first argument/)).toBeTruthy()
  expect(screen.getByText('https://example.org/mcp')).toBeTruthy()
  expect(screen.getByText(/Authorization/)).toBeTruthy()
  expect(screen.getByText(/KEY/)).toBeTruthy()
  expect(screen.queryByDisplayValue('sensitive input')).toBeNull()
})
