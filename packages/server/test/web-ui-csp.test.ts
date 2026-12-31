import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { start } from './external-fixture.js'

test.each(['local', 'phone'])('%s protects web documents without restricting srcdoc scripts', async (mode) => {
  const webRoot = mkdtempSync(join(tmpdir(), 'pitter-web-csp-'))
  onTestFinished(() => rmSync(webRoot, { recursive: true, force: true }))
  const html = readFileSync(new URL('../../../apps/web/index.html', import.meta.url), 'utf8')
  writeFileSync(join(webRoot, 'index.html'), html)
  writeFileSync(join(webRoot, 'asset.js'), 'export {}')
  const t = await start('ok', webRoot)
  const origin = mode === 'local' ? t.server.url : `http://127.0.0.1:${(await t.enable()).port}`
  for (const path of ['/', '/index.html', '/chat/example']) {
    const response = await fetch(origin + path)
    expect(response.status, path).toBe(200)
    expect(await response.text()).toBe(html)
    const policy = response.headers.get('content-security-policy')
    expect(
      policy
        ?.split(';')
        .map((rule) => rule.trim())
        .sort(),
      path,
    ).toEqual(["base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'"])
  }
  const asset = await fetch(origin + '/asset.js')
  expect(await asset.text()).toBe('export {}')
  expect(asset.headers.has('content-security-policy')).toBe(false)
})

test.each(['local', 'phone'])('%s does not leave a browser on the previous build', async (mode) => {
  const webRoot = mkdtempSync(join(tmpdir(), 'pitter-web-cache-'))
  onTestFinished(() => rmSync(webRoot, { recursive: true, force: true }))
  mkdirSync(join(webRoot, 'assets'))
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html>')
  writeFileSync(join(webRoot, 'assets/new.js'), 'export {}')
  const t = await start('ok', webRoot)
  const origin = mode === 'local' ? t.server.url : `http://127.0.0.1:${(await t.enable()).port}`
  for (const path of ['/', '/index.html', '/chat/example']) {
    expect((await fetch(origin + path)).headers.get('cache-control'), path).toBe('no-cache')
  }
  expect((await fetch(origin + '/assets/new.js')).status).toBe(200)
  // The page of the previous build asks for files that this build does not have.
  const gone = await fetch(origin + '/assets/old.js')
  expect(gone.status).toBe(404)
  expect(gone.headers.get('content-type')).not.toMatch(/html/)
})
