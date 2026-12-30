import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
