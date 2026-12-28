import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFileSync(file, 'utf8').trim()
const reviewed = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Zlib',
  'MIT/Apache-2.0',
  'Apache-2.0/MIT',
  'MIT OR Apache-2.0',
  'Apache-2.0 OR MIT',
  'Unlicense OR MIT',
  'MIT OR Apache-2.0 OR Zlib',
  'MIT OR Zlib OR Apache-2.0',
  'Zlib OR Apache-2.0 OR MIT',
  '0BSD OR MIT OR Apache-2.0',
  'BSD-3-Clause OR Apache-2.0',
  'BSD-2-Clause OR Apache-2.0 OR MIT',
  'Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT',
  'Apache-2.0 OR GPL-2.0-only',
])

// Published without license texts (wgpu-hal ships relative link stubs). Review again on upgrades.
const apache = new Set([
  'codespan-reporting v0.11.1',
  'geo v0.33.1',
  'gpu-alloc v0.6.2',
  'gpu-alloc-types v0.3.1',
  'gpu-descriptor v0.3.2',
  'gpu-descriptor-types v0.2.0',
  'i_overlay v4.5.2',
  'naga v24.0.0',
  'profiling v1.0.18',
  'rstar v0.12.2',
  'spirv v0.3.0+sdk-1.3.268.0',
  'wgpu-hal v24.0.4',
])

function supplement(id, pkg) {
  const text = (name) => read(join(root, 'licenses', name + '.txt'))
  if (apache.has(id) && pkg.license.includes('Apache-2.0')) return text('Apache-2.0')
  if (id === 'hexf-parse v0.2.1' && pkg.license === 'CC0-1.0') return text('CC0-1.0')
  if (pkg.license !== 'MIT') return
  const author = pkg.authors?.[0]?.split(' <')[0]
  if (id === 'i_key_sort v0.10.3') return text('MIT').replace('<year> <copyright holders>', '2024 iShape-Rust')
  if (author && (id === 'block v0.1.6' || id === 'malloc_buf v0.0.6'))
    return text('MIT').replace('<year> <copyright holders>', (id.startsWith('malloc_buf ') ? '2020 ' : '') + author)
}

export function crateNotice(pkg) {
  const id = pkg.name + ' v' + pkg.version
  if (!reviewed.has(pkg.license)) throw new Error('Unreviewed license for ' + id + ': ' + pkg.license)
  const dir = dirname(pkg.manifest_path)
  const files = readdirSync(dir)
    .filter((f) => /^(unlicen[cs]e|licen[cs]e|notice|copyright|copying)/i.test(f))
    .sort()
  const parts = []
  let licensed = false
  for (const file of files) {
    const body = read(join(dir, file))
    if (!body || body.startsWith('../')) continue
    if (/^(un)?licen[cs]e/i.test(file)) licensed = true
    parts.push(file + '\n\n' + body)
  }
  if (!licensed) {
    const body = supplement(id, pkg)
    if (!body) throw new Error('Missing license text for ' + id)
    parts.push(body)
  }
  return [id + ' (' + pkg.license + ')', ...parts].join('\n\n')
}

export function notices(target) {
  const cargo = (...args) =>
    execFileSync('cargo', [...args, '--locked', '--color', 'never'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 << 20,
    })
  const { packages, workspace_members } = JSON.parse(
    cargo('metadata', '--format-version=1', '--filter-platform', target),
  )
  const byId = new Map(packages.map((pkg) => [pkg.name + ' v' + pkg.version, pkg]))
  const tree = cargo('tree', '--target', target, '-p', 'vengine-cli', '-e', 'normal,no-proc-macro', '--prefix', 'none')
  const ids = new Set(
    tree
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(' (')[0]),
  )
  const parts = ['vengine third-party licenses for ' + target]
  for (const id of [...ids].sort()) {
    const pkg = byId.get(id)
    if (!pkg) throw new Error('Missing Cargo metadata for ' + id)
    if (!workspace_members.includes(pkg.id)) parts.push(crateNotice(pkg))
  }
  if (parts.length === 1) throw new Error('Missing vengine dependency list')
  return parts.join('\n\n----------------------------------------\n\n') + '\n'
}

export function hostTarget() {
  const version = execFileSync('rustc', ['-vV'], { cwd: root, encoding: 'utf8' })
  return version.match(/^host: (\S+)/m)[1]
}

export function writeNotices(target = hostTarget()) {
  writeFileSync(join(root, 'out/THIRD_PARTY_LICENSES.txt'), notices(target))
}
