import { expect, test } from 'vitest'
import { ToDaemon } from '../src/protocol.js'

import { createHmac } from 'node:crypto'
import { acceptResume, resumeLaunch, sessionInfo } from '../src/resume.js'
import { SequenceGate } from '../src/sequence-gate.js'
import type { SavedSession } from '../src/session-types.js'
import { planRestore } from '../src/restore.js'

const create = { type: 'create', reqId: 'r', cwd: '/work', cols: 80, rows: 24 }
test('create rejects shell text, extra options and untrusted executables', () => {
  for (const command of [
    'codex resume abc',
    ['sh', '-c', 'id'],
    ['codex', 'resume', '--last'],
    ['claude', '--resume', 'a;b'],
    ['codex', 'resume', 'id', '--dangerous'],
    ['codex', 'resume', 'x\n'],
  ]) {
    expect(ToDaemon.safeParse({ ...create, command }).success).toBe(false)
  }
})

test('only a fresh signed report for this terminal survives lost recovery, without exposing the key', () => {
  const saved: SavedSession = {
    ...resumeLaunch().fields,
    id: 't',
    pid: 1,
    hostPid: 2,
    ptyId: 3,
    alive: true,
    cols: 88,
    rows: 25,
    gap: false,
    cwd: '/work',
    shell: 'sh',
    createdAt: '',
  }
  const now = 100000
  const argv = ['codex', 'resume', 'abc']
  function report(command: unknown = argv, at = now, key = saved.resumeKey!) {
    const payload = JSON.stringify([at, command])
    const mac = createHmac('sha256', key).update(payload).digest('hex')
    return `\x1b]7577;${mac};${payload}\x07`
  }
  for (const text of [
    report(argv, now, 'wrong'),
    report(argv, now - 60001),
    report(argv, now + 60001),
    report(['sh', '-c', 'ls']),
    report().replace('abc', 'def'),
    report().slice(0, -1),
  ]) {
    expect(acceptResume(saved, text, now)).toBe(false)
    expect(saved.resume).toBeUndefined()
  }
  const gate = new SequenceGate()
  expect(acceptResume(saved, gate.push(Buffer.from(report().slice(0, 80))).toString(), now)).toBe(false)
  expect(acceptResume(saved, gate.push(Buffer.from(report().slice(80))).toString(), now)).toBe(true)
  expect(acceptResume(saved, report(), now)).toBe(false)
  const { lost } = planRestore([JSON.parse(JSON.stringify(saved))], {
    pid: 3,
    nextPtyId: 1,
    sessions: [],
    exitedSessions: [],
  })
  const info = sessionInfo({ ...lost[0]!, alive: false, gap: true })
  expect(info).toMatchObject({ resume: argv, alive: false, gap: true })
  expect(info).not.toHaveProperty('resumeKey')
  expect(info).not.toHaveProperty('resumeAt')
})

test('only an explicit command selects a direct executable and argv', () => {
  expect(resumeLaunch().program).toBeUndefined()
  expect(resumeLaunch(['claude', '--resume', 'abc'], (name) => '/bin/' + name).program).toEqual({
    file: '/bin/claude',
    args: ['--resume', 'abc'],
  })
})
