import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { executionApi } from '../src/api/client/execution.js'
import { ExecutionPanel } from '../src/chrome/ExecutionPanel.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const project = { hostId: 'local', worktreeId: 'tree', project: 'Notes' }
const grant = { ...project, id: 'link', role: 'caller', name: 'Studio', capabilities: ['terminal', 'chat'] }
const invite = { address: 'https://studio.example.ts.net', code: 'test', id: 'invite' }
const root = '/api/v1/execution'
const button = (name: string) => screen.findByRole('button', { name })
function mount(
  grants: (typeof grant)[],
  execute: (body: Record<string, unknown>) => unknown = () => ({ open: false }),
) {
  const calls = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === root) return { projects: [project], grants }
    if (path.endsWith('/command')) return execute(JSON.parse(String(init?.body)))
    if (path.endsWith('/invite')) return { invite, expiresAt: Date.now() + 300000 }
    if (path.endsWith('/join')) return grant
    return { ok: true }
  })
  const request = async <T,>(path: string, init?: RequestInit) => (await calls(path, init)) as T
  const api = executionApi({ call: request, admin: request })
  render(<ExecutionPanel api={api} canInvite />)
  return calls
}
test('invitation requires explicit project and access selection and warns about account permissions', async () => {
  const calls = mount([])
  const create = await button('Invite computer')
  expect(create.hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'tree' } })
  fireEvent.click(screen.getByLabelText('Terminal'))
  expect(screen.getByText(/outside the project/)).toBeTruthy()
  fireEvent.click(create)
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  fireEvent.click(await button('Copy invitation'))
  await screen.findByText('Invitation copied. Paste it on the other computer.')
  expect(writeText).toHaveBeenCalledExactlyOnceWith(JSON.stringify(invite))
  expect(screen.queryByDisplayValue(JSON.stringify(invite))).toBeNull()
  expect(calls).toHaveBeenCalledWith(root + '/invite', {
    method: 'POST',
    body: JSON.stringify({ hostId: 'local', worktreeId: 'tree', capabilities: ['terminal'] }),
  })
})
test('joining previews a trusted address and forwards only invitation fields', async () => {
  const calls = mount([])
  const input = await screen.findByLabelText('Paste execution invitation')
  fireEvent.change(input, { target: { value: JSON.stringify({ ...invite, address: 'https://untrusted.test' }) } })
  expect((await button('Connect computer')).hasAttribute('disabled')).toBe(true)
  fireEvent.change(input, { target: { value: JSON.stringify({ ...invite, extra: 'ignored' }) } })
  expect(screen.getByText(/studio.example.ts.net/)).toBeTruthy()
  fireEvent.click(await button('Connect computer'))
  await button('Show terminal')
  expect(calls).toHaveBeenCalledWith(root + '/join', { method: 'POST', body: JSON.stringify(invite) })
})
test.each(['caller', 'listener'])('a %s can revoke, but only callers can issue granted commands', async (role) => {
  const calls = mount([{ ...grant, role, capabilities: ['terminal'] }])
  const revoke = await button('Revoke access')
  expect(!!screen.queryByText('Show terminal')).toBe(role === 'caller')
  expect(screen.queryByText('Show chat')).toBeNull()
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(revoke)
  expect(calls).toHaveBeenCalledTimes(1)
  fireEvent.click(revoke)
  await waitFor(() => expect(screen.queryByText('Revoke access')).toBeNull())
  expect(calls).toHaveBeenCalledWith(root + '/link', { method: 'DELETE' })
})
test('terminal reconnect reads a snapshot without replaying failed input', async () => {
  const commands: Record<string, unknown>[] = []
  mount([grant], (body) => {
    commands.push(body)
    if (body.op === 'terminal.input') throw new Error('private failure')
    return { open: commands.length > 1, output: '\x1b[31mready\x1b[0m' }
  })
  fireEvent.click(await button('Show terminal'))
  fireEvent.click(await button('Open terminal'))
  fireEvent.change(await screen.findByLabelText('Command'), { target: { value: 'pwd' } })
  fireEvent.click(await button('Run command'))
  fireEvent.click(await button('Reconnect'))
  await screen.findByText('ready')
  expect(screen.queryByText('private failure')).toBeNull()
  expect(commands).toEqual([
    { op: 'terminal.read' },
    { op: 'terminal.open', requestId: expect.any(String), cols: 80, rows: 24 },
    { op: 'terminal.input', requestId: expect.any(String), data: 'pwd\r' },
    { op: 'terminal.read' },
  ])
  expect(commands[1]?.requestId).not.toBe(commands[2]?.requestId)
})
test('chat shows the requested operation and only one-time choices', async () => {
  const execute = vi.fn(() => ({
    open: true,
    working: true,
    items: [
      {
        kind: 'approval',
        id: 'a',
        revision: 3,
        approval: {
          title: 'Read file',
          detail: 'notes.md',
          state: 'pending',
          options: [
            { id: 'once', intent: 'allow_once', label: 'Allow once' },
            { id: 'all', intent: 'allow_always', label: 'Always allow' },
          ],
        },
      },
    ],
  }))
  mount([grant], execute)
  fireEvent.click(await button('Show chat'))
  await screen.findByText('Read file')
  expect(screen.getByText('notes.md')).toBeTruthy()
  expect(screen.queryByText('Always allow')).toBeNull()
  fireEvent.click(await button('Allow once'))
  expect(execute).toHaveBeenLastCalledWith({
    op: 'chat.approve',
    itemId: 'a',
    revision: 3,
    optionId: 'once',
    requestId: expect.any(String),
  })
})
test('chat starts with the chosen agent, continues and stops without resending the first message', async () => {
  const commands: Record<string, unknown>[] = []
  mount([grant], (body) => {
    commands.push(body)
    return {
      open: body.op !== 'chat.read' && body.op !== 'chat.stop',
      working: false,
      items: [{ id: 'reply', kind: 'assistant', text: 'Ready' }],
    }
  })
  fireEvent.click(await button('Show chat'))
  fireEvent.change(await screen.findByLabelText('Agent'), { target: { value: 'antigravity' } })
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'First' } })
  fireEvent.click(await button('Start chat'))
  await screen.findByText('Ready')
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Next' } })
  fireEvent.click(await button('Send'))
  const stop = await button('Stop chat')
  await waitFor(() => expect(stop.hasAttribute('disabled')).toBe(false))
  fireEvent.click(stop)
  await button('Start chat')
  expect(commands).toEqual([
    { op: 'chat.read' },
    { op: 'chat.start', agent: 'antigravity', text: 'First', requestId: expect.any(String) },
    { op: 'chat.send', text: 'Next', requestId: expect.any(String) },
    { op: 'chat.stop', requestId: expect.any(String) },
  ])
})

