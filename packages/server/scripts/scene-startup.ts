import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { SCENE_KEEP_VERSIONS, type SceneSnapshot } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'

// A server that stops answering must fail the check instead of hanging it.
const REQUEST_TIMEOUT_MS = 30_000

function seed(dir: string, count: number) {
  const store = openStore(dir)
  try {
    store.transaction(() => {
      for (let i = 0; i < count; i++) {
        const name = 'scene-' + i
        const versions = Array.from({ length: SCENE_KEEP_VERSIONS }, (_, j) => ({
          n: j + 1,
          hash: (i * SCENE_KEEP_VERSIONS + j).toString(16).padStart(64, '0'),
          title: name,
          at: i + j,
          files: 2,
          bytes: 512,
        }))
        store.scenes.save(name, { name, createdAt: i, versions }, i)
      }
    })
  } finally {
    store.close()
  }
}

async function measure(dataDir: string, count: number) {
  const { startPitterServer } = await import('../src/index.js')
  const sessionToken = randomUUID()
  global.gc?.()
  const before = process.memoryUsage()
  const start = performance.now()
  const server = await startPitterServer({
    dataDir,
    sessionToken,
    port: 0,
    tailscale: null,
    browsersHome: dataDir,
    sceneKit: join(dataDir, 'missing'),
    log: () => {},
  })
  const ready = performance.now()
  global.gc?.()
  const memory = process.memoryUsage()
  const read = async () => {
    const begin = performance.now()
    const response = await fetch(server.url + '/api/v1/scenes', {
      headers: { authorization: 'Bearer ' + sessionToken },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    assert.ok(response.ok)
    const result = (await response.json()) as SceneSnapshot
    assert.equal(result.available, false)
    assert.equal(result.scenes.length, count)
    return performance.now() - begin
  }
  let closeMs = 0
  let firstRssMiB = 0
  let firstMs = 0
  let secondMs = 0
  try {
    firstMs = await read()
    firstRssMiB = process.memoryUsage.rss() / 2 ** 20
    secondMs = await read()
  } finally {
    const close = performance.now()
    await server.close()
    closeMs = performance.now() - close
  }
  return {
    count,
    firstRssMiB,
    coldMs: ready,
    startMs: ready - start,
    rssMiB: memory.rss / 2 ** 20,
    heapDeltaMiB: (memory.heapUsed - before.heapUsed) / 2 ** 20,
    firstMs,
    secondMs,
    closeMs,
  }
}

const count = Number(process.argv[2] ?? 1000)
assert.ok(Number.isInteger(count) && count >= 0 && count <= 10000)
if (process.env.PITTER_SCENE_SAMPLE === '1') {
  const result = await measure(process.argv[3]!, count)
  console.log(JSON.stringify(result))
} else {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-scenes-'))
  try {
    seed(dir, count)
    const child = execFileSync(
      process.execPath,
      ['--expose-gc', '--import', 'tsx', fileURLToPath(import.meta.url), String(count), dir],
      {
        env: { PITTER_SCENE_SAMPLE: '1', PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        encoding: 'utf8',
      },
    )
    console.log(child.trim())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
