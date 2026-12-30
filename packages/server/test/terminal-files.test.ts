import { Hono } from 'hono'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, onTestFinished, test } from 'vitest'
import { mountTerminalFileRoutes } from '../src/terminals/terminal-files.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import { session } from './fake-daemon.js'

async function rig() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-upload-')))
  const project = join(dir, 'project')
  mkdirSync(project)
  const store = openStore(dir)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const projects = new LocalProjects(store, () => {})
  const { worktree } = await projects.register(project)
  const app = new Hono()
  mountTerminalFileRoutes(app, {
    localProjects: (id) => (id === 'here' ? projects : undefined),
    localTerminals: async () => [
      session('active', { agent: { state: 'working', at: 1 } }),
      session('finished', { alive: false }),
    ],
  })
  const upload = (name: string, tree?: string, host = 'here') =>
    app.request(
      '/api/v1/hosts/' + host + '/terminal-files?' + new URLSearchParams({ name, ...(tree ? { worktree: tree } : {}) }),
      { method: 'POST', body: 'abc' },
    )
  return { app, project, worktree, upload }
}

test('pasted images use a private temporary folder, and drops use the approved project', async () => {
  const { project, worktree, upload } = await rig()
  const image = await (await upload('../photo.PNG')).json()
  expect(image.path).toMatch(/pitter-paste-[^/\\]+[/\\]photo.PNG$/)
  onTestFinished(() => rmSync(dirname(image.path), { recursive: true, force: true }))
  expect(readFileSync(image.path, 'utf8')).toBe('abc')
  const file = await (await upload('../note.txt', worktree)).json()
  expect(file.path.startsWith(join(project, '.pitter', 'drops'))).toBe(true)
  expect(readFileSync(file.path, 'utf8')).toBe('abc')
  expect((await (await upload('note.txt', worktree)).json()).path).not.toBe(file.path)
})

test('an unapproved device, unknown folder or symbolic link cannot redirect a drop', async () => {
  const { project, worktree, upload } = await rig()
  expect((await upload('a.png', undefined, 'remote')).ok).toBe(false)
  expect((await upload('a.txt')).ok).toBe(false)
  expect((await upload('a.txt', 'gone')).ok).toBe(false)
  expect((await upload('a.txt:stream', worktree)).ok).toBe(false)
  symlinkSync(dirname(project), join(project, '.pitter'), 'junction')
  expect((await upload('a.txt', worktree)).ok).toBe(false)
})

test('only a reported agent or a stopped terminal gives a definite close prompt', async () => {
  const { app } = await rig()
  const running = async (id: string) => (await app.request('/api/v1/hosts/here/terminal-running?id=' + id)).json()
  expect(await running('krill:active')).toEqual({ state: 'running' })
  expect(await running('krill:finished')).toEqual({ state: 'idle' })
  expect(await running('ssh:active')).toEqual({ state: 'unknown' })
})
