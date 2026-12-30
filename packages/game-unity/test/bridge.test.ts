import { unityStudio } from '../src/studio.js'
import type { IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync, linkSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { it, expect } from 'vitest'
import { example } from './example.js'

async function mockBridge() {
  const { a, path, workspace } = example()
  const token = randomBytes(32).toString('hex')
  const server = new WebSocketServer({
    port: 0,
    host: '127.0.0.1',
    verifyClient: (info: { req: IncomingMessage }) => info.req.headers.authorization === 'Bearer ' + token,
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected local socket.')
  const endpoint = { port: address.port, pid: process.pid, token }
  const file = join(path, 'Library/Pitter/bridge.json')
  mkdirSync(join(path, 'Library/Pitter'), { recursive: true })
  writeFileSync(file, JSON.stringify(endpoint), { mode: 0o600 })
  const asset = 'Assets/Game.cs'
  writeFileSync(join(path, asset), 'before')
  const commands: string[] = []
  let playing = false,
    revision = '',
    failed = false
  server.on('connection', (socket) =>
    socket.on('message', (raw) => {
      const q = JSON.parse(raw.toString())
      commands.push(q.command)
      const send = (data: object) => socket.send(JSON.stringify({ ok: true, ...data }))
      if (q.root !== path) return send({ ok: false })
      switch (q.command) {
        case 'compile.status':
          return send({ compiling: false, revision, failed, playing, changing: false })
        case 'playmode.enter':
        case 'playmode.exit':
          playing = q.command === 'playmode.enter'
          return send({})
        case 'asset.read':
          return send({ text: 'before' })
        case 'asset.patch':
          revision = q.revision
          failed = q.after === 'bad'
          writeFileSync(join(path, asset), q.after)
          return send({ diff: { path: q.file, changed: true } })
        case 'console.poll':
          return send({ entries: [{ level: 'error', message: 'token=hidden', at: 100 }] })
        case 'hierarchy.read':
          return send({ nodes: [{ id: 1, parent: 0, name: 'Game', components: ['Transform'] }] })
        case 'screenshot.capture': {
          const image = { path: 'PitterArtifacts/shot-' + 'a'.repeat(32) + '.png', width: 1, height: 1, takenAt: 1 }
          mkdirSync(join(path, 'PitterArtifacts'))
          writeFileSync(
            join(path, image.path),
            Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
              'base64',
            ),
          )
          return send({ image })
        }
        default:
          return send({ ok: false })
      }
    }),
  )
  return {
    a,
    path,
    asset,
    commands,
    workspace,
    file,
    endpoint,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
it('reads hierarchy, confirms compilation, enters and exits play mode and checks PNG data', async () => {
  const { a, path, asset, commands, close } = await mockBridge()
  try {
    expect((await a.status(path)).bridgeConnected).toBe(true)
    expect(await a.readHierarchy(path)).toMatchObject([{ name: 'Game' }])
    expect(await a.readAsset(path, asset)).toBe('before')
    expect(await a.patchAsset(path, asset, { before: 'before', after: 'after' })).toEqual({
      path: asset,
      changed: true,
    })
    expect(commands.slice(-2)).toEqual(['asset.patch', 'compile.status'])
    expect(await a.setPlayMode(path, 'enter')).toBe(true)
    expect(await a.captureScreenshot(path, { width: 1, height: 1 })).toMatchObject({ width: 1, height: 1 })
    expect(await a.setPlayMode(path, 'exit')).toBe(false)
    expect(await a.console(path)).toMatchObject([{ message: '[redacted]' }])
    await expect(a.patchAsset(path, asset, { before: 'after', after: 'bad' })).rejects.toThrow(/compilation failed/)
  } finally {
    await close()
  }
})
it('rejects changed assets, links, untrusted endpoints and missing or incorrect credentials', async () => {
  const { a, path, asset, workspace, file, endpoint, commands, close } = await mockBridge()
  try {
    const outside = join(workspace, 'outside.cs')
    writeFileSync(outside, 'stale')
    const link = join(path, 'Assets/link.cs')
    if (process.platform === 'win32') linkSync(outside, link)
    else symlinkSync(outside, link)
    await expect(a.readAsset(path, 'Assets/link.cs')).rejects.toThrow(/Unsafe project entry/)
    for (const name of [asset, 'Assets/link.cs', 'Assets/a.unity', 'Assets/../Game.cs', 'Packages/manifest.json']) {
      await expect(a.patchAsset(path, name, { before: 'stale', after: 'text' })).rejects.toThrow()
    }
    for (const value of [
      { ...endpoint, host: '192.0.2.1' },
      { ...endpoint, token: undefined },
      { ...endpoint, token: '0'.repeat(64) },
    ]) {
      writeFileSync(file, JSON.stringify(value))
      await expect(a.readHierarchy(path)).rejects.toThrow()
    }
    if (process.getuid) {
      writeFileSync(file, JSON.stringify(endpoint))
      chmodSync(file, 0o644)
      await expect(a.readHierarchy(path)).rejects.toThrow(/Insecure/)
    }
    expect(commands).toHaveLength(0)
  } finally {
    await close()
  }
})
it('allows offline text reads but never silently patches or captures offline', async () => {
  const { a, path } = example()
  writeFileSync(join(path, 'Assets/a.txt'), 'old')
  expect(await a.readAsset(path, 'Assets/a.txt')).toBe('old')
  await expect(a.patchAsset(path, 'Assets/a.txt', { before: 'old', after: 'new' })).rejects.toThrow(/Start/)
  await expect(a.captureScreenshot(path)).rejects.toThrow(/Start/)
  expect(await a.readAsset(path, 'Assets/a.txt')).toBe('old')
})

it('rejects invalid or mismatched screenshot dimensions', async () => {
  const { a, path, close } = await mockBridge()
  try {
    await expect(a.captureScreenshot(path, { width: 0 })).rejects.toThrow()
    await expect(a.captureScreenshot(path, { width: 2, height: 2 })).rejects.toThrow(/Unexpected screenshot/)
  } finally {
    await close()
  }
})

it('connects the Studio project to the authenticated bridge and waits for the editor state', async () => {
  const { path, commands, close } = await mockBridge()
  const run = unityStudio({ choose: async () => path, approve: async (_, action) => action !== 'shot' })
  try {
    await run('choose')
    expect(await run('status')).toMatchObject({ connected: true })
    expect(await run('hierarchy')).toMatchObject({ nodes: [{ name: 'Game' }] })
    expect(await run('enter')).toMatchObject({ playing: true })
    expect(await run('shot')).toBeNull()
    expect(commands).not.toContain('screenshot.capture')
    expect(await run('console')).toMatchObject({ logs: [{ message: '[redacted]' }] })
    await expect(run('EditMode')).rejects.toThrow(/Close the Unity editor/)
    expect(await run('exit')).toMatchObject({ playing: false })
  } finally {
    await close()
  }
})
