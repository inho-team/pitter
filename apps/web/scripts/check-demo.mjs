import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdir } from 'node:fs/promises'
import { server } from './serve-demo.mjs'

const root = new URL('../dist-demo/', import.meta.url)
assert.deepEqual((await readdir(root)).filter((name) => name !== '.DS_Store').sort(), [
  'NOTICE.txt',
  'assets',
  'frame.html',
  'index.html',
])

server.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const get = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`)
  for (const path of ['/pitter/?demo=1', '/pitter/index.html', '/pitter/frame.html?mock=1&demoFrame=1']) {
    const res = await get(path)
    assert.equal(res.status, 200)
    const html = await res.text()
    const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)?.[1]
    assert.ok(csp)
    assert.match(csp, /connect-src 'none'/)
    assert.match(csp, path.includes('frame.html') ? /frame-src 'none'/ : /frame-src 'self'/)
    assert.doesNotMatch(html, /localStorage|manifest|serviceWorker|frame-ancestors/)
    const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1])
    assert.ok(assets.some((asset) => asset.endsWith('.js')))
    for (const asset of assets) {
      assert.ok(asset.startsWith('/pitter/assets/'), asset)
      const response = await get(asset)
      assert.equal(response.status, 200)
      await response.body.cancel()
    }
  }
  for (const path of ['/', '/frame.html', '/pitter/api/v1/hosts', '/pitter/cli', '/pitter/sw.js', '/src/main.tsx']) {
    assert.equal((await get(path)).status, 404)
  }
} finally {
  server.close()
}
