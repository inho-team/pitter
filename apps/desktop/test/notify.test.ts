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
  const alert = desktopAlerts({ focused: () => true, show: (n) => shown.push(n.title), open: () => {} })
  alert({ title: 'Other session', body: 'Done', tag: 's', sessionAlert: true })
  expect(shown).toEqual(['Other session'])
})

test('clicking a CI notification passes the opaque target to the window', () => {
  let opened: string | undefined
  const target = 'a'.repeat(64)
  desktopAlerts({
    focused: () => false,
    show: (_, click) => click(),
    open: (t) => {
      opened = t
    },
  })({ title: 'CI', body: 'Failed', tag: 'ci-' + target + '-abc' })
  expect(opened).toBe(target)
})
