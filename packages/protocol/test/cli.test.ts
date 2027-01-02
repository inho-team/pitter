import { expect, test } from 'vitest'
import { CliBrowserCreate, CliTerminalSend, CliTicketCreate, CliTicketUpdate, parseTicketKey } from '../src/index.js'

test('ticket keys accept only PIT-n and the old KRL-n, case-insensitively', () => {
  expect(parseTicketKey('PIT-12')).toBe(12)
  expect(parseTicketKey('pit-1')).toBe(1)
  expect(parseTicketKey('KRL-12')).toBe(12)
  for (const bad of ['PIT-0', 'PIT-01', '12', 'PIT-', 'ENG-1', 'PIT-1x', 'PIT-99999999999999999999'])
    expect(parseTicketKey(bad), bad).toBeUndefined()
})

test('a browser space accepts an old ticket key and corrects it to the new key', () => {
  expect(CliBrowserCreate.parse({ name: 'a', ticket: 'KRL-3' }).ticket).toBe('PIT-3')
  expect(CliBrowserCreate.parse({ name: 'a', ticket: 'PIT-3' }).ticket).toBe('PIT-3')
  expect(CliBrowserCreate.safeParse({ name: 'a', ticket: 'ENG-3' }).success).toBe(false)
})

test('the CLI accepts classification and assignment but rejects invalid states and direct edits to protected fields', () => {
  expect(CliTicketCreate.safeParse({ title: 'a', body: 'b' }).success).toBe(true)
  expect(CliTicketCreate.safeParse({ title: ' ' }).success).toBe(false)
  expect(CliTicketCreate.safeParse({ title: 'a', body: 'x'.repeat(8001) }).success).toBe(false)
  expect(
    CliTicketCreate.safeParse({ title: 'a', status: 'done', tag: 'QA', assignee: 'Min', roomId: 'r', teamId: 't' })
      .success,
  ).toBe(true)
  expect(CliTicketCreate.safeParse({ title: 'a', status: 'unknown' }).success).toBe(false)
  expect(CliTicketCreate.safeParse({ title: 'a', assigneeId: 'm1' }).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ tag: 'release', assignee: 'm1' }).success).toBe(true)
  expect(CliTicketUpdate.safeParse({ tag: 'x'.repeat(25) }).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ assignee: ' ' }).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ status: 'review' }).success).toBe(true)
  expect(CliTicketUpdate.safeParse({ link: '' }).success).toBe(true)
  expect(CliTicketUpdate.safeParse({}).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ title: 'x', body: 'y', worktreeId: 'w', host: 'mac' }).success).toBe(true)
  for (const only of [{ host: 'mac' }, { me: 's1' }, { title: ' ' }])
    expect(CliTicketUpdate.safeParse(only).success).toBe(false)
  for (const fixed of [{ source: 'cli' }, { order: 1 }, { assigneeId: 'm1' }])
    expect(CliTicketUpdate.safeParse({ status: 'review', ...fixed }).success).toBe(false)
})

test('terminal input is text with Enter, or a single Ctrl+C', () => {
  const ok = (v: unknown) => CliTerminalSend.safeParse(v).success
  expect(ok({ text: 'ls', enter: true, interrupt: false })).toBe(true)
  expect(ok({ text: ' ', enter: false, interrupt: false })).toBe(true)
  expect(ok({ enter: true, interrupt: false })).toBe(true)
  expect(ok({ enter: false, interrupt: true })).toBe(true)
  for (const bad of [
    { enter: false, interrupt: false },
    { enter: true, interrupt: true },
    { text: 'ls', enter: false, interrupt: true },
    { text: '', enter: true, interrupt: false },
    { text: 'a\nb', enter: true, interrupt: false },
    { text: '\u001b[A', enter: false, interrupt: false },
  ])
    expect(ok(bad), JSON.stringify(bad)).toBe(false)
})
