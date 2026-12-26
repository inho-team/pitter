import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { SessionManager } from '../src/session-manager.js'

vi.mock('../src/host/process.js', () => ({ startHost: async () => ({}) }))
vi.mock('../src/host/client.js', () => ({ HostClient: { connect: async () => host } }))

const spawns: { env: [string, string][]; ptyId: number }[] = []
const host = Object.assign(new EventEmitter(), {
  hello: { pid: 1, nextPtyId: 1, sessions: [], exitedSessions: [] },
  destroy: () => host.removeAllListeners(),
  call: async (request: { op: string; env: [string, string][]; ptyId: number }) => {
    if (request.op === 'spawn') spawns.push(request)
    return { pid: 42 }
  },
})

test('session.json restores a signed report after host loss without respawning the program', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-'))
  const opts = { dir, binary: 'fake', onHostLost: () => {} }
  const manager = await SessionManager.open(opts)
  try {
    const info = await manager.create({
      cwd: dir,
      worktreeId: 'w',
      cols: 90,
      rows: 30,
      shell: { file: 'fake', args: [] },
    })
    const { env, ptyId } = spawns[0]!
    const key = Object.fromEntries(env).PITTER_RESUME_KEY!
    expect(key).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(info)).not.toContain(key)
    const resume = ['claude', '--resume', 'abc']
    const payload = JSON.stringify([Date.now(), resume])
    const mac = createHmac('sha256', key).update(payload).digest('hex')
    host.emit('data', ptyId, Buffer.from(`\x1b]7577;${mac};${payload}\x07`))
    await new Promise((resolve) => setImmediate(resolve))
    expect(manager.list()[0]).toMatchObject({ resume, alive: true })
    manager.destroy()
    host.hello.pid++
    const restored = await SessionManager.open(opts)
    try {
      expect(restored.list()[0]).toMatchObject({
        id: info.id,
        worktreeId: 'w',
        cwd: dir,
        cols: 90,
        rows: 30,
        alive: false,
        gap: true,
        resume,
      })
      expect(JSON.stringify(restored.list())).not.toContain(key)
      expect(spawns).toHaveLength(1)
    } finally {
      restored.destroy()
    }
  } finally {
    manager.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
})
