import { ticketUrl, proof } from './socket-ticket.js'
import { TerminalRelay } from '../src/terminals/terminal-relay.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UNLOCK_HEADER, type ApiError, type Connection, type ServerMessage, type Unlocked } from '@pitter/protocol'
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { newKey, startFakeSshd, type FakeSshd, type FakeSshdOptions } from '../../connections/test/fake-sshd.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import type { SecretBox } from '../src/shared/secret-box.js'
import { SshTerminals } from '../src/connections/ssh-terminals.js'
import { openStore } from '../src/storage/store.js'
import { connect, pair, setPhoneRestriction, start } from './external-fixture.js'
import { screen } from './helpers.js'
import { api, as, PASSWORD } from './ssh-connection-api.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })
const PIN = '482913'
const box: SecretBox = {
  seal: async (text) => Buffer.from(text).map((b) => b ^ 0x5a) as Buffer,
  open: async (data) => Buffer.from(data.map((b) => b ^ 0x5a)).toString(),
}

const running: FakeSshd[] = []
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop()
})
async function sshd(opts: FakeSshdOptions = {}) {
  const s = await startFakeSshd({ password: PASSWORD, ...opts })
  running.push(s)
  return s
}

async function setup(dataDir?: string) {
  const t = await start('ok', undefined, { secrets: box, ...(dataDir ? { dataDir } : {}) })
  const mac = api(async (path, method = 'GET', body) => {
    const r = await t.local(`/api/v1${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, body: await r.json() }
  })
  /** Accepts the host key and opens. */
  const opened = async (id: string) => {
    for (let i = 0; i < 3; i++) {
      const r = await mac.open(id)
      if (r.state !== 'host_key') return as(r, 'opened').terminal
      expect((await mac.trust(r.question.connectionId, r.question.seen)).status).toBe(200)
    }
    throw new Error('keeps asking about the host key')
  }
  return { t, mac, opened }
}
const at = (x: { hostId: string; terminalId: string }) => ({ hostId: x.hostId, terminalId: x.terminalId })
type Screen = Awaited<ReturnType<typeof screen>>
/** The text a screen drew (the snapshot and the output after it). */
const text = (s: Screen) =>
  s.ofType('terminal.snapshot').at(-1)?.serialized +
  s
    .ofType('terminal.data')
    .map((m) => m.data)
    .join('')

const quick = (s: FakeSshd) => ({ quick: { host: '127.0.0.1', port: s.port, user: 'me' } })
describe('opening', () => {
  test('quick connections do not save credentials or replace a changed host key', async () => {
    const { mac } = await setup()
    const s = await sshd()
    expect((await mac.call('/connections', 'POST', { ...quick(s), secrets: { password: PASSWORD } })).status).toBe(400)
    const r = await mac.call('/connections', 'POST', quick(s))
    expect(r.status).toBe(200)
    const { id } = r.body as Connection
    expect((await mac.list()).connections).toEqual([])
    expect((await mac.call('/connections/' + id, 'PATCH', { name: 'save' })).status).toBe(404)
    expect(as(await mac.open(id), 'host_key').question.kind).toBe('first')
    expect(s.events).toEqual([])
    await mac.trust(id, s.hostKey)
    const ask = async () => as(await mac.open(id), 'prompt').prompt.attempt
    as(await mac.answer(await ask(), [PASSWORD]), 'opened')
    await s.stop()
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    const other = await sshd({ port: s.port })
    const question = as(await mac.answer(await ask(), [PASSWORD]), 'host_key').question
    expect(question.kind).toBe('changed')
    expect(other.events).toEqual([])
    expect((await mac.trust(id, other.hostKey)).status).toBe(400)
    expect((await mac.list()).connections).toEqual([])
  })
  test('connection tags normalize on create and edit and can be cleared', async () => {
    const { mac } = await setup()
    const c = await mac.create(await sshd(), { tags: [' z ', 'a', 'z'] })
    expect(c.tags).toEqual(['a', 'z'])
    const patch = (tags: string[] | null) => mac.call('/connections/' + c.id, 'PATCH', { tags })
    expect((await patch(['a'.repeat(33)])).status).toBe(400)
    expect((await patch(Array(17).fill('t'))).status).toBe(400)
    expect((await patch([' y ', 'y'])).body).toMatchObject({ tags: ['y'] })
    expect((await patch(null)).status).toBe(200)
    expect((await mac.list()).connections[0]).not.toHaveProperty('tags')
  })
  test('startup options share one authenticated link and never run a command on shell creation', async () => {
    const { mac, opened } = await setup()
    const s = await sshd({ sftp: { dir: mkdtempSync(join(tmpdir(), 'sftp-start-')), plain: false } })
    const c = await mac.create(s, { openSftpOnConnected: true, startupCommand: 'pwd', production: true })
    expect(c).toMatchObject({ openSftpOnConnected: true, startupCommand: 'pwd' })
    await opened(c.id)
    const files = await mac.call(`/connections/${c.id}/files/open`, 'POST')
    expect(files.body).toMatchObject({ state: 'files' })
    expect(s.events.filter((e) => e === 'auth password')).toHaveLength(1)
    expect(JSON.stringify(s.events)).not.toContain('pwd')
    expect(JSON.stringify(await mac.list())).not.toContain(PASSWORD)
  })

  test('startup leaves a pasted key out of connection metadata and shell input', async () => {
    const { mac, opened } = await setup()
    const key = newKey()
    const s = await sshd({ keys: [key] })
    const c = await mac.create(s, { auth: 'key', secrets: { privateKey: key.private }, startupCommand: 'pwd' })
    await opened(c.id)
    const publicData = JSON.stringify([c, await mac.list(), s.events])
    expect(publicData).not.toContain('PRIVATE KEY')
    expect(publicData).not.toContain(key.private.split('\n')[1]!)
    expect(s.events.join(' ')).not.toContain('pwd')
  })
  test('confirms the SSH host key and exchanges text', async () => {
    const { t, mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s)
    const { question } = as(await mac.open(c.id), 'host_key')
    expect(question).toEqual({ kind: 'first', connectionId: c.id, seen: s.hostKey })
    // The password is not sent before the confirmation.
    expect(s.events).toEqual([])
    const other = { ...s.hostKey, fingerprint: `SHA256:${'A'.repeat(43)}` }
    expect((await mac.trust(c.id, other)).status).toBe(400)
    await mac.trust(c.id, s.hostKey)
    const { terminal } = as(await mac.open(c.id), 'opened')
    expect(terminal.hostId).toBe(`ssh:${c.id}`)
    expect((await mac.list()).terminals).toEqual([terminal])

    const a = await screen(t.server.url)
    a.send({ type: 'terminal.attach', reqId: 'r', ...at(terminal), cols: 100, rows: 30 })
    await until(() => expect(text(a)).toContain('ready 100x30'))
    expect(a.ofType('terminal.snapshot')[0]).toMatchObject({ cols: 100, rows: 30, answered: true })
    a.send({ type: 'terminal.input', ...at(terminal), data: 'hello' })
    await until(() => expect(text(a)).toContain('echo:hello'))
    a.ws.close()
  })

  test('asks for a password that is not saved, and does not save the answer', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: undefined })
    // It does not ask before the key is confirmed.
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt).toMatchObject({ connectionId: c.id, kind: 'password', prompts: [{ prompt: '', echo: false }] })
    as(await mac.answer(prompt.attempt, [PASSWORD]), 'opened')
    expect((await mac.list()).connections[0]!.saved.password).toBe(false)
    // A question that has ended cannot be answered.
    expect((await mac.call('/connections/answer', 'POST', { attempt: prompt.attempt, answers: ['x'] })).status).toBe(
      404,
    )
  })

  test('passes on what the server asks, and giving up ends it as given up', async () => {
    const { mac } = await setup()
    const s = await sshd({ code: '123456', methods: ['keyboard-interactive'] })
    const c = await mac.create(s, { auth: 'keyboard', secrets: undefined })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const first = as(await mac.open(c.id), 'prompt').prompt
    expect(first).toMatchObject({ kind: 'server', prompts: [{ prompt: 'Password: ', echo: false }] })
    as(await mac.answer(first.attempt, null), 'canceled')
    const second = as(await mac.open(c.id), 'prompt').prompt
    as(await mac.answer(second.attempt, ['123456']), 'opened')
  })

  test('reads a private key file and asks for the passphrase of a locked key; the path of a missing file is not put in the error', async () => {
    const { mac } = await setup()
    const key = newKey('key phrase')
    const s = await sshd({ keys: [key] })
    const file = join(mkdtempSync(join(tmpdir(), 'pitter-key-')), 'id_test')
    writeFileSync(file, key.private)
    const c = await mac.create(s, { auth: 'key', keyPath: file, secrets: undefined })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const { prompt } = as(await mac.open(c.id), 'prompt')
    expect(prompt.kind).toBe('passphrase')
    as(await mac.answer(prompt.attempt, ['key phrase']), 'opened')
    await mac.call(`/connections/${c.id}`, 'PATCH', { keyPath: `${file}-missing` })
    const failed = as(await mac.open(c.id), 'failed')
    expect(failed.failure).toBe('key')
    expect(failed.message).not.toContain('id_test')
  })

  test('a wrong password ends as auth, and neither the response nor the logs hold the password', async () => {
    const { mac } = await setup()
    const s = await sshd()
    const c = await mac.create(s, { secrets: { password: 'wrong-pw' } })
    as(await mac.open(c.id), 'host_key')
    await mac.trust(c.id, s.hostKey)
    const r = as(await mac.open(c.id), 'failed')
    expect(r).toMatchObject({ connectionId: c.id, failure: 'auth' })
    expect(JSON.stringify([r, await mac.list()])).not.toContain('wrong-pw')
  })

  test('a changed host key is asked about together with the old key', async () => {
    const { mac, opened } = await setup()
    const s = await sshd()
    const c = await mac.create(s)
    await opened(c.id)
    await s.stop()
    const next = await sshd({ port: s.port })
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    const { question } = as(await mac.open(c.id), 'host_key')
    expect(question).toEqual({ kind: 'changed', connectionId: c.id, seen: next.hostKey, previous: s.hostKey })
    expect(next.events).toEqual([])
  })

  test('attaches through another server, and cuts both connections when done', async () => {
    const { mac, opened } = await setup()
    const [hop, target] = [await sshd(), await sshd()]
    const via = await mac.create(hop, { name: 'Jump' })
    const c = await mac.create(target, { via: via.id })
    const first = await opened(c.id)
    expect(hop.events).toContain(`tunnel 127.0.0.1:${target.port}`)
    // When the jump disconnects, the terminals over it end too.
    hop.drop()
    await until(async () => expect((await mac.list()).terminals).toEqual([]))
    expect((await opened(c.id)).terminalId).not.toBe(first.terminalId)
  })
})

describe('screen', () => {
  test('a late screen gets the earlier output too, and both watch the same shell', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const x = at(await opened((await mac.create(s)).id))
    const a = await screen(t.server.url)
    a.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(a)).toContain('ready'))
    s.say('earlier output\r\n')
    await until(() => expect(text(a)).toContain('earlier output'))
    const b = await screen(t.server.url)
    b.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 100, rows: 30 })
    await until(() => expect(text(b)).toContain('earlier output'))
    s.say('together\r\n')
    await until(() => {
      for (const v of [a, b]) expect(text(v).split('together')).toHaveLength(2)
    })
    a.ws.close()
    b.ws.close()
  })

  test('uses the phone size while a phone watches, and returns to the desktop size after that', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const x = at(await opened((await mac.create(s)).id))
    const desk = await screen(t.server.url)
    desk.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 120, rows: 40 })
    await until(() => expect(s.events.at(-1)).toBe('resize 120x40'))
    const phone = await screen(t.server.url)
    phone.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 45, rows: 20, phone: true })
    await until(() => expect(s.events.at(-1)).toBe('resize 45x20'))
    await until(() => expect(desk.ofType('terminal.size').at(-1)).toMatchObject({ cols: 45, rows: 20 }))
    desk.send({ type: 'terminal.restore', ...x })
    await until(() => expect(s.events.at(-1)).toBe('resize 120x40'))
    desk.ws.close()
    phone.ws.close()
  })

  test('a CLI token cannot unlock a production shell by ID', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'wait-lock-'))
    const { t, mac, opened } = await setup(dataDir)
    const s = await sshd()
    const { id } = await mac.create(s, { production: true })
    const ref = at(await opened(id))
    const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
    const response = await t.local('/cli/v1/terminals/' + encodeURIComponent(ref.terminalId) + '/wait', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ pattern: 'ready', screen: true, timeout: 1 }),
    })
    expect(response.status).toBe(403)
  })

  test('CLI observes SSH output and exit without replacing the attached screen', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'wait-ssh-'))
    const { t, mac, opened } = await setup(dataDir)
    const s = await sshd()
    const { id } = await mac.create(s)
    const ref = at(await opened(id))
    const view = await screen(t.server.url)
    view.send({ type: 'terminal.attach', reqId: 'a', ...ref, cols: 100, rows: 30 })
    await until(() => expect(text(view)).toContain('ready'))
    // Wait for the SSH fixture to finish echoing the initial resize before observing new output.
    await until(() => expect(text(view)).toContain('size 100x30'))
    const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
    const attach = vi.spyOn(TerminalRelay.prototype, 'attach')
    onTestFinished(() => {
      attach.mockRestore()
    })
    const result = t.local('/cli/v1/terminals/' + encodeURIComponent(ref.terminalId) + '/wait', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ host: ref.hostId, pattern: 'echo:Ready', ended: true, timeout: 4 }),
    })
    await until(() => expect(attach).toHaveBeenCalledOnce())
    view.send({ type: 'terminal.input', ...ref, data: 'Ready\r' })
    await until(() => expect(text(view)).toContain('echo:Ready'))
    view.send({ type: 'terminal.input', ...ref, data: 'exit 3\r' })
    expect(await (await result).json()).toMatchObject({ matched: true, exitCode: 3, output: 'echo:Ready\r' })
    view.ws.close()
  })

  test('reports end when the shell ends and ssh_lost when the connection drops, and removes it from the list', async () => {
    const { t, mac, opened } = await setup()
    const s = await sshd()
    const { id } = await mac.create(s)
    const view = await screen(t.server.url)
    const attach = async () => {
      const x = at(await opened(id))
      view.send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 80, rows: 24 })
      await until(() => expect(view.ofType('terminal.snapshot').at(-1)).toMatchObject(x))
      return x
    }
    view.send({ type: 'terminal.input', ...(await attach()), data: 'exit 3\r' })
    await until(() => expect(view.ofType('terminal.ended').at(-1)).toMatchObject({ reason: 'end', exitCode: 3 }))
    const lost = await attach()
    s.drop()
    await until(() => expect(view.ofType('terminal.ended').at(-1)).toMatchObject({ ...lost, reason: 'ssh_lost' }))
    expect((await mac.list()).terminals).toEqual([])
    expect(view.ofType('connections.changed').length).toBeGreaterThan(0)
    view.ws.close()
  })

  test('deleting a connection closes its terminals', async () => {
    const { mac, opened } = await setup()
    const s = await sshd()
    const { id } = await mac.create(s)
    await opened(id)
    expect((await mac.call(`/connections/${id}`, 'DELETE')).status).toBe(200)
    expect(await mac.list()).toEqual({ connections: [], terminals: [] })
  })
})

describe('phone', () => {
  async function phoneSetup() {
    const base = await setup()
    const { port } = await base.t.enable()
    const ext = `http://127.0.0.1:${port}`
    await base.t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: PIN }) })
    const { cookie } = await pair(base.t, ext)
    let token: string | undefined
    const phone = api(async (path, method = 'GET', body) => {
      const r = await fetch(`${ext}/api/v1${path}`, {
        method,
        headers: {
          cookie,
          dpop: proof(ext + '/api/v1' + path.split('?')[0], method),
          'content-type': 'application/json',
          ...(token ? { [UNLOCK_HEADER]: token } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: r.status, body: await r.json() }
    })
    const unlock = async () => {
      const grant = (await phone.call('/unlock/pin', 'POST', { pin: PIN })).body as Unlocked
      token = grant.token
      return grant
    }
    const c = await connect(await ticketUrl(`${ext.replace('http', 'ws')}/api/v1/ws`, { cookie }), {
      cookie,
      origin: ext,
    })
    if (!('ws' in c)) throw new Error('the phone could not attach')
    onTestFinished(() => c.ws.close())
    const got: ServerMessage[] = []
    c.ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as ServerMessage))
    const send = (m: object) => c.ws.send(JSON.stringify({ v: 1, ...m }))
    return { ...base, phone, unlock, send, got }
  }
  const refused = (r: { status: number; body: unknown }) => [r.status, (r.body as ApiError).code]

  test('quick launch cannot bypass the production lock', async () => {
    const { mac, phone } = await phoneSetup()
    const s = await sshd()
    await mac.create(s, { production: true })
    expect((await phone.call('/connections', 'POST', quick(s))).status).toBe(403)
    const r = await mac.call('/connections', 'POST', quick(s))
    expect(r.body).toMatchObject({ production: true })
    expect(
      (await phone.call('/connections/' + (r.body as Connection).id + '/open', 'POST', { cols: 80, rows: 24 })).status,
    ).toBe(403)
  })
  test('creating, editing and deleting need the lock to be opened', async () => {
    const { mac, phone, unlock } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s)
    const locked = [403, 'locked']
    expect(refused(await phone.call('/connections', 'POST', {}))).toEqual(locked)
    expect(refused(await phone.call(`/connections/${c.id}`, 'PATCH', { name: 'x' }))).toEqual(locked)
    expect(refused(await phone.call(`/connections/${c.id}`, 'DELETE'))).toEqual(locked)
    await unlock()
    expect((await phone.call(`/connections/${c.id}`, 'PATCH', { name: 'x' })).status).toBe(200)
  })

  test('only an unlocked phone opens a production terminal, and knowing the id is not enough to attach', async () => {
    const { mac, opened, phone, unlock, send, got } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s, { production: true })
    const x = at(await opened(c.id))
    expect(refused(await phone.call(`/connections/${c.id}/open`, 'POST', { cols: 40, rows: 20 }))).toEqual([
      403,
      'locked',
    ])
    expect((await phone.list()).terminals).toEqual([])
    send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 40, rows: 20 })
    send({ type: 'terminal.input', ...x, data: 'rm' })
    await until(() => expect(got.filter((m) => m.type === 'error')).toHaveLength(2))
    expect(got.some((m) => m.type === 'terminal.snapshot')).toBe(false)
    await unlock()
    expect((await phone.list()).terminals).toHaveLength(1)
    send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 40, rows: 20 })
    await until(() => expect(got.some((m) => m.type === 'terminal.snapshot')).toBe(true))
  })

  test('an attached production terminal keeps showing output but rejects expired input', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const { mac, opened, phone, unlock, send, got } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s, { production: true })
    const x = at(await opened(c.id))
    const grant = await unlock()
    await phone.list()
    send({ type: 'terminal.attach', reqId: 'r', ...x, cols: 40, rows: 20 })
    await until(() => expect(got.some((m) => m.type === 'terminal.snapshot')).toBe(true))
    const output = () =>
      got
        .filter((m) => m.type === 'terminal.data')
        .map((m) => m.data)
        .join('')
    const input = (data: string) => send({ type: 'terminal.input', ...x, unlockToken: grant.token, data })
    input('allowed')
    await until(() => expect(output()).toContain('echo:allowed'))
    vi.setSystemTime(grant.expiresAt)
    input('expired')
    await until(() => expect(got).toContainEqual(expect.objectContaining({ type: 'error', code: 'locked' })))
    s.say('still watching')
    await until(() => expect(output()).toContain('still watching'))
    expect(output()).not.toContain('expired')
  })

  test('a connection that goes through a production server also needs the lock to be opened', async () => {
    const { mac, phone } = await phoneSetup()
    const via = await mac.create(await sshd(), { production: true })
    const c = await mac.create(await sshd(), { via: via.id })
    expect(refused(await phone.call(`/connections/${c.id}/open`, 'POST', { cols: 40, rows: 20 }))[0]).toBe(403)
  })

  test('a key seen for the first time is accepted on the phone, but a changed key needs the lock to be opened', async () => {
    const { mac, phone, unlock, t } = await phoneSetup()
    const s = await sshd()
    const c = await mac.create(s)
    expect(refused(await phone.call('/connections/' + c.id + '/open', 'POST', { cols: 40, rows: 20 }))[0]).toBe(403)
    await setPhoneRestriction(t, false)
    as(await phone.open(c.id), 'host_key')
    expect((await phone.trust(c.id, s.hostKey)).status).toBe(200)
    await s.stop()
    const next = await sshd({ port: s.port })
    as(await phone.open(c.id), 'host_key')
    expect(refused(await phone.trust(c.id, next.hostKey))).toEqual([403, 'locked'])
    await unlock()
    expect((await phone.trust(c.id, next.hostKey)).status).toBe(200)
    as(await phone.open(c.id), 'opened')
  })
})

