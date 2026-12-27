import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultRules } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { pushPayload } from '../src/remote/push.js'
import { remind } from '../src/schedule/schedule.js'
import { openStore } from '../src/storage/store.js'
import { Personal } from '../src/teams/personal.js'
import { setup } from './alert-fixture.js'

test('opt-in briefings respect quiet hours, restart and disablement on both delivery paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-delivery-'))
  let db = openStore(dir)
  const { a, sent, desktop } = setup()
  const briefing = vi.fn(async () => [])
  const rules = { ...defaultRules, digest: true, evening: true, at: '07:00', limit: 1 }
  const enable = (enabled: boolean) => new Personal(db).change({ op: 'rules', rules: { ...rules, enabled } })
  const tick = async (time: string) => {
    remind(db, new Date(time), a.onNotice.bind(a), undefined, { mail: { briefing } })
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(desktop).toHaveLength(sent.length)
  }
  try {
    await tick('2026-01-04T10:00')
    enable(true)
    await tick('2026-01-05T07:30')
    expect(briefing).not.toHaveBeenCalled()
    await tick('2026-01-05T08:00')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ assistant: 'digest' })
    expect(JSON.parse(pushPayload(sent[0]!, 'en'))).toMatchObject({ assistant: 'digest' })
    expect(desktop[0]).toMatchObject({ target: { assistant: 'digest' } })
    db.close()
    db = openStore(dir)
    await tick('2026-01-05T20:00')
    expect(sent).toHaveLength(1)
    enable(false)
    await tick('2026-01-06T08:00')
    expect(briefing).toHaveBeenCalledOnce()
    enable(true)
    await tick('2026-01-06T08:01')
    expect(sent).toHaveLength(2)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
