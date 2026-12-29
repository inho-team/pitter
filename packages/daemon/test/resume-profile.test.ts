import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

test('the terminal owner keeps a profile after restart and hides it from session lists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'managed-resume-'))
  const opts = { dir, binary: 'fake', onHostLost: () => {} }
  const ref = { engine: 'codex', id: 'private-profile', stamp: 'test' } as const
  const home = join(dir, 'private-home')
  const manager = await SessionManager.open(opts)
  try {
    writeFileSync(join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex'), 'fake', { mode: 0o700 })
    vi.stubEnv('PATH', dir)
    const info = await manager.create({
      cwd: dir,
      worktreeId: 'w',
      cols: 80,
      rows: 24,
      command: ['codex', 'resume', 'abc'],
      profile: () => ({ ref, env: { CODEX_HOME: home } }),
    })
    expect(Object.fromEntries(spawns.at(-1)!.env)).toMatchObject({ CODEX_HOME: home })
    expect(info).not.toHaveProperty('managedProfile')
    manager.destroy()
    host.hello.pid++
    const restored = await SessionManager.open(opts)
    try {
      expect(restored.profile(info.id)).toEqual(ref)
      expect(restored.list()[0]).toMatchObject({ alive: false, resume: ['codex', 'resume', 'abc'] })
      expect(JSON.stringify(restored.list())).not.toContain(ref.id)
    } finally {
      restored.destroy()
    }
  } finally {
    vi.unstubAllEnvs()
    manager.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
})
