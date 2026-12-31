import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ApprovalPreview } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { pair, start } from './external-fixture.js'
import { screen, TOKEN } from './helpers.js'

const unityLoaded = vi.hoisted(() => vi.fn())
vi.mock('@pitter/game-unity', async (importOriginal) => {
  unityLoaded()
  return importOriginal()
})

afterEach(() => vi.unstubAllEnvs())

async function setup(enabled: boolean) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'game-cli-')))
  const project = join(dir, 'sample')
  for (const name of ['Assets', 'ProjectSettings', 'Packages']) mkdirSync(join(project, name), { recursive: true })
  writeFileSync(join(project, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.3.31f1\n')
  writeFileSync(join(project, 'Packages/manifest.json'), '{"dependencies":{"com.unity.feature.2d":"2.0.0"}}')
  vi.stubEnv('PITTER_UNITY_PROJECT', enabled ? project : undefined)
  const t = await start('ok', undefined, { dataDir: dir })
  const { token } = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')) as { token: string }
  const command = (path = project, key = token, base = t.server.url) =>
    fetch(base + '/cli/v1/game', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'detect', path }),
    })
  const close = async () => {
    await t.stop()
    rmSync(dir, { recursive: true, force: true })
  }
  return { t, command, dir, project, close }
}

const loadedAtStartup = unityLoaded.mock.calls.length

test('the local server has no game route by default', async () => {
  const { command, close } = await setup(false)
  try {
    expect((await command()).status).toBe(404)
    expect(loadedAtStartup).toBe(0)
  } finally {
    await close()
  }
})

test('only the local CLI can request Unity execution and each request needs a human decision', async () => {
  const { t, command, dir, project, close } = await setup(true)
  const client = await screen(t.server.url)
  try {
    expect((await command(project, TOKEN)).status).toBe(401)
    const remote = 'http://127.0.0.1:' + (await t.enable()).port
    const { cookie } = await pair(t, remote)
    expect([401, 403, 404]).toContain((await command(project, cookie.slice(cookie.indexOf('=') + 1), remote)).status)
    expect(unityLoaded).not.toHaveBeenCalled()
    expect((await command(dir)).status).toBe(400)
    const last = () => client.ofType('approvals.changed').at(-1)?.requests[0]
    for (const decision of ['deny', 'approve']) {
      const pending = command()
      await expect.poll(last).toMatchObject({ state: 'pending', target: project, quick: false })
      expect(last()?.impact).toContain('detect')
      const path = '/api/v1/approvals/' + last()!.id
      const { token, digest } = (await (await t.local(path)).json()) as ApprovalPreview
      const reply = await t.local(path + '/decision', {
        method: 'POST',
        body: JSON.stringify({ token, digest, decision }),
      })
      expect(reply.ok).toBe(true)
      const result = await pending
      if (decision === 'deny') expect(result.status).toBe(403)
      else expect(await result.json()).toMatchObject({ ok: true, data: expect.stringContaining('"dimensions":["2d"]') })
    }
    expect(unityLoaded).toHaveBeenCalledTimes(1)
  } finally {
    client.ws.close()
    await close()
  }
})

test.skipIf(process.env.PITTER_UNITY_LIVE_TEST !== '1' || !!process.env.CI)(
  'the bundled CLI detects, locates and compiles a disposable project after independent approvals',
  async () => {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { cpSync } = await import('node:fs')
    const { fileURLToPath } = await import('node:url')
    const { t, project, dir, close } = await setup(true)
    const client = await screen(t.server.url)
    try {
      const cli = fileURLToPath(new URL('../../../apps/desktop/out/cli/pitter.mjs', import.meta.url))
      cpSync(
        new URL('../../game-unity/unity/Pitter.EditorBridge/Editor/', import.meta.url),
        join(project, 'Assets/Editor'),
        { recursive: true },
      )
      writeFileSync(join(project, 'Packages/manifest.json'), '{"dependencies":{}}')
      const last = () => client.ofType('approvals.changed').at(-1)?.requests[0]
      for (const action of ['detect', 'status', 'compile']) {
        const pending = promisify(execFile)(process.execPath, [cli, 'game', action, project], {
          env: { ...process.env, PITTER_USER_DATA: dir, PITTER_CONNECTION: '', KRILL_CONNECTION: '' },
          maxBuffer: 10 * 1024 * 1024,
        }).catch(() => ({ stdout: 'Command failed' }))
        await expect
          .poll(last, { timeout: 15000 })
          .toMatchObject({ state: 'pending', summary: 'Unity · ' + action, target: project })
        const path = '/api/v1/approvals/' + last()!.id
        const { token, digest } = (await (await t.local(path)).json()) as ApprovalPreview
        expect(
          (
            await t.local(path + '/decision', {
              method: 'POST',
              body: JSON.stringify({ token, digest, decision: 'approve' }),
            })
          ).ok,
        ).toBe(true)
        const { stdout } = await pending
        expect(stdout).toContain('<game-data>')
        expect(stdout).toContain(
          action === 'detect' ? '"engine":"unity"' : action === 'status' ? '"found":true' : '"ok":true',
        )
      }
    } finally {
      client.ws.close()
      await close()
    }
  },
  240000,
)
