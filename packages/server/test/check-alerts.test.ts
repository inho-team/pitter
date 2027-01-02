import { appAlertText, DEFAULT_SETTINGS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { setup } from './alert-fixture.js'

test('CI alerts respect settings, share a PR/head deduplication key and keep paths off lock screens', () => {
  const { a, sent, desktop, advance } = setup()
  const ref = { hostId: 'h', worktreeId: '/private/work' }
  const failed = {
    project: 'pitter',
    branch: 'feat/push',
    pr: { number: 123, failing: ['CI / test'], failed: 1, total: 5 },
  }
  const passed = { ...failed, pr: { ...failed.pr, failing: [], failed: 0 } }
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', passed)
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', failed)
  advance(600000)
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', failed)
  expect(sent).toHaveLength(1)
  expect(desktop).toHaveLength(1)
  expect(sent[0]?.tag).not.toContain('private')
  const text = { title: '[pitter · feat/push #123] ❌ PR checks failed', body: 'CI / test · 1 of 5 failed' }
  expect(appAlertText('en', sent[0]!)).toEqual(text)
  expect(desktop[0]).toMatchObject({ ...text, target: { checksTarget: sent[0]!.checksTarget } })
  expect(JSON.stringify([sent, desktop])).not.toMatch(/example\.com|private/)
  const off = setup({ notify: { ...DEFAULT_SETTINGS.notify, prChecks: false } })
  off.a.onChecks(ref, 'pr', 'abc', failed)
  expect(off.sent).toHaveLength(0)
  const both = setup({ notify: { ...DEFAULT_SETTINGS.notify, prPassed: true } })
  both.a.onChecks(ref, 'pr', 'abc', passed)
  both.a.onChecks(ref, 'pr', 'abc', failed)
  expect(both.sent.map((a) => a.kind)).toEqual(['prPassed'])
})
