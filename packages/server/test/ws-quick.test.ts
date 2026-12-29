import { expect, test, vi } from 'vitest'
import { screen } from './helpers.js'
import { localHost } from './local-host-fixture.js'

test('quick commands go only to the screen that asked, persist in settings and never type into a terminal', async () => {
  const { server, req, hostId, repoId, logs } = await localHost(true)
  const client = await screen(server.url)
  const other = await screen(server.url)
  try {
    const add = { kind: 'shell', repoId, label: 'Run', text: 'echo test-quick-content', enter: false } as const
    const result = (reqId: string) => client.ofType('terminal.quickResult').find((m) => m.reqId === reqId)
    client.send({ type: 'terminal.quick', reqId: 'save', hostId, add })
    await vi.waitFor(() => expect(result('save')).toMatchObject({ hostId, commands: [add] }))
    const id = result('save')!.commands[0]!.id
    client.send({ type: 'terminal.quick', reqId: 'read', hostId })
    await vi.waitFor(() => expect(result('read')?.commands).toEqual([{ ...add, id }]))
    const edited = { ...add, label: 'Changed' }
    client.send({ type: 'terminal.quick', reqId: 'edit', hostId, change: { id, before: add, after: edited } })
    await vi.waitFor(() => expect(result('edit')?.commands).toEqual([{ ...edited, id }]))
    client.send({ type: 'terminal.quick', reqId: 'stale', hostId, change: { id, before: add, after: null } })
    await vi.waitFor(() => expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId: 'stale' })))
    expect(await (await req('/api/v1/hosts/' + hostId + '/quick-commands')).json()).toMatchObject({
      items: [{ id, projectId: repoId, label: 'Changed', kind: 'terminal' }],
    })
    client.send({ type: 'terminal.quick', reqId: 'delete', hostId, change: { id, before: edited, after: null } })
    await vi.waitFor(() => expect(result('delete')?.commands).toEqual([]))
    expect(other.ofType('terminal.quickResult')).toEqual([])
    expect(client.ofType('terminal.data')).toEqual([])
    expect(logs.join('')).not.toContain(add.text)
  } finally {
    client.ws.close()
    other.ws.close()
  }
})