describe('how long the shell is kept', () => {
  async function service(idleMs: number) {
    const store = new ConnectionsStore(openStore(mkdtempSync(join(tmpdir(), 'pitter-ssh-'))), box)
    const ssh = new SshTerminals({ store, log: () => {}, idleMs })
    onTestFinished(() => ssh.close())
    const s = await sshd()
    const c = await store.create({
      name: 'a',
      kind: 'ssh',
      host: '127.0.0.1',
      port: s.port,
      user: 'me',
      auth: 'password',
      production: false,
      secrets: { password: PASSWORD },
    })
    store.trustHostKey(c.id, s.hostKey)
    const { terminal } = as(await ssh.open(c.id, { cols: 80, rows: 24 }), 'opened')
    return { s, ssh, id: terminal.terminalId.slice(4), host: ssh.host(terminal.hostId) }
  }
  const sink = (got: string[] = []) => ({
    onSnapshot: (x: { serialized: string }) => void got.push(x.serialized),
    onData: (d: string) => void got.push(d),
    onResize: () => {},
    onEnd: () => {},
  })

  test('without a watching screen it is cut after the set time, and it is kept while being watched', async () => {
    const { ssh, host, id } = await service(80)
    const view = host.open(id, sink())
    await new Promise((r) => setTimeout(r, 200))
    expect(ssh.list()).toHaveLength(1)
    view.close()
    await until(() => expect(ssh.list()).toEqual([]))
  })

  test('does not lose output that arrives in a large burst', async () => {
    const { s, host, id } = await service(60_000)
    const got: string[] = []
    host.open(id, sink(got))
    await until(() => expect(got.join('')).toContain('ready'))
    const line = `${'가'.repeat(1000)}\r\n`
    for (let i = 0; i < 4000; i++) s.say(line)
    s.say('all done')
    await vi.waitFor(() => expect(got.at(-1)).toContain('all done'), { timeout: 20_000, interval: 50 })
    expect(got.join('').split('가').length - 1).toBe(4_000_000)
  }, 30_000)
})
