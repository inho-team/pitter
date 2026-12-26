// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import {
  button,
  click,
  content,
  input,
  openTerminal,
  pending,
  render,
  route,
  router,
  select,
  type,
  findButton,
} from './native'
import { RequestFailed } from '../src/connection/api'
import { ServerOpening } from '../src/state/connections'
import { unlock } from '../src/state/admin'

let ConnectionPage, ConnectServer, state, phase
const api = { open: vi.fn(), answer: vi.fn(), trust: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }
const remote = { open: vi.fn() }
const settle = vi.fn()
const reload = vi.fn()
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ phase }) }))
vi.mock('../src/ui/use-connections', () => ({ useConnections: () => state, useConnectionsApi: () => api }))
vi.mock('../src/ui/use-server-files', () => ({ filesGate: { settle }, useRemoteFiles: () => remote }))

const server = {
  id: 'dev',
  name: 'Development',
  kind: 'ssh',
  user: 'devuser',
  port: 22,
  host: 'dev.invalid',
  auth: 'password',
  production: false,
  saved: { password: true, passphrase: false, privateKey: false },
}
const terminal = { connectionId: 'dev', hostId: 'ssh:dev', terminalId: 'ssh:t' }
const opened = { state: 'opened', terminal }
const challenge = {
  state: 'prompt',
  prompt: {
    kind: 'server',
    connectionId: 'dev',
    attempt: 'challenge',
    prompts: [
      { prompt: 'User', echo: true },
      { prompt: 'Code', echo: false },
    ],
  },
}
beforeEach(async () => {
  ;({ default: ConnectionPage } = await import('../app/connection'))
  ;({ default: ConnectServer } = await import('../app/connect-server'))
  phase = { kind: 'connected' }
  state = { data: { connections: [server], terminals: [] }, reload }
  route.params = { id: 'dev' }
  unlock.put({ token: 'admin', expiresAt: Date.now() + 60000 })
  api.open.mockResolvedValue(opened)
  api.answer.mockResolvedValue(opened)
  remote.open.mockResolvedValue({ state: 'files', home: '/home/dev' })
})
test('opening starts only one shell and leaves the opening on unmount', async () => {
  const start = vi.spyOn(ServerOpening.prototype, 'start')
  const leave = vi.spyOn(ServerOpening.prototype, 'leave')
  const response = pending()
  api.open.mockReturnValueOnce(response.promise)
  await render(<ConnectServer />)
  await render(<ConnectServer />)
  expect(content()).toContain('ssh.connecting')
  expect(start).toHaveBeenCalledOnce()
  expect(api.open).toHaveBeenCalledExactlyOnceWith('dev', { cols: 80, rows: 24 }, 'admin')
  await act(async () => response.resolve(opened))
  expect(router.back).toHaveBeenCalledOnce()
  expect(router.back).toHaveBeenCalledBefore(openTerminal)
  expect(openTerminal).toHaveBeenCalledExactlyOnceWith('ssh:dev', 'ssh:t')
  expect(router.replace).not.toHaveBeenCalled()
  await render(null)
  expect(leave).toHaveBeenCalledOnce()
  expect(settle).toHaveBeenCalledExactlyOnceWith('dev')
})
test('reopening an ended terminal replaces its route after backing out of the sheet', async () => {
  route.params.again = '1'
  await render(<ConnectServer />)
  expect(router.back).toHaveBeenCalledBefore(router.replace)
  expect(router.replace).toHaveBeenCalledExactlyOnceWith({
    pathname: '/terminal/[host]/[id]',
    params: { host: 'ssh:dev', id: 'ssh:t' },
  })
  expect(openTerminal).not.toHaveBeenCalled()
})
test('file mode returns the remote home to the waiting screen without starting a shell', async () => {
  route.params.files = '1'
  await render(<ConnectServer />)
  expect(remote.open).toHaveBeenCalledExactlyOnceWith('dev')
  expect(api.open).not.toHaveBeenCalled()
  expect(router.back).toHaveBeenCalledBefore(settle)
  expect(settle).toHaveBeenCalledExactlyOnceWith('dev', '/home/dev')
  expect(openTerminal).not.toHaveBeenCalled()
  await render(null)
  expect(settle).toHaveBeenLastCalledWith('dev')
})
test('closing while remote files open settles without a path and ignores late success', async () => {
  const result = pending()
  route.params.files = '1'
  remote.open.mockReturnValueOnce(result.promise)
  await render(<ConnectServer />)
  await click('settings.cancel')
  await render(null)
  await act(async () => result.resolve({ state: 'files', home: '/late' }))
  expect(router.back).toHaveBeenCalledOnce()
  expect(settle).toHaveBeenCalledExactlyOnceWith('dev')
})
test('a changed fingerprint shows both keys and requires explicit trust before reopening', async () => {
  const seen = { algorithm: 'ssh-ed25519', fingerprint: 'SHA256:new' }
  const previous = { ...seen, fingerprint: 'SHA256:old' }
  api.open.mockResolvedValueOnce({
    state: 'host_key',
    question: { kind: 'changed', connectionId: 'dev', previous, seen },
  })
  await render(<ConnectServer />)
  expect(content()).toContain('ssh.key.changedBody')
  expect(content()).toContain('devuser@dev.invalid')
  expect(content()).toContain(previous.fingerprint)
  expect(content()).toContain(seen.fingerprint)
  expect(api.trust).not.toHaveBeenCalled()
  expect(document.querySelector('button').textContent).toBe('settings.cancel')
  await click('ssh.key.replace')
  expect(api.trust).toHaveBeenCalledExactlyOnceWith('dev', seen, 'admin')
  expect(api.open).toHaveBeenCalledTimes(2)
  expect(openTerminal).toHaveBeenCalledOnce()
})
test('server prompts respect echo and submit ordered untrimmed answers to the current attempt', async () => {
  api.open.mockResolvedValueOnce(challenge)
  await render(<ConnectServer />)
  expect(input('User').type).toBe('text')
  expect(input('Code').type).toBe('password')
  await type('Code', ' 007 ')
  await type('User', 'dev')
  await click('ssh.prompt.send')
  expect(api.answer).toHaveBeenCalledExactlyOnceWith({ attempt: 'challenge', answers: ['dev', ' 007 '] }, 'admin')
  expect(openTerminal).toHaveBeenCalledOnce()
  await render(null)
  expect(api.answer).toHaveBeenCalledOnce()
})
test.each(['before', 'after'])('closing %s a prompt arrives cancels the pending attempt once', async (timing) => {
  const result = pending()
  api.open.mockReturnValueOnce(result.promise)
  await render(<ConnectServer />)
  if (timing === 'after') await act(async () => result.resolve(challenge))
  await render(null)
  if (timing === 'before') await act(async () => result.resolve(challenge))
  expect(api.answer).toHaveBeenCalledExactlyOnceWith({ attempt: 'challenge', answers: null })
  expect(openTerminal).not.toHaveBeenCalled()
})
test('expired challenge retries from a fresh opening without resending the old code', async () => {
  api.open.mockResolvedValueOnce(challenge)
  api.answer.mockRejectedValueOnce(new RequestFailed('refused', 'gone', 'not_found'))
  await render(<ConnectServer />)
  await type('Code', '0000')
  await click('ssh.prompt.send')
  expect(content()).toContain('ssh.expired')
  expect(document.querySelector('input')).toBeNull()
  await click('ssh.again')
  expect(api.answer).toHaveBeenCalledOnce()
  expect(api.open).toHaveBeenCalledTimes(2)
  expect(openTerminal).toHaveBeenCalledOnce()
})
test('a failed jump host opens the corresponding edit form instead of the destination', async () => {
  api.open.mockResolvedValueOnce({ state: 'failed', connectionId: 'jump', failure: 'auth' })
  await render(<ConnectServer />)
  await click('ssh.edit')
  expect(router.back).toHaveBeenCalledBefore(router.push)
  expect(router.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/connection', params: { id: 'jump' } })
  expect(openTerminal).not.toHaveBeenCalled()
})
async function newForm() {
  route.params = {}
  await render(<ConnectionPage />)
  expect(input('ssh.name').value).toBe('')
  expect(input('ssh.port').value).toBe('22')
  expect(button('ssh.save').disabled).toBe(true)
  expect(findButton('ssh.remove')).toBeUndefined()
  await type('ssh.name', '  Build  ')
  await type('ssh.host', 'build.invalid')
  await type('ssh.user', 'builder')
}
test('a new SSH connection validates the port and sends a normalized create payload', async () => {
  await newForm()
  await type('ssh.port', '65536')
  expect(button('ssh.save').disabled).toBe(true)
  await type('ssh.port', '2022')
  await type('ssh.password', ' keep spaces ')
  await type('ssh.group', ' tests ')
  await click('ssh.production')
  await select('ssh.via', 'dev')
  expect(content()).toContain('ssh.viaHint')
  await click('ssh.save')
  expect(api.create).toHaveBeenCalledExactlyOnceWith('admin', {
    name: 'Build',
    host: 'build.invalid',
    user: 'builder',
    kind: 'ssh',
    port: 2022,
    production: true,
    auth: 'password',
    secrets: { password: ' keep spaces ' },
    group: 'tests',
    via: 'dev',
  })
  expect(api.update).not.toHaveBeenCalled()
  expect(router.back).toHaveBeenCalledOnce()
})
test('switching authentication drops the password and requires the chosen key source', async () => {
  await newForm()
  await type('ssh.password', 'discard')
  await select('ssh.auth', 'key')
  expect(button('ssh.save').disabled).toBe(true)
  await type('ssh.keyPath', '~/.ssh/key')
  expect(button('ssh.save').disabled).toBe(false)
  await click('ssh.keyText')
  expect(button('ssh.save').disabled).toBe(true)
  await type('ssh.privateKey', 'example\nkey')
  await type('ssh.passphrase', 'phrase')
  await click('ssh.save')
  const payload = api.create.mock.calls[0][1]
  expect(payload.secrets).toEqual({ privateKey: 'example\nkey\n', passphrase: 'phrase' })
  expect(payload).not.toHaveProperty('keyPath')
})
test('editing preserves local changes across snapshot updates and keeps untouched credentials', async () => {
  await render(<ConnectionPage />)
  expect(input('ssh.name').value).toBe(server.name)
  expect(input('ssh.password').value).toBe('')
  expect(input('ssh.password').placeholder).toBe('ssh.savedPlaceholder')
  await type('ssh.name', 'My change')
  state.data.connections = [{ ...server, name: 'Changed elsewhere' }]
  await render(<ConnectionPage />)
  await click('ssh.save')
  expect(api.update).toHaveBeenCalledExactlyOnceWith(
    'admin',
    'dev',
    expect.objectContaining({ name: 'My change', host: server.host }),
  )
  expect(api.update.mock.calls[0][2]).not.toHaveProperty('secrets')
  expect(api.create).not.toHaveBeenCalled()
  expect(router.back).toHaveBeenCalledOnce()
})
test('forgetting a saved password clears typed replacements and explicitly deletes the secret', async () => {
  await render(<ConnectionPage />)
  await type('ssh.password', 'temporary')
  await click('ssh.forget')
  expect(input('ssh.password').value).toBe('')
  expect(input('ssh.password').disabled).toBe(true)
  await click('ssh.save')
  expect(api.update.mock.calls[0][2].secrets).toEqual({ password: null })
})
test.each(['offline', 'connecting'])('while %s, valid edits can neither save nor delete', async (kind) => {
  phase.kind = kind
  await render(<ConnectionPage />)
  expect(button('ssh.save').disabled).toBe(true)
  expect(button('ssh.remove').disabled).toBe(true)
  await click('ssh.save')
  await click('ssh.remove')
  expect(api.update).not.toHaveBeenCalled()
  expect(findButton('knowledge.delete')).toBeUndefined()
  expect(router.back).not.toHaveBeenCalled()
})
test.each([true, false])(
  'deletion explains whether a terminal is open (%s) and requires confirmation',
  async (open) => {
    if (open) state.data.terminals = [terminal]
    await render(<ConnectionPage />)
    await click('ssh.remove')
    expect(content()).toContain(open ? 'ssh.removeOpen' : 'ssh.removeBody')
    await click('settings.cancel')
    expect(api.remove).not.toHaveBeenCalled()
    expect(router.back).not.toHaveBeenCalled()
    await click('ssh.remove')
    await click('knowledge.delete')
    expect(api.remove).toHaveBeenCalledExactlyOnceWith('admin', 'dev')
    expect(router.back).toHaveBeenCalledOnce()
  },
)
test('a rejected update retains input and re-enables save for a retry', async () => {
  api.update.mockRejectedValueOnce(new RequestFailed('refused', 'Invalid host', 'bad_request'))
  await render(<ConnectionPage />)
  await type('ssh.host', 'new.invalid')
  await click('ssh.save')
  expect(content()).toContain('Invalid host')
  expect(input('ssh.host').value).toBe('new.invalid')
  expect(router.back).not.toHaveBeenCalled()
  await click('ssh.save')
  expect(api.update).toHaveBeenCalledTimes(2)
  expect(router.back).toHaveBeenCalledOnce()
})
test('loading, failed and removed connections never fall through to a create form', async () => {
  state = { reload }
  await render(<ConnectionPage />)
  expect(content()).toContain('waiting')
  state.problem = 'Server unavailable'
  await render(<ConnectionPage />)
  expect(content()).toContain('Server unavailable')
  await click('knowledge.reload')
  expect(reload).toHaveBeenCalledOnce()
  state.data = { connections: [], terminals: [] }
  await render(<ConnectionPage />)
  expect(content()).toContain('ssh.notFound')
  expect(findButton('ssh.save')).toBeUndefined()
})
