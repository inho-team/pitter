import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { start } from './external-fixture.js'

test('two independent servers negotiate a grant, reconnect and enforce revocation', async () => {
  const options = {
    orcaEnabled: false,
    cliPort: 0,
    cloudflarePort: 0,
    secrets: { seal: async (s: string) => Buffer.from(s), open: async (b: Buffer) => b.toString() },
  }
  const owner = await start('ok', undefined, options, 'owner.lab.ts.net.')
  const client = await start('ok', undefined, options, 'client.lab.ts.net.')
  const { port, url } = await owner.enable()
  await client.enable()
  await owner.server.openLocalProject!(mkdtempSync(join(tmpdir(), 'remote-project-')))
  const base = '/api/v1/execution'
  const { projects } = (await (await owner.local(base)).json()) as {
    projects: { hostId: string; worktreeId: string }[]
  }
  const { hostId, worktreeId } = projects[0]!
  const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
  const { invite } = (await (
    await owner.local(base + '/invite', post({ hostId, worktreeId, capabilities: ['terminal'] }))
  ).json()) as { invite: unknown }
  const raw = globalThis.fetch
  let offline = false
  const route: typeof fetch = async (input, init) => {
    if (!String(input).startsWith(url + base + '/peer/')) return raw(input, init)
    if (offline) throw Error('offline')
    return raw(String(input).replace(String(url), 'http://127.0.0.1:' + port), init)
  }
  vi.stubGlobal('fetch', route)
  try {
    const claim = () => client.local(base + '/join', post(invite))
    const response = await claim()
    expect(response.ok).toBe(true)
    const { id } = (await response.json()) as { id: string }
    expect((await claim()).status).toBe(403)
    const read = (op = 'terminal.read') => client.local(base + '/' + id + '/command', post({ op }))
    expect((await read('chat.read')).status).toBe(403)
    offline = true
    expect((await read()).status).toBe(403)
    offline = false
    expect(await (await read()).json()).toEqual({ open: false, output: '' })
    expect((await owner.local(base + '/' + id, { method: 'DELETE' })).ok).toBe(true)
    expect((await read()).status).toBe(403)
  } finally {
    vi.unstubAllGlobals()
  }
})
