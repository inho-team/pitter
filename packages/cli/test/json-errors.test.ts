// With --json, a command that fails tells the reason in JSON too, not only in text.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, REQUEST, rig, TOKEN } from './helpers.js'

const missing = { code: 'not_found', message: 'No such task.' }
const parsed = (out: string) => {
  expect(out.trim().split('\n')).toHaveLength(1)
  return JSON.parse(out)
}

test('a failed lookup prints its code in JSON and one line on stderr', async () => {
  const r = rig({ status: 404, reply: missing })
  expect(await run(['task', 'show', `tk_${REQUEST}`, '--json'], r.io)).toBe(1)
  expect(parsed(r.out())).toMatchObject({ ok: false, error: { ...missing, status: 404 } })
  expect(r.err()).toBe('error: not_found: No such task.\n')
})

test('plain text is unchanged without --json', async () => {
  const r = rig({ status: 404, reply: missing })
  expect(await run(['task', 'show', `tk_${REQUEST}`], r.io)).toBe(1)
  expect(r.out()).toBe('')
  expect(r.err()).toBe('No such task.\n')
})

test.each(['user_in_control', 'waiting_approval'])('%s keeps exit code 3 and says to wait', async (code) => {
  const r = rig({ status: 409, reply: { code, message: 'Not now.' } })
  expect(await run(['ticket', 'list', '--json'], r.io)).toBe(3)
  expect(parsed(r.out()).error).toMatchObject({ code, nextSteps: [expect.stringContaining('Wait')] })
})

test('an unknown result gives the command that repeats the same request', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  const body = join(r.dir, 'my message.md')
  writeFileSync(body, 'Hello')
  expect(await run(['session', 'send', 's1', '--body-file', body, '--json'], r.io)).toBe(1)
  const { error } = parsed(r.out())
  expect(error.code).toBe('outcome_unknown')
  expect(error.nextSteps).toEqual([`pitter session send s1 --body-file '${body}' --json --retry ${REQUEST}`])

  const other = REQUEST.replace(/1$/, '2')
  const second = rig({ fail: netError('ECONNRESET') })
  expect(await run(['session', 'send', 's1', '--body-file', body, '--retry', other, '--json'], second.io)).toBe(1)
  expect(parsed(second.out()).error.nextSteps).toEqual([
    `pitter session send s1 --body-file '${body}' --json --retry ${other}`,
  ])
})

test('steps from the server reach both JSON and text', async () => {
  const reply = {
    code: 'conflict',
    message: 'Already closed.',
    nextSteps: ['pitter task list'],
    data: { state: 'closed' },
  }
  const machine = rig({ status: 409, reply })
  expect(await run(['ticket', 'list', '--json'], machine.io)).toBe(1)
  expect(parsed(machine.out()).error).toEqual({ ...reply, status: 409 })
  const person = rig({ status: 409, reply })
  expect(await run(['ticket', 'list'], person.io)).toBe(1)
  expect(person.err()).toBe('Already closed.\nNext: pitter task list\n')
})

test('a malformed extra field does not hide the error, and the token never appears', async () => {
  const reply = { code: 'conflict', message: `Bad ${TOKEN}`, nextSteps: 'x', data: { seen: TOKEN } }
  const r = rig({ status: 409, reply })
  expect(await run(['ticket', 'list', '--json'], r.io)).toBe(1)
  expect(parsed(r.out()).error).toMatchObject({ code: 'conflict', message: 'Bad <token>' })
  expect(r.out() + r.err()).not.toContain(TOKEN)
})

test('--error json covers failures too, and --json after -- does not ask for JSON', async () => {
  const r = rig({ noFile: true })
  expect(await run(['ticket', 'list', '--error', 'json'], r.io)).toBe(1)
  expect(parsed(r.out())).toMatchObject({ ok: false, error: { code: 'failed' } })
  const plain = rig({ status: 404, reply: missing })
  expect(await run(['ticket', 'show', '--', '--json'], plain.io)).not.toBe(0)
  expect(plain.out()).toBe('')
})
