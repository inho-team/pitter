#!/usr/bin/env node
// Single guard script shared by git hooks (.githooks/*) and Claude Code hooks (.claude/settings.json).
// Usage: node scripts/agent-guard.mjs --pre-commit | --pre-push | --claude-pre | --claude-post
// Zero dependencies; runs on Node 18+ on macOS, Linux and Windows.
// Emergency bypass: AGENT_GUARD_SKIP=1 (see .githooks/README.md).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MODES = ['--pre-commit', '--pre-push', '--claude-pre', '--claude-post']
// Released migrations that may only grow: existing lines must stay untouched.
const MIGRATION_FILES = ['packages/server/src/storage/migrations.ts']
const LOCKFILES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock'])
const SKIP_DIRS =
  'node_modules/ dist/ out/ .next/ build/ .gradle/ coverage/ spikes/ docs/references/ apps/mobile/ios/ apps/mobile/android/ test-results/ playwright-report/'.split(
    ' ',
  )
const LINT_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/
const FORMAT_EXT = /\.(?:[cm]?[jt]s|[jt]sx|json|jsonc|css|scss)$/
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const ENV_EXAMPLE = /^\.env\.(?:example|sample|template)$/
const SENSITIVE_BASENAMES = new Set([
  'google-services.json',
  'GoogleService-Info.plist',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
])
const SENSITIVE_EXT = /\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision|db|sqlite|sqlite3|db-shm|db-wal)$/i

// Content shapes of secrets that must never be committed or written by an agent.
const PRIVATE_KEY_HEADER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/
const PRIVATE_KEY_BODY = /^[A-Za-z0-9+/=]{20,}$/
const SECRET_PATTERNS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['API secret key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
]

function hasPrivateKey(text) {
  const lines = text.split('\n')
  const body = (line) => PRIVATE_KEY_BODY.test(line.trim())
  return lines.some((line, i) => PRIVATE_KEY_HEADER.test(line) && lines.slice(i + 1, i + 6).some(body))
}

function secretFindings(text) {
  const found = hasPrivateKey(text) ? ['private key block'] : []
  for (const [name, pattern] of SECRET_PATTERNS) if (pattern.test(text)) found.push(name)
  return found
}

function protectedReason(relPath) {
  const base = basename(relPath)
  if (/^\.env(?:\.|$)/.test(base) && !ENV_EXAMPLE.test(base)) return 'environment file (use .env.example)'
  if (SENSITIVE_BASENAMES.has(base) || SENSITIVE_EXT.test(base))
    return 'key, certificate, signing or local database file'
  if (/(?:^|\/)push-keys\//.test(relPath)) return 'push key material'
  if (relPath.startsWith('.git/hooks/')) return 'local git hook path (use .githooks)'
  return null
}

function toPosix(path) {
  return path.split(sep).join('/')
}

function repoPathFrom(base, input) {
  const rel = toPosix(relative(ROOT, resolve(base, input)))
  return rel.startsWith('..') ? null : rel
}

function runGit(args) {
  try {
    const options = { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }
    return execFileSync('git', args, options).trimEnd()
  } catch {
    return ''
  }
}

function currentBranch(cwd) {
  try {
    const base = cwd && existsSync(cwd) ? cwd : ROOT
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    return execFileSync('git', ['-C', base, 'rev-parse', '--abbrev-ref', 'HEAD'], options).trim()
  } catch {
    return ''
  }
}

function isProtectedBranch(name) {
  return name === 'main' || name === 'master'
}

function report(title, reasons) {
  console.error(`[agent-guard] ${title}:`)
  for (const reason of new Set(reasons)) console.error(`  - ${reason}`)
}

// Returns the lines of oldText that do not survive in newText (multiset match per line).
function missingLines(oldText, newText) {
  const counts = new Map()
  for (const line of newText.split(/\r?\n/)) if (line.trim()) counts.set(line, (counts.get(line) ?? 0) + 1)
  const missing = []
  for (const line of oldText.split(/\r?\n/)) {
    if (!line.trim()) continue
    const left = counts.get(line) ?? 0
    if (left === 0) missing.push(line)
    else counts.set(line, left - 1)
  }
  return missing
}

function preview(lines) {
  return JSON.stringify((lines.find((line) => line.trim()) ?? '').trim().slice(0, 80))
}

function removedDiffLines(diffText) {
  return diffText
    .split('\n')
    .filter((line) => line.startsWith('-') && !line.startsWith('---'))
    .map((line) => line.slice(1))
}

// Maps "+++ b/<path>" headers to their added lines in a unified=0 diff.
function addedLinesFromDiff(diffText) {
  const map = new Map()
  let current = null
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ b/')) {
      current = line.slice(6).replace(/^"|"$/g, '')
      if (!map.has(current)) map.set(current, [])
    } else if (line.startsWith('diff --git ')) current = null
    else if (current && line.startsWith('+')) map.get(current).push(line.slice(1))
  }
  return map
}

