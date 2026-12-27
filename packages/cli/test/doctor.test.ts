import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'
import { skillNames } from '../src/skills.js'

const state = {
  models: [{ id: 'gpt-new', firstSeenAt: 2, lastSeenAt: 3, family: 'gpt' }],
  reviewed: { 'pitter-team': { model: 'old', family: 'generic', at: 1 } },
}
test('doctor reports new models after review, without editing skills', async () => {
  const r = rig({ replies: [() => state] })
  expect(await run(['skills', 'doctor', '--json'], r.io)).toBe(0)
  const rows = JSON.parse(r.out())
  expect(rows.map((r: { name: string }) => r.name)).toEqual(skillNames())
  expect(rows).toContainEqual(
    expect.objectContaining({
      name: 'pitter-team',
      status: 'stale',
      newModels: ['gpt-new'],
      reviewed: state.reviewed['pitter-team'],
    }),
  )
  expect(rows).toContainEqual(expect.objectContaining({ name: 'pitter-work', status: 'unknown' }))
})

test('review metadata requires confirmation and records the selected model', async () => {
  const r = rig({ reply: state })
  const args = ['skills', 'doctor', '--mark-reviewed', 'pitter-team']
  expect(await run(args, r.io)).toBe(3)
  expect(r.calls.map((c) => c.method)).toEqual(['GET'])
  r.io.confirm = async (phrase) => phrase === 'mark reviewed pitter-team gpt-new'
  expect(await run(args, r.io)).toBe(0)
  expect(r.calls.at(-1)).toMatchObject({
    method: 'POST',
    body: { approved: true, name: 'pitter-team', model: 'gpt-new' },
  })
  expect(r.out()).toContain('reviewed old · 1970-01-01  stale')
})

test('template list includes review metadata and doctor checks bundled skill references', async () => {
  const { bundledSkills } = await import('@pitter/protocol')
  const { missingReferences } = await import('../src/doctor.js')
  expect(skillNames()).toEqual([...bundledSkills].sort())
  expect(missingReferences('pitter skills get pitter-work and skills/pitter-missing.md', skillNames())).toEqual([
    'pitter-missing',
  ])
  const reviewed = { handoff: { model: 'gpt-new', family: 'gpt', at: 3 } }
  const r = rig({ replies: [() => ({}), () => ({ ...state, reviewed })] })
  expect(await run(['template', 'list', '--scope', 'personal', '--json'], r.io)).toBe(0)
  expect(JSON.parse(r.out())).toContainEqual(expect.objectContaining({ name: 'handoff', reviewed: reviewed.handoff }))
})

test('offline inspection reports unknown without claiming freshness or accepting writes', async () => {
  const r = rig({ noFile: true })
  expect(await run(['skills', 'doctor', '--json'], r.io)).toBe(0)
  expect(r.err()).toContain('Review history unavailable')
  expect(JSON.parse(r.out())[0]).toMatchObject({ status: 'unknown', reviewed: null })
  expect(await run(['skills', 'doctor', '--mark-reviewed', 'pitter-team'], r.io)).toBe(1)
})
