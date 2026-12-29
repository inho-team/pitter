import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { ticket, doneTask, rig, started, worktree } from './helpers.js'

const source = `# Fix
- Goal: fix the result
- Scope: result
- User: keep the API
- Checks: \`test -s result\`

## TODOs
- [ ] 1. Fix — result must be nonempty
  - [ ] nested criterion
`
const url = 'https://github.com/demo/app/pull/4'
function fixture() {
  const r = rig()
  const root = join(r.dir, 'repo'),
    path = join(r.dir, 'worker'),
    bin = join(r.dir, 'bin')
  const plans = join(root, '.pitter/plans'),
    file = join(plans, 'fix.md')
  mkdirSync(plans, { recursive: true })
  mkdirSync(bin)
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('/usr/bin/git', args, {
      cwd,
      encoding: 'utf8',
      env: { HOME: r.dir, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' },
    }).trim()
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'commit', '-qm', 'initial', '--allow-empty')
  git(root, 'worktree', 'add', '-q', '-b', 'fix', path)
  writeFileSync(file, source)
  const script = (name: string, body: string) =>
    writeFileSync(join(bin, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o700 })
  script('codex', 'test "$4" = read-only\ncat >/dev/null\necho PASS')
  script('git', 'if test "$1" = push; then echo push >>"$HOME/actions"; exit 0; fi\nexec /usr/bin/git "$@"')
  script(
    'gh',
    `echo "$*" >>"$HOME/actions"
 if test "$1" = api; then echo '[[{"commit_id":"'"$(git rev-parse HEAD)"'","path":"result","body":"handle blanks"}]]'; exit 0; fi
 reviews='[]'
 if test -f "$HOME/review"; then
   reviews='[{"commit":{"oid":"'"$(git rev-parse HEAD)"'"},"state":"COMMENTED","body":""}]'
   mv "$HOME/review" "$HOME/seen"
 fi
 if test "$2" = merge; then touch "$HOME/merged"; if test -f "$HOME/lost"; then exit 1; fi; exit 0; fi
 state=OPEN
 if test -f "$HOME/merged"; then state=MERGED; fi
 echo '{"number":4,"url":"${url}","headRefName":"fix","baseRefName":"main","headRefOid":"'"$(git rev-parse HEAD)"'","state":"'"$state"'","isDraft":false,"reviews":'"$reviews"',"reviewDecision":"APPROVED","mergeStateStatus":"CLEAN"}'`,
  )
  const io = r.io
  io.cwd = root
  io.uuid = randomUUID
  io.env = { ...io.env, HOME: r.dir, PATH: bin + ':/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' }
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const settings = { fail: false, unknown: false, found: false, waitLost: false, wrongFile: false, allow: true }
  let id = '',
    head = '',
    previous = ''
  io.confirm = async () => settings.allow
  io.fetch = async (input, init) => {
    const endpoint = new URL(String(input)).pathname.slice('/cli/v1'.length)
    const body = JSON.parse(String(init?.body ?? '{}'))
    calls.push({ path: endpoint, body })
    const tree = { ...worktree, path, branch: 'fix', id: 'wt', isMain: false }
    const task = () => ({ ...doneTask, id, worktreeId: 'wt' })
    const answer = () => {
      switch (endpoint) {
        case '/tickets/PIT-12':
          return { ticket: { ...ticket, issue: 'https://github.com/demo/app/issues/12' } }
        case '/worktrees/current':
          return { worktree: { ...worktree, path: root } }
        case '/worktrees':
          return { worktrees: [tree] }
        case '/tasks': {
          id = 'tk_' + body.requestId
          previous = head
          writeFileSync(join(path, settings.wrongFile ? 'other' : 'result'), id)
          git(path, 'add', '.')
          git(path, 'commit', '-qm', 'mock step')
          head = git(path, 'rev-parse', 'HEAD')
          return { started: { ...started, task: task() } }
        }
        case '/tasks/' + id + '/wait':
          if (settings.waitLost) {
            settings.waitLost = false
            throw new Error('lost')
          }
          return { task: task(), timedOut: false }
        case '/git/status':
          return {
            repo: { owner: 'demo', repo: 'app' },
            branch: 'fix',
            base: 'main',
            block: null,
            lookup: settings.found ? 'found' : 'not_found',
            pr: settings.found ? { url, head: previous || head, base: 'main', state: 'open' } : null,
          }
        case '/git/review':
          if (settings.unknown) return { state: 'unknown' }
          settings.found = true
          return { state: 'created', url }
        case '/git/checks':
          if (settings.fail) {
            settings.fail = false
            return { checks: [{ name: 'build', status: 'completed', conclusion: 'failure' }] }
          }
          return { checks: [{ name: 'build', status: 'completed', conclusion: 'success' }] }
        case '/git/sweep':
          return { rows: [{ action: 'SWEEP', id: 'wt', host: 'h1', path, reason: 'removed' }] }
        default:
          throw new Error(endpoint)
      }
    }
    return Response.json(answer())
  }
  const cmd = (action: string, ...flags: string[]) => run(['plan', action, 'fix', ...flags], io)
  const approve = async () => {
    expect(await cmd('review'), r.err()).toBe(0)
    expect(await cmd('approve'), r.err()).toBe(0)
  }
  return {
    ...r,
    cmd,
    approve,
    calls,
    settings,
    file,
    script,
    head: () => head,
    actions: () => (existsSync(join(r.dir, 'actions')) ? readFileSync(join(r.dir, 'actions'), 'utf8') : ''),
  }
}