function secretReasonsFor(file, lines) {
  if (LOCKFILES.has(basename(file))) return []
  return secretFindings(lines.join('\n')).map((name) => `${file}: added content looks like a ${name}`)
}

function stagedFiles() {
  return runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean)
}

function isMergeInProgress() {
  return runGit(['rev-parse', '-q', '--verify', 'MERGE_HEAD']) !== ''
}

function migrationDiffReasons(files, rangeArgs) {
  const reasons = []
  for (const file of MIGRATION_FILES) {
    if (!files.includes(file)) continue
    const diff = runGit(['diff', '--unified=0', '--no-color', ...rangeArgs, '--', file])
    const removed = removedDiffLines(diff).filter((line) => line.trim())
    if (removed.length)
      reasons.push(
        `${file}: released migrations are append-only; add the next version instead (${removed.length} line(s) removed, first ${preview(removed)})`,
      )
  }
  return reasons
}

function runPreCommit() {
  const files = stagedFiles()
  if (!files.length) return 0
  const reasons = files.flatMap((file) => {
    const kind = protectedReason(file)
    return kind ? [`${file}: ${kind}`] : []
  })
  reasons.push(...migrationDiffReasons(files, ['--cached']))
  const diff = runGit(['diff', '--cached', '--unified=0', '--no-color', '--diff-filter=ACMR'])
  for (const [file, lines] of addedLinesFromDiff(diff)) reasons.push(...secretReasonsFor(file, lines))
  if (reasons.length) return reportBlocked('pre-commit blocked', reasons)
  if (isMergeInProgress()) {
    console.error('[agent-guard] merge commit: lint/format check skipped')
    return 0
  }
  const { failures, notes } = runPostChecks(files)
  for (const note of notes) console.error(`[agent-guard] ${note}`)
  if (failures.length) return reportBlocked('pre-commit check failed', failures)
  return 0
}

function reportBlocked(title, reasons) {
  report(title, reasons)
  return 1
}

function remoteBase(localSha) {
  for (const ref of ['origin/main', 'origin/master', 'main', 'master']) {
    const base = runGit(['merge-base', ref, localSha])
    if (base) return base
  }
  return null
}

function pushedRangeReasons(localSha, remoteSha) {
  const base = /^0+$/.test(remoteSha) ? remoteBase(localSha) : remoteSha
  if (!base) return []
  const range = `${base}..${localSha}`
  const names = runGit(['diff', '--name-only', '--diff-filter=ACMR', range]).split('\n').filter(Boolean)
  const reasons = names.flatMap((file) => {
    const kind = protectedReason(file)
    return kind ? [`${file}: ${kind}`] : []
  })
  for (const [file, lines] of addedLinesFromDiff(runGit(['diff', '--unified=0', '--no-color', range])))
    reasons.push(...secretReasonsFor(file, lines))
  reasons.push(...migrationDiffReasons(names, [range]))
  return reasons
}

