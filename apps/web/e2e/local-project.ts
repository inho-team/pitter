import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import type { HostSummary, TreeRepo } from '@pitter/protocol'
import { E2E_PORT, E2E_SCRATCH, E2E_TOKEN } from './real-env.js'

export const REPO = 'pitter-conformance'
export const REMOTE = 'inho-team/' + REPO
export const scratchBranch = E2E_SCRATCH + 'local'
const prefix = 'pitter-web-' + E2E_PORT + '-'
const temporary = realpathSync(tmpdir())

function environment() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  return env
}

export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    env: {
      ...environment(),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

export function createProject(review = false) {
  const root = mkdtempSync(join(temporary, prefix))
  const repo = join(root, REPO)
  const scratch = join(root, scratchBranch)
  const dispose = () => rmSync(root, { recursive: true, force: true })
  try {
    if (review)
      execFileSync('gh', ['repo', 'clone', REMOTE, REPO, '--', '--branch', 'main'], {
        cwd: root,
        env: environment(),
        stdio: 'ignore',
      })
    else git(root, 'init', '--initial-branch=main', REPO)
    git(repo, 'config', 'user.name', 'Pitter Tests')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'commit.gpgSign', 'false')
    git(repo, 'config', 'core.hooksPath', join(root, 'no-hooks'))
    if (!review) {
      writeFileSync(join(repo, 'README.md'), '# Test project\n')
      git(repo, 'add', 'README.md')
      git(repo, 'commit', '-m', 'test: create fixture')
    }
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '/.pitter/\n', { flag: 'a' })
    git(repo, 'worktree', 'add', '-b', scratchBranch, scratch, 'main')
    writeFileSync(join(root, 'run'), process.env.PITTER_E2E_RUN ?? '')
    return { root, repo, scratch, dataDir: join(root, 'profile'), dispose }
  } catch (e) {
    dispose()
    throw e
  }
}

export async function tree(url = 'http://127.0.0.1:' + E2E_PORT) {
  const get = async (path: string) => {
    const response = await fetch(url + '/api/v1/hosts' + path, {
      headers: { authorization: 'Bearer ' + E2E_TOKEN },
      redirect: 'error',
    })
    if (!response.ok) throw Error('Cannot read the test host.')
    return response.json()
  }
  const host = ((await get('')) as HostSummary[]).find((h) => h.isLocal)
  if (!host) throw Error('No local host.')
  const repos = (await get('/' + encodeURIComponent(host.id) + '/tree')) as TreeRepo[]
  const repo = repos.find((r) => r.name === REPO)
  const path = repo?.worktrees.find((w) => w.isMain)?.rootPath
  if (!repo || !path) throw Error('No local test project.')
  const root = dirname(realpathSync(path))
  if (
    dirname(root) !== temporary ||
    !basename(root).startsWith(prefix) ||
    !process.env.PITTER_E2E_RUN ||
    readFileSync(join(root, 'run'), 'utf8') !== process.env.PITTER_E2E_RUN
  )
    throw Error('Unexpected test directory.')
  return { root, hostId: host.id, worktrees: repo.worktrees }
}

export async function findCheckout(branch: string) {
  const { root, worktrees } = await tree()
  const target = worktrees.find((w) => !w.isMain && w.branch === branch)
  if (!target) return
  if (!target.rootPath || dirname(realpathSync(target.rootPath)) !== root) throw Error('Unexpected test worktree.')
  return { ...target, path: target.rootPath }
}

export async function scratchCheckout() {
  const checkout = await findCheckout(scratchBranch)
  if (!checkout) throw Error('Missing test worktree.')
  return checkout
}
