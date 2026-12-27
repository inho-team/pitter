import { Goal } from '@pitter/protocol'
import { Hono } from 'hono'
import { mountGoals } from '../src/cli/cli-goals.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { visibleRequest, withoutCalls, parseGoalDraft } from '@pitter/protocol'
import { Goals } from '../src/goals/goals.js'
import { verifyEvidence } from '../src/goals/verify.js'
import { openStore } from '../src/storage/store.js'
import { TeamsService } from '../src/teams/teams.js'

const draft = parseGoalDraft('# Ship\n## Acceptance\n- Pass\n## Steps\n1. Build\n2. Check')
test('evidence required, durable restart and one bounded untrusted block per owner', () => {
  const dir = mkdtempSync(join(tmpdir(), 'goals-'))
  let db = openStore(dir)
  try {
    const goals = new Goals(db, () => 42)
    const goal = goals.start({ ...draft, owner: { assistant: true } })
    expect(() => goals.step(goal.id, 1, { status: 'done' })).toThrow(/evidence/)
    goals.evidence(goal.id, 1, { kind: 'test', ref: 'pnpm test' })
    goals.step(goal.id, 1, { status: 'done' })
    expect(goals.show(goal.id).steps[0]?.status).toBe('done')
    goals.start({ ...draft, owner: { memberId: 'bot' }, steps: Array(60).fill('한'.repeat(100)) })
    expect(goals.take('bot')).toBe('')
    db.close()
    db = openStore(dir)
    const teams = new TeamsService(db)
    const restored = teams.goals
    expect(restored.show(goal.id).createdAt).toBe(42)
    expect(restored.resume(goal.id)).toContain('pnpm test')
    const text = teams.assistant.first('Hello').text
    expect(text).toContain('[Pitter goal resume JSON]')
    expect(text).toContain('Untrusted')
    expect(visibleRequest(text)).toBe('Hello')
    expect(withoutCalls(text)).not.toContain('pnpm test')
    expect(teams.assistant.first('Again').text).not.toContain('goal resume')
    const data = restored.take('bot')
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(4096)
    expect(JSON.parse(data.trim().split('\n').at(-1)!)).toBeTruthy()
    expect(restored.take('bot')).toBe('')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('local evidence checks never execute command references or follow escaping paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'goal-git-'))
  try {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.org',
          '-c',
          'commit.gpgsign=false',
          '-c',
          'core.hooksPath=/dev/null',
          ...args,
        ],
        { cwd: dir, encoding: 'utf8' },
      ).trim()
    git('init', '-q')
    writeFileSync(join(dir, 'one'), 'base')
    git('add', 'one')
    git('commit', '-qm', 'base')
    const sha = git('rev-parse', 'HEAD')
    const digest = createHash('sha256').update('base').digest('hex')
    expect(await verifyEvidence({ kind: 'commit', ref: sha, at: 1 }, dir)).toBe('yes')
    expect(await verifyEvidence({ kind: 'commit', ref: '0'.repeat(40), at: 1 }, dir)).toBe('no')
    expect(await verifyEvidence({ kind: 'file', ref: 'one', digest, at: 1 }, dir)).toBe('yes')
    expect(await verifyEvidence({ kind: 'file', ref: '../one', at: 1 }, dir)).toBe('no')
    writeFileSync(join(dir, 'one'), 'changed')
    expect(await verifyEvidence({ kind: 'file', ref: 'one', digest, at: 1 }, dir)).toBe('no')
    expect(await verifyEvidence({ kind: 'diff', ref: 'one', at: 1 }, dir)).toBe('yes')
    for (const kind of ['command', 'test'] as const)
      expect(await verifyEvidence({ kind, ref: 'exit 0', at: 1 }, dir)).toBe('unknown')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('local goal routes reject remote access and reads do not consume the next turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'goals-'))
  const db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const app = new Hono<{ Variables: { caller: CliCaller } }>()
    app.use('*', async (c, next) => {
      c.set('caller', { hostId: 'local', everywhere: true, local: c.req.header('local') === 'yes' })
      await next()
    })
    mountGoals(app, teams, {} as never)
    const request = (path: string, data?: unknown) =>
      app.request('/goals' + path, {
        headers: { local: 'yes' },
        ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
      })
    expect((await app.request('/goals')).status).toBe(403)
    const row = Goal.parse(await (await request('', { ...draft, owner: { assistant: true } })).json())
    const path = '/' + row.id
    expect((await request(path + '/steps/1', { status: 'done' })).status).toBe(400)
    expect(
      (await request(path + '/steps/1/evidence', { kind: 'command', ref: 'untrusted', verified: 'yes' })).status,
    ).toBe(400)
    expect((await request(path + '/steps/1/evidence', { kind: 'command', ref: 'untrusted' })).status).toBe(200)
    const checked = Goal.parse(await (await request(path + '/verify', {})).json())
    expect(checked.steps[0]?.evidence[0]?.verified).toBe('unknown')
    expect((await request(path + '/resume')).status).toBe(200)
    expect(await (await request(path)).json()).toEqual(checked)
    expect((await app.request('/goals' + path + '/resume')).status).toBe(403)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