function runPrePush() {
  const input = process.stdin.isTTY ? '' : readFileSync(0, 'utf8')
  const reasons = []
  for (const line of input.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 4) continue
    const [, localSha, remoteRef, remoteSha] = parts
    const branch = remoteRef.replace(/^refs\/heads\//, '')
    if (remoteRef.startsWith('refs/heads/') && isProtectedBranch(branch))
      reasons.push(`pushing to ${branch} is blocked; push a feature branch and open a pull request`)
    else reasons.push(...pushedRangeReasons(localSha, remoteSha))
  }
  if (reasons.length) return reportBlocked('pre-push blocked', reasons)
  return 0
}

// Splits a command line into words, keeping quoted strings together.
function shellTokens(text) {
  const tokens = []
  for (const match of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) tokens.push(match[1] ?? match[2] ?? match[3])
  return tokens
}

function gitCommand(segment) {
  const tokens = shellTokens(segment)
  if (tokens[0] !== 'git') return null
  let index = 1
  while (index < tokens.length && tokens[index].startsWith('-')) {
    const withValue = ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(tokens[index])
    index += withValue ? 2 : 1
  }
  const sub = tokens[index] ?? ''
  if (!/^[a-z][\w-]*$/.test(sub)) return null
  return { sub, args: tokens.slice(index + 1) }
}

