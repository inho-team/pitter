import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

function workspace() {
  const packages = new Map()
  for (const base of ['apps', 'packages']) {
    for (const entry of readdirSync(base).sort()) {
      const dir = base + '/' + entry
      if (!existsSync(dir + '/package.json')) continue
      const pkg = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(pkg.name ?? ''))
        throw new Error('Invalid package name in ' + dir)
      const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }
      packages.set(dir, { name: pkg.name, test: pkg.scripts?.test, deps: Object.keys(deps) })
    }
  }
  return packages
}

const linuxSuite = [['pnpm', '-r', '--filter', '!@pitter/desktop', '--filter', '!pitter', 'test']]

function packageTests(files, linux = false) {
  if (!files.length) return []
  const packages = workspace()
  const affected = new Set()
  const seeds = new Set()
  for (const file of files) {
    const [base, dir, part] = file.split('/')
    const pkg = packages.get(base + '/' + dir)
    if (!pkg || part === 'package.json') return linux ? linuxSuite : [['pnpm', '-r', 'test']]
    affected.add(pkg.name)
    if (part !== 'e2e' && (part !== 'test' || !/\.(test|spec)\./.test(file))) seeds.add(pkg.name)
  }

  // Set iteration also visits consumers added during traversal.
  for (const name of seeds) {
    for (const pkg of packages.values()) if (pkg.deps.includes(name)) seeds.add(pkg.name)
    if (name === '@pitter/web') seeds.add('@pitter/desktop')
    affected.add(name)
  }

  if (linux) affected.delete('@pitter/desktop')
  const filters = [...packages.values()].filter((pkg) => pkg.test && affected.has(pkg.name))
  const commands = filters.length ? [['pnpm', ...filters.flatMap((pkg) => ['--filter', pkg.name]), 'test']] : []
  // These tests import source files outside their package's declared dependencies.
  if (
    !affected.has('@pitter/server') &&
    files.some((file) => /^(apps\/web\/src\/voice\/|apps\/mobile\/src\/(connection|state)\/)/.test(file))
  ) {
    commands.push(['pnpm', '--filter', '@pitter/server', 'exec', 'vitest', 'run', 'test/voice-approval.test.mjs'])
  }
  if (!affected.has('@pitter/web') && files.some((file) => file.startsWith('apps/desktop/src/voice-session.'))) {
    commands.push(['pnpm', '--filter', '@pitter/web', 'exec', 'vitest', 'run', 'test/assistant-dictation.test.tsx'])
  }
  return commands
}

export function plan(paths) {
  const files = paths.filter(
    (file) =>
      !file.startsWith('docs/') &&
      !file.startsWith('spikes/trading-probe/engine/') &&
      (!file.endsWith('.md') || /\/(src|test|fixtures)\//.test(file)),
  )
  const engine = /^engine\//
  const video = 'packages/video-engine/'
  const screen = 'packages/screen-mac/'
  const commands = packageTests(
    files.filter((file) => !engine.test(file) && !file.startsWith(video) && !file.startsWith(screen)),
  )
  if (files.some((file) => file.startsWith(video)))
    commands.push([
      'cargo',
      'test',
      '--release',
      '--locked',
      '--manifest-path',
      video + 'Cargo.toml',
      '--target-dir',
      video + 'out/target',
    ])
  if (files.some((file) => file.startsWith(screen)))
    commands.push(['swift', 'test', '--package-path', 'packages/screen-mac'])
  if (files.some((file) => file.startsWith('scripts/test-affected.')))
    commands.unshift(['node', '--test', 'scripts/test-affected.test.mjs'])
  if (files.some((file) => engine.test(file))) commands.push(['pnpm', 'check:engine'])
  return commands
}

const desktop = '@pitter/desktop'
const quickDesktop = ['pnpm', '--filter', desktop, 'test:quick']

/**
 * The plan for a commit. Tests that open windows take almost all of the desktop time, so the desktop job runs them
 * once per pull request instead.
 */
export function commitPlan(paths) {
  return plan(paths).flatMap((command) => {
    if (command.includes('-r')) return [...linuxSuite, quickDesktop]
    const at = command.indexOf(desktop)
    if (at < 0) return [command]
    const others = command.toSpliced(at - 1, 2)
    return others.includes('--filter') ? [others, quickDesktop] : [quickDesktop]
  })
}

/** Whether a pull request needs the desktop tests, which include the window tests that commits skip. */
export function needsDesktop(paths) {
  return !paths.length || plan(paths).some((command) => command.includes('-r') || command.includes(desktop))
}

function gitPaths(...args) {
  return execFileSync('git', [...args, '-z'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
}

// CI checks out a clean merge commit. Its first parent is the tested base, not the PR tip.
export function linuxPlan(paths) {
  if (!paths.length || paths.some((file) => /^packages\/(protocol|app-core|core-runtime)\//.test(file)))
    return linuxSuite
  const files = paths.filter((file) => !file.startsWith('docs/') && !/^[^/]+\.md$/.test(file))
  if (!files.length) return []
  const commands = packageTests(files, true)
  // A package with no runnable tests can still affect other suites through undeclared imports.
  return commands.length ? commands : linuxSuite
}

function pullRequestTests() {
  try {
    return linuxPlan(gitPaths('diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD'))
  } catch {
    console.warn('Could not determine affected packages. Running the full Linux suite.')
    return linuxSuite
  }
}

export function changes(staged) {
  const files = gitPaths('diff', '--cached', '--name-only', '--no-renames')
  if (!staged) {
    files.push(
      ...gitPaths('diff', '--name-only', '--no-renames'),
      ...gitPaths('ls-files', '--others', '--exclude-standard'),
    )
  }
  return [...new Set(files)]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const staged = process.argv.includes('--staged')
  const select = staged ? commitPlan : plan
  const commands = process.argv.includes('--pr') ? pullRequestTests() : select(changes(staged))
  if (commands.includes(quickDesktop)) console.log('Desktop window tests run on the pull request, not here.')
  if (!commands.length) console.log('No affected tests.')
  // Tests that create Git repositories must not inherit the hook's index or worktree.
  const env = { ...process.env }
  for (const key of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split(/\r?\n/))
    delete env[key]
  for (const [bin, ...args] of commands) {
    console.log([bin, ...args].join(' '))
    if (process.argv.includes('--dry-run')) continue
    const result = spawnSync(bin, args, {
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32' && bin === 'pnpm',
    })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}
