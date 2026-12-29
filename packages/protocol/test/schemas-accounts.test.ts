import { describe, expect, it } from 'vitest'
import {
  ExtensionAct,
  PASSWORD_CSV_BYTES,
  MailAccountCreate,
  PasswordAct,
  MailAccountUpdate,
  MailFailure,
  MailAccountState,
} from '../src/index.js'

const profile = 'default'
const id = 'a'.repeat(32)
const page = 'page'
const anchor = { x: 0, y: 0, width: 1, height: 1 }
describe('extensions.ts', () => {
  const actions = [
    { do: 'list', profile },
    { do: 'use', profile, on: true },
    { do: 'store', profile, input: id },
    { do: 'import', profile, source: 'chrome', from: 'default' },
    { do: 'storePage', profile },
    { do: 'unpacked', profile },
    { do: 'enable', profile, id, on: false },
    { do: 'remove', profile, id },
    { do: 'reload', profile, id },
    { do: 'review', profile, id },
    { do: 'options', profile, id },
    { do: 'bar', page },
    { do: 'pin', profile, id, on: true },
    { do: 'press', page, id, anchor },
    { do: 'menu', profile, id },
    { do: 'menuClick', token: 'token', id, key: 'key' },
    { do: 'panels' },
    { do: 'panelShown', panel: 'panel', page },
    { do: 'panelClose', panel: 'panel' },
    { do: 'answer', requestId: 'r', ok: false },
  ] satisfies ExtensionAct[]
  it.each(actions)('accepts $do only with declared fields', (action) => {
    expect(ExtensionAct.safeParse(action).data).toEqual(action)
    expect(ExtensionAct.safeParse({ ...action, extra: 1 }).success).toBe(false)
  })
  it.each(['remove', 'reload', 'review'])('accepts legacy %s requests without a profile', (op) => {
    const action = { do: op, id }
    expect(ExtensionAct.safeParse(action).data).toEqual(action)
  })
  it('covers every extension action', () => {
    expect(actions.map((a) => a.do).sort()).toEqual(ExtensionAct.options.map((o) => o.shape.do.value).sort())
  })
  it.each([
    { do: 'unknown' },
    { do: 'list' },
    { do: 'remove', id, profile: '' },
    { do: 'reload', id, profile: 'a'.repeat(101) },
    { do: 'remove', profile, id: 'z'.repeat(32) },
    { do: 'press', page, id, anchor: { ...anchor, width: -1 } },
  ])('rejects %j', (action) => expect(ExtensionAct.safeParse(action).success).toBe(false))
})
describe('passwords.ts', () => {
  it('sets the import size to one MiB', () => expect(PASSWORD_CSV_BYTES).toBe(1024 * 1024))
  it('PasswordAct requires a profile for bulk removal', () => {
    expect(PasswordAct.safeParse({ do: 'removeAll', profile }).success).toBe(true)
    expect(PasswordAct.safeParse({ do: 'removeAll' }).success).toBe(false)
    expect(PasswordAct.safeParse({ do: 'removeAll', profile, id }).success).toBe(false)
  })
  it('PasswordAct validates save decisions', () => {
    expect(PasswordAct.safeParse({ do: 'answer', id, to: 'dismiss', username: 'user' }).success).toBe(true)
    expect(PasswordAct.safeParse({ do: 'answer', id, to: 'yes', username: 'user' }).success).toBe(false)
  })
  const login = { do: 'add', profile, site: 'example.org', username: 'test', note: '' }
  it('PasswordAct limits password length', () => {
    expect(PasswordAct.safeParse({ ...login, password: 'x'.repeat(1000) }).success).toBe(true)
    expect(PasswordAct.safeParse({ ...login, password: 'x'.repeat(1001) }).success).toBe(false)
  })
})
describe('mail.ts', () => {
  const account = {
    provider: 'gmail',
    address: 'user@example.org',
    password: ' ab cd ',
    label: ' Inbox ',
    color: '#012AbC',
  }
  it.each(['gmail', 'naver'])('normalizes %s credentials and labels', (provider) => {
    expect(MailAccountCreate.safeParse({ ...account, provider }).data).toEqual({
      ...account,
      provider,
      password: 'abcd',
      label: 'Inbox',
    })
  })
  it.each([
    { provider: 'gmal' },
    { address: 'user' },
    { password: '  ' },
    { password: undefined },
    { color: '#abc' },
    { label: ' ' },
  ])('rejects invalid account fields %j', (patch) =>
    expect(MailAccountCreate.safeParse({ ...account, ...patch }).success).toBe(false),
  )
  it('MailAccountUpdate only accepts mutable fields', () => {
    expect(MailAccountUpdate.safeParse({ label: 'New' }).success).toBe(true)
    expect(MailAccountUpdate.safeParse({ address: account.address }).success).toBe(false)
    expect(MailAccountUpdate.safeParse({ label: 'x'.repeat(41) }).success).toBe(false)
  })
  it('MailFailure accepts known errors', () => {
    expect(MailFailure.safeParse('tls').success).toBe(true)
    expect(MailFailure.safeParse('invalid').success).toBe(false)
  })
  it('MailAccountState requires a defined state', () => {
    expect(MailAccountState.safeParse('auth_failed').success).toBe(true)
    expect(MailAccountState.safeParse('failed').success).toBe(false)
  })
})
