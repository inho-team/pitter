import { DEFAULT_SETTINGS, type Alert } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { Alerter } from '../src/remote/alerts.js'
import { ses } from './alert-fixture.js'

async function replaceAfterViewing() {
  const sent: (Alert & { notificationId?: string })[] = []
  const dismissed: string[] = []
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const push = {
    async send(alert: Alert & { notificationId?: string }) {
      sent.push({ ...alert })
    },
    async dismiss(notificationId: string) {
      dismissed.push(notificationId)
      await pending
    },
  }
  const a = new Alerter({
    settings: () => DEFAULT_SETTINGS,
    push,
    lang: () => 'en',
    now: () => new Date(2026, 11, 19, 12).getTime(),
    sessionName: (s) => s.title,
  })
  const work = ses('s1', 'working')
  const done = ses('s1', 'idle')
  const seen = () => a.seen(work.hostId, work.sessionId)
  try {
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'attention')])
    seen()
    seen()
    const afterView = [...dismissed]
    a.onAgents('h1', [work])
    a.onAgents('h1', [done])
    finish()
    await pending
    await Promise.resolve()
    const afterReplacement = [...dismissed]
    const unread = a.summary(done).unread
    seen()
    seen()
    await Promise.resolve()
    return { sent, unread, afterView, afterReplacement, dismissed }
  } finally {
    finish()
    a.activity.close()
  }
}

test('a follow-up on the same session tag stays unread after the earlier view', async () => {
  const { sent, unread } = await replaceAfterViewing()
  expect(sent.map((a) => a.kind)).toEqual(['needsYou', 'workDone'])
  expect(sent.map((a) => a.tag)).toEqual(['session-h1-s1', 'session-h1-s1'])
  expect(unread).toBe(true)
})

test('repeated views dismiss each notification once and leave the replacement until its own view', async () => {
  const { sent, afterView, afterReplacement, dismissed } = await replaceAfterViewing()
  const ids = sent.map((a) => a.notificationId)
  expect.soft(ids).toEqual([expect.any(String), expect.any(String)])
  expect.soft(ids[0]).not.toBe(ids[1])
  expect.soft(afterView).toEqual([ids[0]])
  expect.soft(afterReplacement).toEqual([ids[0]])
  expect(dismissed).toEqual(ids)
})

function capture() {
  const sent: (Alert & { notificationId?: string })[] = []
  const dismissed: string[] = []
  const emitted: Alert[] = []
  const a = new Alerter({
    settings: () => DEFAULT_SETTINGS,
    push: {
      async send(alert) {
        sent.push(alert)
      },
      async dismiss(id) {
        dismissed.push(id)
      },
    },
    lang: () => 'en',
    now: () => new Date(2026, 11, 19, 12).getTime(),
    sessionName: (s) => s.title,
  })
  a.on('alert', (alert: Alert) => emitted.push(alert))
  return { a, sent, dismissed, emitted }
}

test('unseen replacement dismisses only the previous ID and keeps host and session boundaries', () => {
  const { a, sent, dismissed, emitted } = capture()
  try {
    const work = ses('s1', 'working')
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'attention')])
    a.onQuestion({ ...ses('s1', 'attention'), hostId: 'h2' })
    a.onQuestion(ses('s2', 'attention'))
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'idle')])
    const ids = sent.map((alert) => alert.notificationId)
    expect(ids).toHaveLength(4)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(4)
    expect(emitted.map((alert) => alert.tag)).toEqual(sent.map((alert) => alert.tag))
    for (const alert of emitted) expect(alert).not.toHaveProperty('notificationId')
    expect(dismissed).toEqual([ids[0]])
    a.seen('h2', 's1')
    a.seen('h1', 's2')
    a.seen('h1', 's1')
    a.seen('h1', 's1')
    expect(dismissed).toEqual(ids)
  } finally {
    a.activity.close()
  }
})

test('approvals and suppressed repeats never replace or dismiss session notifications', () => {
  const { a, sent, dismissed } = capture()
  const ref = { hostId: 'h1', sessionId: 's1' }
  try {
    a.onAgents('h1', [ses('s1', 'working')])
    a.onQuestion(ses('s1', 'attention'))
    a.onApproval('first', true, ref)
    a.onQuestion(ses('s1', 'attention'))
    expect(sent.map((alert) => alert.kind)).toEqual(['needsYou', 'approval'])
    expect(sent[1]).not.toHaveProperty('notificationId')
    expect(dismissed).toEqual([])
    a.seen('h1', 's1')
    a.onApproval('second', false, ref)
    a.seen('h1', 's1')
    expect(sent[2]?.kind).toBe('approval')
    expect(sent[2]).not.toHaveProperty('notificationId')
    expect(dismissed).toEqual([sent[0]!.notificationId])
  } finally {
    a.activity.close()
  }
})
