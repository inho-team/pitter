// Build-time vendor input only. No Git checkout, upstream install scripts or user configuration.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { extract } from 'tar'

export const commit = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const digest = 'df1b1bafd06e8010008366bc44307e80d6a91996cc1b24bfd9ec90dea4dc26bf'
const url = 'https://codeload.github.com/stablyai/orca/tar.gz/' + commit
const cache = fileURLToPath(new URL('../node_modules/.cache/pitter/', import.meta.url))

function retryDelay(header) {
  if (!header) return 2000
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.max(2000, ms) : 2000
}

export async function download(work, pause = sleep) {
  for (let attempt = 0; ; attempt++) {
    const signal = AbortSignal.timeout(180_000)
    let delay = 2000
    try {
      const response = await fetch(url, { signal })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        const error = new Error(`Cannot fetch Orca ${commit}: HTTP ${response.status}`)
        if (attempt || ![408, 429, 500, 502, 503, 504].includes(response.status)) throw error
        delay = retryDelay(response.headers.get('retry-after'))
        if (delay > 30_000) throw error
      } else {
        // A timed-out body may already have written part of the archive.
        const file = join(work, `source-${attempt}.tar.gz`)
        await pipeline(response.body, createWriteStream(file, { flags: 'wx' }))
        return file
      }
    } catch (error) {
      if (attempt || (error.name !== 'TimeoutError' && !signal.aborted)) throw error
    }
    await pause(delay)
  }
}

export async function verifyArchive(file) {
  const hash = createHash('sha256')
  for await (const data of createReadStream(file)) hash.update(data)
  if (hash.digest('hex') !== digest) throw new Error(`Orca archive checksum mismatch for ${commit}`)
}

export async function orcaSource() {
  const target = join(cache, digest)
  if (existsSync(target)) return target
  await mkdir(cache, { recursive: true })
  const work = await mkdtemp(join(cache, 'extract-'))
  try {
    // Check the same private copy we extract, including when supplied by an offline mirror.
    const mirror = process.env.PITTER_ORCA_ARCHIVE
    const file = mirror ? join(work, 'source.tar.gz') : await download(work)
    if (mirror) await pipeline(createReadStream(mirror), createWriteStream(file, { flags: 'wx' }))
    await verifyArchive(file)
    const source = join(work, 'source')
    await mkdir(source)
    await extract({
      file,
      cwd: source,
      strip: 1,
      strict: true,
      filter(path, entry) {
        if (entry.type !== 'File' || !path.startsWith(`orca-${commit}/`)) return false
        const name = path.slice(path.indexOf('/') + 1)
        return (
          name === 'LICENSE' ||
          name.startsWith('native/orca-terminal-host/') ||
          /^src\/.*\.(?:[cm]?[jt]sx?|json)$/.test(name)
        )
      },
    })
    for (const path of ['LICENSE', 'src/shared', 'native/orca-terminal-host/Cargo.lock'])
      if (!existsSync(join(source, path))) throw new Error('Missing Orca archive input: ' + path)
    // Concurrent pnpm builds publish complete directories only.
    try {
      await rename(source, target)
    } catch (error) {
      if (!existsSync(target)) throw error
    }
    return target
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
