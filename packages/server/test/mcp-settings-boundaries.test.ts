import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { McpOperation } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { configureMcp, read, seal, type Entry } from '../src/hosts/mcp-state.js'
import { bearer } from '../src/hosts/mcp-oauth.js'
import { mcpPage } from '../src/hosts/local-mcp.js'
import * as http from '../src/hosts/mcp-http.js'

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'mcp-settings-fixture-'))
  const store = openStore(root)
  const projects = new LocalProjects(store, () => {})
  const vault = new Map<string, string>()
  configureMcp(
    store,
    {
      async seal(text) {
        const ref = randomUUID()
        vault.set(ref, text)
        return Buffer.from(ref)
      },
      async open(bytes) {
        return vault.get(bytes.toString())!
      },
    },
    root,
  )
  const send = vi.spyOn(http, 'send').mockRejectedValue(Error('unexpected request'))
  onTestFinished(() => {
    send.mockRestore()
    store.close()
    rmSync(root, { force: true, recursive: true })
  })
  const target = { id: 'fixture1', name: 'review' }
  const resource = 'https://tools.example.test/mcp'
  const endpoint = 'https://tools.example.test/token'
  const oauth = await seal(
    store,
    JSON.stringify({
      client: { client_id: 'example', endpoint, resource },
      expires: 1,
      access: 'expired',
      refresh: 'fixture',
    }),
  )
  const item: Entry = {
    id: target.id,
    config: { name: target.name, transport: 'http', url: resource, headers: [], fingerprint: 'a'.repeat(64) },
    later: true,
    sharedProcess: false,
    agentsOff: [],
    exceptions: [],
    oauth,
  }
  store.setSetting('localMcp', { allowed: [], items: [item] })
  const manage = (action: McpOperation) => mcpPage(store, projects, { kind: 'mcpManage', action })
  return { store, item, send, endpoint, target, manage }
}
test('coalesces a concurrent refresh and persists the new bearer without changing the visible configuration', async () => {
  const { store, item, send, endpoint, target, manage } = await fixture()
  const pending = Promise.withResolvers<http.Reply>()
  send.mockReturnValueOnce(pending.promise)
  const requests = Promise.all([bearer(store, item), bearer(store, item)])
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  const [url, options] = send.mock.calls[0]!
  expect(url).toBe(endpoint)
  expect(new URLSearchParams(options?.body).get('grant_type')).toBe('refresh_token')
  pending.resolve({ status: 200, data: { access_token: 'fixture-next', token_type: 'Bearer', expires_in: 600 } })
  expect(await requests).toEqual(['fixture-next', 'fixture-next'])
  const current = read(store).items[0]!
  expect(await bearer(store, current)).toBe('fixture-next')
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(await manage({ op: 'details', ...target }))).not.toContain('fixture-next')
})
test('does not restore a session when logout races a refresh', async () => {
  const { store, item, send, target, manage } = await fixture()
  const pending = Promise.withResolvers<http.Reply>()
  send.mockReturnValueOnce(pending.promise)
  const request = bearer(store, item)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  await manage({ op: 'logout', ...target })
  pending.resolve({ status: 200, data: { access_token: 'expired-session', token_type: 'Bearer' } })
  await expect(request).rejects.toThrow()
  expect(read(store).items[0]?.oauth).toBeUndefined()
  await expect(bearer(store, read(store).items[0]!)).rejects.toThrow()
})
test('keeps saved headers on rename but refuses to forward them to a different destination', async () => {
  const { store, target, manage } = await fixture()
  const details = async () => (await manage({ op: 'details', ...target })).details!
  const update = { op: 'update', ...target, newName: target.name, version: (await details()).version } as const
  const key = 'X-Fixture'
  const header = { key, value: 'fixture-header-value' }
  for (const secrets of [
    [header, { ...header, key: key.toLowerCase() }],
    [{ key, value: 'line\nbreak' }],
    [{ key: 'Host', value: 'test' }],
  ]) {
    await expect(manage({ ...update, secrets })).rejects.toThrow()
  }
  await manage({ ...update, secrets: [header] })
  const saved = read(store).items[0]!
  expect(saved.oauth).toBeUndefined()
  expect(JSON.stringify(saved)).not.toContain(header.value)
  const { version, keys } = await details()
  expect(keys).toEqual([{ key, configured: true }])
  const keep = { ...update, version, newName: 'renamed', secrets: [{ key, keep: true as const }] }
  await expect(manage({ ...keep, location: { url: 'https://other.example.test/mcp' } })).rejects.toThrow()
  await manage(keep)
  expect(read(store).items[0]?.secrets).toEqual(saved.secrets)
  await expect(manage({ ...update, secrets: [] })).rejects.toThrow()
  expect((await manage({ op: 'remove', id: target.id, name: keep.newName })).items).toHaveLength(0)
})
test('cancels an active health check when the owner withdraws the request', async () => {
  const { send, target, manage } = await fixture()
  await manage({ op: 'logout', ...target })
  const token = randomUUID()
  send.mockImplementationOnce(
    async (_url, options) =>
      new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => reject(Error('canceled')), { once: true })
      }),
  )
  const check = manage({ op: 'check', ...target, agent: 'codex', transport: 'http', token })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  await manage({ op: 'cancelCheck', token })
  expect(await check).toMatchObject({ health: 'failed' })
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
})