test('closing a session view stops polling, and a failed read waits for manual reconnect', async () => {
  const read = vi.fn().mockResolvedValueOnce({ open: false }).mockRejectedValue(new Error('sensitive'))
  mount([grant], read)
  const terminal = await button('Show terminal')
  vi.useFakeTimers()
  await act(async () => fireEvent.click(terminal))
  expect(screen.getByText('Open terminal')).toBeTruthy()
  fireEvent.click(screen.getByText('Hide session'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3500)
  })
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => fireEvent.click(screen.getByText('Show terminal')))
  expect(screen.getByText('Reconnect')).toBeTruthy()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3500)
  })
  expect(read).toHaveBeenCalledTimes(2)
})

test('sharing ports alone never grants shell or chat access', async () => {
  const calls = mount([])
  const create = await button('Invite computer')
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'tree' } })
  const input = screen.getByLabelText('Shared ports')
  for (const value of ['0', '3000,3000', '3000,', '65536']) {
    fireEvent.change(input, { target: { value } })
    expect(create.hasAttribute('disabled')).toBe(true)
  }
  fireEvent.change(input, { target: { value: '3000, 8080' } })
  fireEvent.click(create)
  await button('Copy invitation')
  expect(calls).toHaveBeenCalledWith(root + '/invite', {
    method: 'POST',
    body: JSON.stringify({ hostId: 'local', worktreeId: 'tree', capabilities: [], ports: [3000, 8080] }),
  })
})
