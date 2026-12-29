import { execFile } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { LookupError } from '../shared/errors.js'

// Git invokes reference-transaction even for fast-forward merges, which skip pre-merge-commit.
// Session IDs and refs are data only. Never interpolate repository data into executable code.
const hook = String.raw`#!/bin/sh
# Pitter agent team
session="$PITTER_AGENT_SESSION_ID"
test -n "$session" || session="$ORCA_AGENT_SESSION_ID"
test -n "$session" || exit 0
dir=$(dirname "$0") || exit 1
deny() { echo 'Pitter team run: merge and base branch push are disabled.' >&2; exit 1; }
participant() {
  grep -Fxq "session:$session" "$1" || { test "$?" = 1 && return 1; deny; }
}
case "$0" in
  */reference-transaction)
    test "$1" = prepared || exit 0
    case "$GIT_REFLOG_ACTION" in
      merge|merge\ *|pull|pull\ *) ;;
      *) exit 0 ;;
    esac
    for file in "$dir"/pitter-team-*.guard; do
      test -f "$file" && participant "$file" && deny
    done ;;
  */pre-push)
    while read -r local_ref local_oid remote_ref remote_oid; do
      for file in "$dir"/pitter-team-*.guard; do
        if test -f "$file" && participant "$file"; then
          grep -Fxq "base:$remote_ref" "$file" && deny
          test "$?" = 1 || deny
        fi
      done
    done ;;
esac
exit 0
`
const names = ['pre-push', 'reference-transaction']
const refused = () =>
  new LookupError(403, 'Cannot protect team Git operations. Use a local Git worktree with available default hooks.')

export type TeamGit = { dirs: string[]; bases: string[]; caller: string }

// Resolve only local tracking refs. Starting a team must not prompt for remote credentials.
export async function remoteBases(cwd: string) {
  const read = async (...args: string[]) =>
    (await promisify(execFile)('git', args, { cwd, timeout: 5000, windowsHide: true })).stdout.trimEnd()
  try {
    const names = (await read('remote')).split(/\r?\n/).filter(Boolean)
    const bases: string[] = []
    for (const name of names) {
      const prefix = 'refs/remotes/' + name + '/'
      const ref = await read('symbolic-ref', '--quiet', prefix + 'HEAD')
      if (!ref.startsWith(prefix) || ref.length === prefix.length) throw refused()
      await read('show-ref', '--verify', ref)
      bases.push(ref.slice(prefix.length))
    }
    return bases
  } catch {
    throw refused()
  }
}

export async function teamHooks(cwd: string) {
  const { stdout } = await promisify(execFile)(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-path', 'hooks', '--show-toplevel'],
    { cwd, timeout: 5000, windowsHide: true },
  )
  const [common, dir, top] = stdout.trimEnd().split(/\r?\n/)
  if (
    !common ||
    !dir ||
    !top ||
    basename(common) !== '.git' ||
    !lstatSync(common).isDirectory() ||
    resolve(dir) !== join(common, 'hooks') ||
    realpathSync(top) !== realpathSync(cwd)
  )
    throw refused()
  return join(realpathSync(common), 'hooks')
}

function checkDir(dir: string) {
  if (basename(dir) !== 'hooks' || realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw refused()
}

function removeUnused(dir: string) {
  if (readdirSync(dir).some((name) => /^pitter-team-.*\.guard$/.test(name))) return
  for (const name of names) {
    const path = join(dir, name)
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path, 'utf8') === hook) unlinkSync(path)
  }
}

export function releaseTeamGit(id: string, dirs: string[]) {
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    checkDir(dir)
    const path = join(dir, 'pitter-team-' + id + '.guard')
    if (existsSync(path)) unlinkSync(path)
    removeUnused(dir)
  }
}

export function protectTeamGit(id: string, sessions: string[], git: TeamGit) {
  const lines = [...sessions, git.caller].map((s) => 'session:' + s)
  for (const base of git.bases) {
    const branch = base.replace(/^refs\/(heads|remotes)\//, '')
    lines.push('base:refs/heads/' + branch, 'base:refs/heads/' + branch.replace(/^origin\//, ''))
  }
  if (lines.some((s) => /[\r\n\0]/.test(s))) throw refused()
  const created: string[] = []
  try {
    for (const dir of git.dirs) {
      if (!existsSync(dir)) mkdirSync(dir)
      checkDir(dir)
      writeFileSync(join(dir, 'pitter-team-' + id + '.guard'), lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
      created.push(dir)
      for (const name of names) {
        const path = join(dir, name)
        if (!existsSync(path)) writeFileSync(path, hook, { flag: 'wx', mode: 0o755 })
        if (!lstatSync(path).isFile() || readFileSync(path, 'utf8') !== hook) throw refused()
        accessSync(path, constants.X_OK)
      }
    }
  } catch {
    releaseTeamGit(id, created)
    throw refused()
  }
}
