import { extensionId } from './migration.js'
import { createHash, createPublicKey, createVerify, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { unzipSync } from 'fflate'
import type { WebContents } from 'electron'
import type { ExtensionPrompt, ExtensionResult } from '@pitter/protocol'
import { manifestAt, type Profile } from './model.js'

export function storeId(input: string) {
  const text = input.trim()
  const url = URL.parse(text)
  const id =
    url?.protocol === 'https:' && ['chromewebstore.google.com', 'chrome.google.com'].includes(url.host)
      ? url.pathname.split('/').filter(Boolean).at(-1)
      : text
  return id && /^[a-p]{32}$/.test(id) ? id : undefined
}

// The CRX3 header uses length-delimited protobuf fields. Reject unknown encodings.
function fields(bytes: Buffer) {
  const all = new Map<number, Buffer[]>()
  let offset = 0
  function number() {
    let value = 0
    for (let shift = 0; shift < 32; shift += 7) {
      const b = bytes.readUInt8(offset++)
      value += (b & 127) * 2 ** shift
      if (b < 128) return value
    }
    throw new Error('Invalid field')
  }
  while (offset < bytes.length) {
    const tag = number()
    const size = number()
    if (tag % 8 !== 2 || offset + size > bytes.length) throw new Error('Invalid header')
    const key = Math.floor(tag / 8)
    const values = all.get(key) ?? []
    values.push(bytes.subarray(offset, offset + size))
    all.set(key, values)
    offset += size
  }
  return (id: number) => all.get(id) ?? []
}
// Chromium's production CRX3 publisher SPKI fingerprint (components/crx_file/crx_verifier.cc).
const publisherHash = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf'
export function verifyPackage(bytes: Buffer, id: string, publisher = publisherHash) {
  if (bytes.toString('ascii', 0, 4) !== 'Cr24' || bytes.readUInt32LE(4) !== 3) throw new Error('Invalid package')
  const end = 12 + bytes.readUInt32LE(8)
  if (end > 1024 * 1024 || end >= bytes.length) throw new Error('Invalid size')
  const header = fields(bytes.subarray(12, end))
  const signed = header(10000)[0]!
  const expected = fields(signed)(1)[0]!
  const size = Buffer.alloc(4)
  size.writeUInt32LE(signed.length)
  const zip = bytes.subarray(end)
  let author: string | undefined
  let published = false
  for (const proof of [...header(2), ...header(3)]) {
    const parts = fields(proof)
    const key = parts(1)[0]!
    const hash = createHash('sha256').update(key).digest()
    const matches = extensionId(key) === id && expected.equals(hash.subarray(0, 16))
    const isPublisher = hash.toString('hex') === publisher
    if (!matches && !isPublisher) continue
    const verifier = createVerify('SHA256').update('CRX3 SignedData\0').update(size).update(signed).update(zip)
    if (!verifier.verify(createPublicKey({ key, type: 'spki', format: 'der' }), parts(2)[0]!))
      throw new Error('Invalid package signature')
    if (matches) author = key.toString('base64')
    if (isPublisher) published = true
  }
  if (!author || !published) throw new Error('Missing signature')
  return { zip, key: author }
}
async function download(id: string) {
  const url = new URL('https://clients2.google.com/service/update2/crx')
  url.search = new URLSearchParams({
    response: 'redirect',
    prodversion: process.versions.chrome!,
    acceptformat: 'crx3',
    x: 'id=' + id + '&installsource=ondemand&uc',
  }).toString()
  const response = await fetch(url, { signal: AbortSignal.timeout(45000), credentials: 'omit' })
  if (!response.ok || !response.body || !response.url.startsWith('https://')) throw new Error('Download failed')
  let size = 0
  const chunks: Uint8Array[] = []
  const reader = response.body.getReader()
  for (;;) {
    const { done, value: part } = await reader.read()
    if (done) break
    size += part.length
    if (size > 64 * 1024 * 1024) {
      await reader.cancel()
      throw new Error('Package too large')
    }
    chunks.push(part)
  }
  return verifyPackage(Buffer.concat(chunks), id)
}
async function extract(dir: string, { zip, key }: Awaited<ReturnType<typeof download>>) {
  let size = 0
  const files = unzipSync(zip, {
    filter: (entry) => {
      size += entry.originalSize
      if (size > 256 * 1024 * 1024) throw new Error('Package too large')
      return !entry.name.endsWith('/') && !entry.name.startsWith('_metadata/')
    },
  })
  for (const [name, bytes] of Object.entries(files)) {
    if (/[\\:\0]/.test(name) || name.split('/').some((segment) => !segment || /[. ]$/.test(segment)))
      throw new Error('Invalid package path')
    const target = join(dir, name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
  }
  const m = manifestAt(dir)
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...m, key }))
  return m
}
export function webStore(
  install: (p: Profile, path: string, source: 'webstore') => Promise<ExtensionResult>,
  active: (p: Profile) => boolean,
) {
  const pending = new Map<string, { screen: WebContents; finish: (ok: boolean) => void }>()
  function ask(screen: WebContents, prompt: ExtensionPrompt) {
    return new Promise<boolean>((resolve) => {
      const { requestId } = prompt
      const cancel = () => finish(false)
      const timer = setTimeout(cancel, 120000)
      const finish = (ok: boolean) => {
        pending.delete(requestId)
        clearTimeout(timer)
        screen.off('destroyed', cancel)
        if (!screen.isDestroyed()) screen.send('browserExtensions:installPromptClosed', { requestId })
        resolve(ok)
      }
      pending.set(requestId, { screen, finish })
      screen.once('destroyed', cancel)
      screen.send('browserExtensions:installPromptRequested', prompt)
    })
  }
  async function add(p: Profile, input: string, screen: WebContents): Promise<ExtensionResult> {
    const id = storeId(input)
    if (!id) return { ok: false, why: 'bad_input' }
    if (p.entries.has(id) && !p.entries.get(id)?.migration) return { ok: false, why: 'already' }
    const data = await download(id)
    if (!active(p)) return { ok: false, why: 'no_profile' }
    const dir = await mkdtemp(join(p.ses.storagePath!, 'store-'))
    let keep = false
    try {
      const m = await extract(dir, data)
      const ok = await ask(screen, {
        requestId: randomUUID(),
        kind: 'install',
        name: m.name,
        profileLabel: p.label,
        permissions: m.permissions ?? [],
        hostPermissions: [
          ...new Set([...(m.host_permissions ?? []), ...(m.content_scripts ?? []).flatMap((s) => s.matches)]),
        ],
        iconDataUrl: null,
      })
      if (!ok || !active(p)) return { ok: false, why: 'cancelled' }
      if (p.entries.has(id) && !p.entries.get(id)?.migration) return { ok: false, why: 'already' }
      const result = await install(p, dir, 'webstore')
      keep = result.ok
      return result
    } finally {
      if (!keep) await rm(dir, { recursive: true, force: true })
    }
  }
  function answer(screen: WebContents, id: string, ok: boolean) {
    const record = pending.get(id)
    if (!record || record.screen !== screen) return false
    record.finish(ok)
    return true
  }
  return { add, answer, close: () => pending.forEach((record) => record.finish(false)) }
}
