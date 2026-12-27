import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { TeamsService } from '../src/teams/teams.js'

const place = { hostId: 'h', worktreeId: 'w' }
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-maintenance-'))
  const db = openStore(dir)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const teams = new TeamsService(db, undefined, undefined, dir)
  return { dir, db, teams, ledger: teams.maintenance }
}

test('the first use prompts once and preferences survive recreation per model', () => {
  const { ledger, db, teams } = setup()
  const change = vi.fn()
  ledger.on('change', change)
  ledger.see('gpt-a', 'codex', place)
  ledger.see('gpt-a', 'codex', place)
  expect(change).toHaveBeenCalledTimes(1)
  expect(ledger.snapshot().models).toMatchObject([{ id: 'gpt-a', family: 'gpt', status: 'new', place }])
  ledger.act({ id: 'gpt-a', action: 'muted' })
  teams.patchAssistant({ model: 'gpt-a' })
  teams.createMember({ engine: 'claude', model: 'claude-b', name: 'Bot' })
  const again = new TeamsService(db).maintenance
  again.see('gpt-a', 'codex', place)
  expect(again.snapshot().models).toMatchObject([
    { id: 'gpt-a', status: 'muted' },
    { id: 'claude-b', status: 'new' },
  ])
  again.act({ id: 'claude-b', action: 'later' })
  again.see('claude-b', 'claude', place)
  expect(again.snapshot().models[1]?.status).toBe('later')
  expect(again.mark('pitter-team', 'gpt-a')).toBe(true)
  expect(ledger.doctor().reviewed['pitter-team']).toMatchObject({ model: 'gpt-a', family: 'gpt' })
  expect(again.mark('pitter-work', 'unseen')).toBe(false)
})

test('memory thresholds and model changes only offer a draft, backup requires an explicit action', () => {
  const { dir, ledger } = setup()
  const m = { id: 'bot', name: 'Test', engine: 'codex', model: 'gpt-a' }
  const folder = join(dir, m.id)
  mkdirSync(folder)
  const path = join(folder, 'MEMORY.md')
  writeFileSync(path, 'x\n'.repeat(150))
  ledger.bot(m, place)
  expect(ledger.snapshot().memories).toEqual([])
  ledger.bot({ ...m, model: 'gpt-b' }, place)
  expect(ledger.snapshot().memories[0]).toMatchObject({ changed: true, lines: 150 })
  ledger.act({ action: 'dismiss', id: m.id })
  for (const contents of ['x\n'.repeat(151), '가'.repeat(2800)]) {
    writeFileSync(path, contents)
    ledger.bot({ ...m, model: 'gpt-b' }, place)
    expect(ledger.snapshot().memories[0]).toMatchObject({ changed: false, place })
    expect(readFileSync(path, 'utf8')).toBe(contents)
    expect(readdirSync(folder)).toEqual(['MEMORY.md'])
    ledger.act({ action: 'backup', id: m.id })
    const backup = join(
      folder,
      readdirSync(folder).find((n) => n.endsWith('.bak'))!,
    )
    expect(readFileSync(backup, 'utf8')).toBe(contents)
    unlinkSync(backup)
  }
  writeFileSync(path, 'x'.repeat(8200))
  ledger.bot(m, place)
  unlinkSync(path)
  symlinkSync(join(dir, 'pitter.db'), path)
  expect(() => ledger.act({ action: 'backup', id: m.id })).toThrow()
  expect(readdirSync(folder)).toEqual(['MEMORY.md'])
})
