import { expect, test } from 'vitest'
import { evaluatePolicy, fallbackPolicy, overridePolicy, type Policy } from '../src/shared/permission-policy.js'

const broad = [{ action: '*', decision: 'allow' }] as const
const deny = [{ action: '*', decision: 'deny' }] as const
const ask = [{ action: '*', decision: 'ask' }] as const

test.each([
  'artifact.publish',
  'task.handoff',
  'external.write',
  'external.send',
  'channel.send',
  'email.send',
  'action.pr',
  'action.http',
  'api.write',
  'browser.submit',
  'worktree.delete',
  'future.operation',
])('requires an explicit grant for %s', (action) => {
  const request = { action }
  const named = [{ action, decision: 'allow' }] as const
  expect(evaluatePolicy(broad, request)).toBe('ask')
  expect(evaluatePolicy([{ action: action.split('.')[0] + '.*', decision: 'allow' }], request)).toBe('ask')
  expect(evaluatePolicy(named, request)).toBe('allow')
  expect(evaluatePolicy([...named, ...deny], request)).toBe('deny')
  expect(evaluatePolicy([...named, ...ask], request)).toBe('ask')
  expect(evaluatePolicy(overridePolicy(deny, broad), request)).toBe('deny')
  expect(evaluatePolicy(fallbackPolicy(ask, broad), request)).toBe('ask')
  expect(evaluatePolicy(fallbackPolicy(ask, named), request)).toBe('allow')
})

test('override takes the last matching rule while fallback only resolves undecided requests', () => {
  const request = { action: 'session.read' }
  const other = [{ action: 'git.status', decision: 'allow' }] as const
  expect(evaluatePolicy([], request)).toBe('ask')
  expect(evaluatePolicy(overridePolicy(deny, broad), request)).toBe('allow')
  expect(evaluatePolicy(overridePolicy(broad, other), request)).toBe('allow')
  expect(evaluatePolicy(overridePolicy(broad, ask), request)).toBe('ask')
  expect(evaluatePolicy(fallbackPolicy(deny, broad), request)).toBe('deny')
  expect(evaluatePolicy(fallbackPolicy(broad, deny), request)).toBe('allow')
  expect(evaluatePolicy(fallbackPolicy(ask, broad), request)).toBe('allow')
  expect(evaluatePolicy(fallbackPolicy([], deny), request)).toBe('deny')
  expect(evaluatePolicy(overridePolicy(deny, fallbackPolicy(other, [])), request)).toBe('deny')
  expect(evaluatePolicy([...broad, { action: 'session.*', decision: 'deny' }], request)).toBe('deny')
})

test.each(['file.read', 'file.edit', 'file.external'])(
  '%s follows the target volume rather than the server',
  (action) => {
    const rules = (path: string): Policy => [
      { action, decision: 'allow' },
      { action, path, decision: 'deny' },
    ]
    const path = '/Users/Me/.PITTER/config'
    const policy = rules('/users/me/.pitter/config')
    expect(evaluatePolicy(policy, { action, file: { platform: 'darwin', path } })).toBe('deny')
    expect(evaluatePolicy(policy, { action, file: { platform: 'darwin', path, caseSensitive: true } })).toBe('allow')
    expect(evaluatePolicy(policy, { action, file: { platform: 'posix', path } })).toBe('allow')
    expect(evaluatePolicy(policy, { action, file: { platform: 'linux', path, caseSensitive: false } })).toBe('deny')
    expect(evaluatePolicy(policy, { action, file: { platform: 'linux', path: '/users/me/.pitter/./config' } })).toBe(
      'deny',
    )
    const windows = rules('c:/users/me/.pitter/config')
    const file = { platform: 'win32', path: 'C:\\Users\\Me\\.PITTER\\config' } as const
    expect(evaluatePolicy(windows, { action, file })).toBe('deny')
    expect(evaluatePolicy(windows, { action, file: { ...file, caseSensitive: true } })).toBe('allow')
    expect(evaluatePolicy(windows, { action, file: { ...file, path: file.path + '-other' } })).toBe('allow')
    expect(evaluatePolicy(broad, { action, file })).toBe(action === 'file.external' ? 'ask' : 'allow')
  },
)

test('ambiguous file targets cannot be authorized by an unrestricted default', () => {
  expect(evaluatePolicy(broad, { action: 'file.read' })).toBe('deny')
  for (const path of [
    'C:relative',
    '/root',
    'C:\\folder\\config.',
    'C:\\file:stream',
    '\\\\?\\C:\\name',
    'C:\\file\0',
  ]) {
    expect(evaluatePolicy(broad, { action: 'file.edit', file: { platform: 'win32', path } })).toBe('deny')
  }
})

test('matches a Windows network share with a dotted host and mixed separators', () => {
  const policy: Policy = [{ action: 'file.read', path: '//files.example.test/share/Reports/', decision: 'allow' }]
  const file = { platform: 'win32', path: '\\\\FILES.EXAMPLE.TEST\\share\\reports' } as const
  expect(evaluatePolicy(policy, { action: 'file.read', file })).toBe('allow')
  expect(evaluatePolicy(policy, { action: 'file.read', file: { ...file, path: file.path + '-other' } })).toBe('ask')
})