function pushReasons(tokens, cwd) {
  const reasons = []
  if (tokens.includes('--all') || tokens.includes('--mirror'))
    reasons.push('git push --all/--mirror can push main/master')
  const refspecs = tokens.filter((token) => !token.startsWith('-')).slice(1)
  const branch = currentBranch(cwd)
  const hint = 'push a feature branch and open a pull request'
  if (refspecs.length === 0 && isProtectedBranch(branch)) reasons.push(`git push from ${branch} is blocked; ${hint}`)
  for (const spec of refspecs) {
    const dest = spec
      .split(':')
      .pop()
      .replace(/^\+/, '')
      .replace(/^refs\/heads\//, '')
    if (isProtectedBranch(dest)) reasons.push(`pushing to ${dest} is blocked; ${hint}`)
    else if (dest === 'HEAD' && isProtectedBranch(branch))
      reasons.push(`pushing HEAD from ${branch} is blocked; ${hint}`)
  }
  return reasons
}

function gitGuardReasons(git, cwd) {
  const tokens = git.args
  const reasons = []
  if (tokens.includes('--no-verify')) reasons.push(`git ${git.sub} --no-verify skips the guard hooks`)
  if (git.sub === 'commit' && tokens.some((token) => /^-[A-Za-z]*n[A-Za-z]*$/.test(token)))
    reasons.push('git commit -n skips the guard hooks')
  if (git.sub === 'push') reasons.push(...pushReasons(tokens, cwd))
  if (git.sub === 'config' && tokens.includes('core.hooksPath') && !tokens.includes('.githooks'))
    reasons.push('core.hooksPath must stay on .githooks')
  return reasons
}

function flagValues(tokens, flags) {
  const values = []
  for (let i = 0; i < tokens.length; i++) if (flags.includes(tokens[i]) && tokens[i + 1]) values.push(tokens[i + 1])
  return values
}

function writeTargets(segment) {
  const targets = []
  for (const match of segment.matchAll(/(?:^|[^<>&\d])\d?>>?\s*(['"]?)([^\s'";|&]+)\1/g)) targets.push(match[2])
  const tokens = shellTokens(segment)
  const command = tokens[0] ?? ''
  const args = tokens.slice(1).filter((token) => !token.startsWith('-'))
  if (command === 'tee' || command === 'touch') targets.push(...args)
  if (['cp', 'mv', 'install', 'ln'].includes(command) && args.length) targets.push(args.at(-1))
  if (command === 'curl') targets.push(...flagValues(tokens, ['-o', '--output']))
  if (command === 'wget') targets.push(...flagValues(tokens, ['-O', '--output-document']))
  return targets
}

function writeGuardReasons(segment, cwd) {
  const reasons = []
  for (const target of writeTargets(segment)) {
    const rel = repoPathFrom(cwd || ROOT, target)
    if (!rel) continue
    const kind =
      protectedReason(rel) ??
      (MIGRATION_FILES.includes(rel) ? 'released migration file (add a new version instead of overwriting)' : null)
    if (kind) reasons.push(`writing ${rel} from the shell is blocked: ${kind}`)
  }
  return reasons
}

function bashReasons(command, cwd) {
  const reasons = []
  if (!command.trim()) return reasons
  for (const segment of command.split(/\s*(?:&&|\|\||[;|\n])\s*/)) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const words = shellTokens(trimmed)
    const dashC = words.indexOf('-c')
    if (dashC >= 0 && (words[dashC + 1] ?? '').startsWith('core.hooksPath='))
      reasons.push('git -c core.hooksPath bypasses the repository hooks')
    const git = gitCommand(trimmed)
    if (git) reasons.push(...gitGuardReasons(git, cwd))
    reasons.push(...writeGuardReasons(trimmed, cwd))
  }
  return reasons
}

function writtenTexts(tool, input) {
  if (tool === 'Write') return [String(input.content ?? '')]
  if (tool === 'Edit') return [String(input.new_string ?? '')]
  if (tool === 'MultiEdit') return (input.edits ?? []).map((edit) => String(edit.new_string ?? ''))
  return []
}

function migrationEditReasons(tool, input, rel) {
  let missing = []
  if (tool === 'Edit') missing = missingLines(String(input.old_string ?? ''), String(input.new_string ?? ''))
  if (tool === 'MultiEdit')
    for (const edit of input.edits ?? [])
      missing.push(...missingLines(String(edit.old_string ?? ''), String(edit.new_string ?? '')))
  if (tool === 'Write' && existsSync(join(ROOT, rel)))
    missing = missingLines(readFileSync(join(ROOT, rel), 'utf8'), String(input.content ?? ''))
  if (!missing.length) return []
  return [`${rel}: released migrations are append-only; do not change or delete existing lines (${preview(missing)})`]
}

function fileToolReasons(tool, input) {
  const file = typeof input.file_path === 'string' ? input.file_path : input.notebook_path
  if (typeof file !== 'string') return []
  const rel = repoPathFrom(ROOT, file)
  if (!rel) return []
  const kind = protectedReason(rel)
  const reasons = kind ? [`${rel}: ${kind}`] : []
  if (MIGRATION_FILES.includes(rel)) reasons.push(...migrationEditReasons(tool, input, rel))
  for (const text of writtenTexts(tool, input))
    for (const name of secretFindings(text)) reasons.push(`${rel}: content looks like a ${name}`)
  return reasons
}

function readEvent() {
  try {
    const raw = process.stdin.isTTY ? '' : readFileSync(0, 'utf8')
    return raw.trim() ? JSON.parse(raw) : null
  } catch (error) {
    console.error(`[agent-guard] could not read hook event: ${error.message}`)
    return null
  }
}

function runClaudePre() {
  const event = readEvent()
  if (!event) return 0
  const tool = String(event.tool_name ?? '')
  const input = event.tool_input ?? {}
  let reasons = []
  if (EDIT_TOOLS.has(tool)) reasons = fileToolReasons(tool, input)
  else if (tool === 'Bash') reasons = bashReasons(String(input.command ?? ''), event.cwd ?? ROOT)
  if (!reasons.length) return 0
  report('blocked by repository guard', reasons)
  return 2
}

function runClaudePost() {
  const event = readEvent()
  if (!event) return 0
  const input = event.tool_input ?? {}
  const file = typeof input.file_path === 'string' ? input.file_path : input.notebook_path
  if (typeof file !== 'string') return 0
  const rel = repoPathFrom(ROOT, file)
  if (!rel) return 0
  const { failures } = runPostChecks([rel])
  if (!failures.length) return 0
  report('post-check failed; fix these before continuing', failures)
  return 2
}

function isSkippedPath(file) {
  return SKIP_DIRS.some((dir) => file.startsWith(dir) || file.includes(`/${dir}`))
}

function runTool(command, args) {
  const options = { cwd: ROOT, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 }
  const result = spawnSync(command, args, options)
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim()
  return { status: result.status ?? 1, output }
}

function lintDeniesWarnings() {
  try {
    return String(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts?.lint ?? '').includes(
      '--deny-warnings',
    )
  } catch {
    return false
  }
}

function checkOxlint(files, failures, notes) {
  const targets = files.filter((file) => LINT_EXT.test(file))
  if (!targets.length) return
  const bin = join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint')
  if (!existsSync(bin))
    return void notes.push('oxlint is not installed; skipped (run pnpm install to enable it locally)')
  const args = lintDeniesWarnings() ? [bin, '--deny-warnings', ...targets] : [bin, ...targets]
  const result = runTool(process.execPath, args)
  if (result.status !== 0) failures.push(`oxlint failed for changed files:\n${result.output}`)
}

function formatterTool() {
  try {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    if (deps.oxfmt)
      return { name: 'oxfmt', bin: join(ROOT, 'node_modules', 'oxfmt', 'bin', 'oxfmt'), args: ['--check'] }
    if (deps.prettier)
      return {
        name: 'prettier',
        bin: join(ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs'),
        args: ['--check', '--log-level', 'warn'],
      }
  } catch {
    // No package.json: nothing to format with.
  }
  return null
}

function checkFormatter(files, failures, notes) {
  const targets = files.filter((file) => FORMAT_EXT.test(file))
  if (!targets.length) return
  const tool = formatterTool()
  if (!tool) return
  if (!existsSync(tool.bin)) {
    notes.push(`${tool.name} is not installed; skipped (run pnpm install to enable it locally)`)
    return
  }
  const result = runTool(process.execPath, [tool.bin, ...tool.args, ...targets])
  if (result.status !== 0)
    failures.push(`${tool.name} --check failed; format these files first:\n${result.output || targets.join('\n')}`)
}

function checkBoundaries(files, failures, notes) {
  const tool = join(ROOT, 'tools', 'boundaries.mjs')
  if (!existsSync(tool)) return
  if (!files.some((file) => /^(?:apps\/example|packages\/(?:core|ui))\//.test(file))) return
  const modules = join(ROOT, 'node_modules')
  if (!existsSync(join(modules, 'dependency-cruiser')) || !existsSync(join(modules, 'typescript')))
    return void notes.push('tools/boundaries.mjs skipped: dependencies are not installed (run pnpm install)')
  const result = runTool(process.execPath, [tool])
  if (result.status !== 0)
    failures.push(`tools/boundaries.mjs failed after edits in apps/example or packages:\n${result.output}`)
}

function runPostChecks(files) {
  const failures = []
  const notes = []
  const existing = files.filter((file) => !isSkippedPath(file) && existsSync(join(ROOT, file)))
  if (!existing.length) return { failures, notes }
  checkOxlint(existing, failures, notes)
  checkFormatter(existing, failures, notes)
  checkBoundaries(existing, failures, notes)
  return { failures, notes }
}

function main() {
  const mode = process.argv[2] ?? ''
  if (!MODES.includes(mode)) {
    console.error('Usage: node scripts/agent-guard.mjs --pre-commit | --pre-push | --claude-pre | --claude-post')
    return 2
  }
  if (process.env.AGENT_GUARD_SKIP === '1') {
    console.error('[agent-guard] AGENT_GUARD_SKIP=1: checks skipped')
    return 0
  }
  if (mode === '--pre-commit') return runPreCommit()
  if (mode === '--pre-push') return runPrePush()
  if (mode === '--claude-pre') return runClaudePre()
  return runClaudePost()
}

process.exitCode = main()
