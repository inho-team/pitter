import { expect, test } from 'vitest'
import { desktopAlerts } from '../src/notify.js'

test('does not show when the window is in front, shows otherwise, and opens the window on click', () => {
  let focused = true
  const shown: { title: string; body: string }[] = []
  let opened = 0
  const alert = desktopAlerts({
    focused: () => focused,
    show: (n, onClick) => {
      shown.push(n)
      onClick()
    },
    open: () => opened++,
  })
  alert({ title: 'Seoha needs you', body: 'Open Pitter to answer.', tag: 's' })
  expect(shown).toEqual([])
  focused = false
  alert({ title: 'Seoha needs you', body: 'Open Pitter to answer.', tag: 's' })
  expect(shown).toEqual([{ title: 'Seoha needs you', body: 'Open Pitter to answer.' }])
  expect(opened).toBe(1)
})

test('a focused window can receive an alert for a different session', () => {
  const shown: string[] = []
  const alert = desktopAlerts({ focused: () => true, show: (n) => void shown.push(n.title), open: () => {} })
  alert({ title: 'Other session', body: 'Done', tag: 's', sessionAlert: true })
  expect(shown).toEqual(['Other session'])
})

test('clicking a CI notification passes only a valid opaque target to the window', () => {
  const opened: (string | undefined)[] = []
  const notify = desktopAlerts({
    focused: () => false,
    show: (_, click) => click(),
    open: (t) => opened.push(t),
  })
  const target = 'a'.repeat(64)
  for (const checksTarget of [target, '../settings', undefined])
    notify({ title: 'CI', body: 'Failed', tag: 'ci-' + target + '-abc', target: { checksTarget } })
  expect(opened).toEqual([target, undefined, undefined])
})

test('replaces by tag and ignores delayed callbacks from the old notification', () => {
  const shown: { click: () => void; close: () => void }[] = [],
    closed: number[] = [],
    opened: (string | undefined)[] = []
  const notify = desktopAlerts({
    focused: () => false,
    show: (_, click, close) => {
      const index = shown.push({ click, close }) - 1
      return { close: () => closed.push(index) }
    },
    open: (_, query) => opened.push(query),
  })
  const base = { title: 'x', body: 'y', tag: 'same' }
  notify({ ...base, target: { run: 'old' } })
  notify({ ...base, target: { session: { hostId: 'h', sessionId: 's/1' } } })
  shown[0]!.close()
  shown[0]!.click()
  shown[1]!.click()
  notify({ ...base, target: { approvalId: 'a' } })
  shown[2]!.close()
  notify({ ...base, target: { terminal: { hostId: 'h', terminalId: 't' } } })
  shown[3]!.click()
  expect(closed).toEqual([0])
  expect(opened).toEqual(['sessionHost=h&session=s%2F1', 'terminalHost=h&terminal=t'])
})
test('opens approval, run, space and usage by opaque id', () => {
  const opened: (string | undefined)[] = []
  const notify = desktopAlerts({
    focused: () => false,
    show: (_, click) => click(),
    open: (_, query) => opened.push(query),
  })
  for (const target of [{ approvalId: 'a' }, { run: 'r' }, { space: 'sp' }, { usage: true as const }])
    notify({ title: 'x', body: '', tag: 'one', target })
  notify({ title: 'x', body: '', tag: 'digest', target: { assistant: 'digest' } })
  expect(opened).toEqual(['approval=a', 'run=r', 'space=sp', 'usage=1', 'assistant=1'])
})