test('joining a team during approval prevents a previously started plan from merging', async () => {
  const f = fixture()
  await f.approve()
  expect(await f.cmd('run', '--ship'), f.err()).toBe(3)
  const file = join(f.dir, 'cli.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), agentTeam: true }))
  f.io.env.PITTER_AGENT_SESSION_ID = 'lead'
  let active = false
  const fetch = f.io.fetch
  f.io.fetch = async (input, init) =>
    String(input).endsWith('/agent-team')
      ? Response.json({ result: { id: active ? randomUUID() : null } })
      : fetch(input, init)
  f.io.confirm = async () => {
    active = true
    return true
  }
  expect(await f.cmd('run', '--ship', '--approve-merge', f.head()), f.err()).toBe(1)
  expect(f.err()).toMatch(/team run/i)
  expect(f.actions()).not.toContain('pr merge')
  expect(f.calls.some((x) => x.path === '/git/sweep')).toBe(false)
}, 20000)

test('blocks execution without review or when approval is refused', async () => {
  const f = fixture()
  expect(await f.cmd('run')).toBe(3)
  expect(await f.cmd('approve')).toBe(1)
  f.settings.allow = false
  expect(await f.cmd('review')).toBe(0)
  expect(await f.cmd('approve')).toBe(3)
  expect(f.calls).toEqual([])
})
test('changing an approved plan invalidates its review and a failed review cannot authorize it', async () => {
  const f = fixture()
  await f.approve()
  writeFileSync(f.file, source.replace('keep the API', 'new scope'))
  expect(await f.cmd('run')).toBe(3)
  f.script('codex', 'echo rejected')
  expect(await f.cmd('review')).toBe(1)
  expect(await f.cmd('approve')).toBe(1)
  expect(f.calls).toEqual([])
})
test('lost wait resumes the same task and disallows switching modes', async () => {
  const f = fixture()
  await f.approve()
  f.settings.waitLost = true
  expect(await f.cmd('run', '--make-pr')).toBe(1)
  expect(await f.cmd('run', '--ship')).toBe(1)
  expect(await f.cmd('run', '--make-pr', '--json'), f.err()).toBe(0)
  expect(f.calls.filter((x) => x.path === '/tasks')).toHaveLength(1)
  expect(f.calls.find((x) => x.path === '/git/review')?.body).toMatchObject({ head: f.head(), input: { push: true } })
  expect(f.out()).toContain(url)
  expect(f.actions()).toBe('')
  expect(readFileSync(f.file, 'utf8')).toBe(source.replace('[ ] 1', '[x] 1'))
})
test('unknown creation is lookup-only on retry', async () => {
  const f = fixture()
  await f.approve()
  f.settings.unknown = true
  expect(await f.cmd('run', '--make-pr')).toBe(1)
  expect(await f.cmd('run', '--make-pr')).toBe(1)
  f.settings.found = true
  expect(await f.cmd('run', '--make-pr'), f.err()).toBe(0)
  expect(f.calls.filter((x) => x.path === '/git/review')).toHaveLength(1)
})
test.each(['scope', 'check'])('blocks delivery after failed %s', async (kind) => {
  const f = fixture()
  f.settings.wrongFile = kind === 'scope'
  if (kind === 'check') writeFileSync(f.file, source.replace('test -s result', 'false'))
  await f.approve()
  expect(await f.cmd('run', '--make-pr')).toBe(1)
  expect(f.calls.some((x) => x.path.startsWith('/git/'))).toBe(false)
  expect(readFileSync(f.file, 'utf8')).toContain('[ ] 1')
})
test('CI repair uses the same tree, confirms the new head, and cleans only after merge', async () => {
  const f = fixture()
  f.settings.fail = true
  await f.approve()
  expect(await f.cmd('run', '--ship'), f.err()).toBe(3)
  expect(f.calls.filter((x) => x.path === '/tasks').map((x) => x.body.worktreeId)).toEqual([undefined, 'wt'])
  expect(f.actions()).toContain('push')
  expect(await f.cmd('run', '--ship', '--approve-merge', 'stale')).toBe(3)
  f.settings.allow = false
  expect(await f.cmd('run', '--ship', '--approve-merge', f.head())).toBe(3)
  expect(f.actions()).not.toContain('pr merge')
  expect(f.calls.some((x) => x.path === '/git/sweep')).toBe(false)
  f.settings.allow = true
  expect(await f.cmd('run', '--ship', '--approve-merge', f.head()), f.err()).toBe(0)
  expect(f.actions()).toContain('--match-head-commit ' + f.head())
  expect(f.calls.at(-1)?.body).toMatchObject({ apply: true, only: { id: 'wt', head: f.head() } })
}, 20000)
test.each([['worktree', 'sweep'], ['worktree-sweep']])('sweep defaults to preview %s', async (...cmd) => {
  const r = rig({
    replies: [() => ({ hosts: [{ id: 'h', name: 'mac', state: 'connected', isLocal: true }] }), () => ({ rows: [] })],
  })
  expect(await run([...cmd, '--repo', '/one', '--repo', '/two', '--json'], r.io)).toBe(0)
  expect(r.calls[1]?.body).toMatchObject({ apply: false, repos: ['/one', '/two'] })
})

test('orders dependent steps in a reused linked worktree and preserves a completed run', async () => {
  const f = fixture()
  const path = join(f.dir, 'worker')
  writeFileSync(f.file, source.replace('## TODOs', '## TODOs\n- [ ] 2. Finish — verify result (depends: 1)'))
  await f.approve()
  expect(await f.cmd('run', '--worktree', path), f.err()).toBe(0)
  expect(await f.cmd('run', '--worktree', path), f.err()).toBe(0)
  expect(f.calls.filter((x) => x.path === '/tasks').map((x) => [x.body.title, x.body.worktreeId])).toEqual([
    ['Fix', 'wt'],
    ['Finish', 'wt'],
  ])
  expect(f.calls.some((x) => x.path.startsWith('/git/'))).toBe(false)
  expect(readFileSync(f.file, 'utf8').match(/\[x\]/g)).toHaveLength(2)
}, 15000)

test('ignores repository-provided approval and rejects traversal or an invalid plan', async () => {
  const f = fixture()
  writeFileSync(f.file.replace('.md', '.state.json'), JSON.stringify({ reviewed: true, approved: true }))
  expect(await f.cmd('run')).toBe(3)
  expect(await run(['plan', 'show', '../fix'], f.io)).toBe(2)
  expect(await run(['plan', 'list'], f.io)).toBe(0)
  expect(await f.cmd('check')).toBe(0)
  writeFileSync(f.file, source.replace('Fix — result', 'Fix — ../other.ts'))
  expect(await f.cmd('check')).toBe(1)
  expect(f.calls).toEqual([])
})

test('a lost merge response resumes by reading the PR without issuing a second merge', async () => {
  const f = fixture()
  await f.approve()
  expect(await f.cmd('run', '--ship', '--json')).toBe(3)
  expect(f.out()).toContain(url)
  writeFileSync(join(f.dir, 'lost'), '')
  expect(await f.cmd('run', '--ship', '--approve-merge', f.head())).toBe(1)
  expect(f.calls.some((x) => x.path === '/git/sweep')).toBe(false)
  expect(await f.cmd('run', '--ship'), f.err()).toBe(0)
  expect(f.actions().match(/pr merge/g)).toHaveLength(1)
  expect(f.calls.filter((x) => x.path === '/git/sweep')).toHaveLength(1)
}, 15000)

test('untrusted inline review feedback goes back to the same worktree before approval', async () => {
  const f = fixture()
  await f.approve()
  writeFileSync(join(f.dir, 'review'), '')
  expect(await f.cmd('run', '--ship'), f.err()).toBe(3)
  const tasks = f.calls.filter((c) => c.path === '/tasks')
  expect(tasks).toHaveLength(2)
  expect(tasks[1]?.body.worktreeId).toBe('wt')
  expect(tasks[1]?.body.body).toContain('handle blanks')
  expect(f.actions()).not.toContain('pr merge')
}, 15000)

test('links the issue to the plan task and PR and marks done only after merge', async () => {
  const f = fixture()
  await f.approve()
  expect(await f.cmd('run', '--ship', '--ticket', 'PIT-12'), f.err()).toBe(3)
  expect(f.calls.find((x) => x.path === '/tasks')?.body).toMatchObject({ ticket: 'PIT-12', group: 'PIT-12' })
  expect(f.calls.find((x) => x.path === '/git/review')?.body).toMatchObject({
    input: { body: expect.stringContaining('https://github.com/demo/app/issues/12') },
  })
  const changes = () => f.calls.filter((x) => x.path === '/tickets/PIT-12' && x.body.status).map((x) => x.body)
  expect(changes()).toEqual([{ link: url, status: 'review' }])
  expect(await f.cmd('run', '--ship', '--approve-merge', f.head()), f.err()).toBe(0)
  expect(changes().at(-1)).toEqual({ link: url, status: 'done' })
  expect(f.calls.at(-1)?.path).toBe('/git/sweep')
}, 20000)

test('a reviewed plan cannot publish a later repair without approval for that commit', async () => {
  const f = fixture()
  f.settings.fail = true
  await f.approve()
  f.settings.allow = false
  expect(await f.cmd('run', '--ship'), f.err()).toBe(3)
  expect(f.calls.filter((x) => x.path === '/tasks')).toHaveLength(2)
  expect(f.actions()).not.toContain('push')
  expect(f.err()).toContain(f.head())
  f.settings.allow = true
  expect(await f.cmd('run', '--ship'), f.err()).toBe(3)
  expect(f.actions().match(/push/g)).toHaveLength(1)
  expect(f.calls.filter((x) => x.path === '/tasks')).toHaveLength(2)
}, 20000)
