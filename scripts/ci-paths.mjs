import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { needsDesktop } from './test-affected.mjs'

export function changedFiles(existingOnly = false) {
  // GitHub checks out a synthetic merge. Include both sides of moves for scope decisions.
  const args = ['diff', '--name-only', '-z', '--no-renames']
  if (existingOnly) args.push('--diff-filter=AMT')
  return execFileSync('git', [...args, 'HEAD^1', 'HEAD'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
}

function documentation(file) {
  if (/^(README|DESIGN|CLAUDE|AGENTS|docs\/(contributing|development)|\.github\/PULL_REQUEST_TEMPLATE)\.md$/.test(file))
    return false
  if (/^\.(agents|claude|codex)\//.test(file)) return false
  if (
    /^docs\/(superpowers\/(plans|specs)|architecture|security-review|release-compliance|video-production)\//.test(file)
  )
    return false
  if (/^docs\/.*\.test\.mjs$/.test(file)) return false
  return file.startsWith('docs/') || (file.endsWith('.md') && !/^(apps|packages|engine|spikes)\//.test(file))
}

export function scope(files) {
  return {
    docs: files.length > 0 && files.every(documentation),
    desktop: needsDesktop(files),
    rust:
      !files.length ||
      files.some((file) =>
        /^(engine\/|spikes\/trading-probe\/engine\/|packages\/video-engine\/|\.cargo\/|rust-toolchain|\.github\/workflows\/ci\.yml$)/.test(
          file,
        ),
      ),
  }
}

export function formatArgs(files, existing = files) {
  if (
    files.length > 500 ||
    files.some((file) =>
      /(^|\/)(\.prettier|prettier\.config|\.editorconfig|package\.json|pnpm-lock\.yaml|\.gitignore)/.test(file),
    )
  )
    return ['.']
  return existing.map((file) => './' + file)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = changedFiles()
  if (process.argv[2] === 'format') {
    const args = formatArgs(files, changedFiles(true))
    if (args.length)
      execFileSync('pnpm', ['exec', 'prettier', '--check', '--ignore-unknown', ...args], { stdio: 'inherit' })
  } else {
    const { docs, desktop, rust } = scope(files)
    console.log(`docs=${docs}\ndesktop=${desktop}\nrust=${rust}`)
  }
}
