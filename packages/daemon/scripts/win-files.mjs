// Downloads the official files for the Windows bundle and checks their hashes. Code in the downloaded files is not run.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NODE = 'v24.24.0'
const NODE_PTY = '1.2.0-beta.19'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const hash = (algorithm, data, encoding = 'hex') => createHash(algorithm).update(data).digest(encoding)

export async function download(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

async function node(dir, pack) {
  const name = `node-${NODE}-win-x64`
  const [archive, sums] = await Promise.all(
    [`${name}.zip`, 'SHASUMS256.txt'].map((f) => download(`https://nodejs.org/dist/${NODE}/${f}`)),
  )
  const expected = sums
    .toString()
    .split('\n')
    .find((l) => l.endsWith(`  ${name}.zip`))
    ?.split(' ')[0]
  if (!expected || hash('sha256', archive) !== expected) throw new Error('The Node.js hash does not match')
  writeFileSync(join(dir, 'node.zip'), archive)
  execFileSync('unzip', ['-q', 'node.zip', `${name}/node.exe`, `${name}/LICENSE`], { cwd: dir })
  copyFileSync(join(dir, name, 'node.exe'), join(pack, 'node.exe'))
  copyFileSync(join(dir, name, 'LICENSE'), join(pack, 'NODE-LICENSE.txt'))
}

export async function addWindowsFiles(pack) {
  const temp = mkdtempSync(join(tmpdir(), 'krill-pack-'))
  try {
    await node(temp, pack)
  } finally {
    await rm(temp, { recursive: true })
  }
  for (const f of ['NOTICE.md', 'THIRD-PARTY.txt']) copyFileSync(join(root, f), join(pack, f))
  return { node: NODE, nodePty: NODE_PTY }
}

/** Writes a manifest.json with the hash of each file, and zips name inside the at folder. */
export async function zipPack(pack, versions, zip, at = pack, name = '.') {
  const names = readdirSync(pack, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(pack, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort()
  const sha256 = Object.fromEntries(names.map((n) => [n, hash('sha256', readFileSync(join(pack, n)))]))
  writeFileSync(join(pack, 'manifest.json'), JSON.stringify({ ...versions, sha256 }, null, 2))
  await rm(zip, { force: true })
  execFileSync('zip', ['-qr', zip, name], { cwd: at })
  const zipMb = Math.round(statSync(zip).size / 1048576)
  console.log(JSON.stringify({ ...versions, zipMb, sha256: hash('sha256', readFileSync(zip)) }))
}
