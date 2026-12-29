import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const references = {
  import:
    /(?:@pitter\/orca-client\b|(?<=['"`])(?:@orca|orca-source|orca)\/|(?<=['"`:\s])(?:[.\w@-]+\/)+orca(?:-client|-runtime)?(?=[/.\s:'"`]))[\w./*-]*/g,
  fetch:
    /(?:https?:\/\/[^\s"'`]*?\/)?stablyai\/orca\b[\w./-]*|docs[\\/]references[\\/]orca\b|orca-source\.(?:mjs|tar\.gz)|\.github\/actions\/orca-archive|\borcaSource\b/gi,
  build:
    /\b(?:build-host(?:\.mjs)?|bundleExtensions|out\/orca[\w.-]*|orca-entry\.ts|orca-(?:extension|content-script)-api\.js)\b/g,
  env: /\b(?:[A-Z_]+_)?ORCA(?:_[A-Z0-9_]+)?\b/g,
  binary: /\borca-terminal-host(?:\.exe)?\b|\bOrca\.app\b|Contents\/MacOS\/Orca\b|\borca\.(?:exe|cmd)\b/gi,
  cli: /(?:^\s*|[;&|"'`]\s*|\brun:\s*|\b(?:sudo|exec|command|env)\s+)(?:[\w./-]+\/)?orca(?=['"`]|[ \t]+[\w-]|\s*$)/gm,
}

function referencesIn(file, bytes) {
  const counts = new Map()
  function record(kind, literal) {
    const key = file + ' ' + kind + ' ' + literal
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  if (bytes.includes(0)) {
    for (const marker of ['orca-terminal-host', 'orca_terminal_host', 'stablyai/orca']) {
      if (bytes.includes(marker) || bytes.includes(Buffer.from(marker, 'utf16le'))) record('embedded', marker)
    }
    return counts
  }
  if ((file.startsWith('docs/') || /\.md$/i.test(file)) && !file.startsWith('packages/cli/stubs/')) return counts
  const text = bytes.toString()
  if (!/orca|build-host|bundleExtensions/i.test(text)) return counts
  for (const [kind, pattern] of Object.entries(references)) {
    for (const [literal] of text.matchAll(pattern)) record(kind, kind === 'cli' ? 'orca' : literal)
  }
  return counts
}

function repositoryFiles(root) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  })
  return new Set(files.split('\0'))
}

export function inventory(root, { files = repositoryFiles(root), sources } = {}) {
  const entries = []
  for (const file of files) {
    if (!file || /^scripts\/orca-boundary(?:\.test)?\.(?:mjs|json)$/.test(file)) continue
    if (/\.generated\.[jt]s$/.test(file)) continue
    const path = join(root, file)
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue
    const bytes = readFileSync(path)
    const matches = referencesIn(file, bytes)
    if (matches.size && /^(?:apps|packages|scripts|\.github\/workflows)\//.test(file)) sources?.set(file, bytes)
    entries.push(...matches)
  }
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)))
}
