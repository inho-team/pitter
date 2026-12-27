import { expect, test } from 'vitest'
import { applyMessage, EMPTY } from '../src/state/lists'
import { planOf } from '../src/state/delegate'
import { reviewPlaces } from '../src/state/review-place'
import { greeting } from './fixture'

test('hidden bot folders are available only to the selected review draft', () => {
  const base = greeting().reduce(applyMessage, EMPTY)
  const hostId = base.hosts!.find((h) => h.state === 'connected')!.id
  const place = { hostId, worktreeId: 'hidden-bot' }
  const memory = { id: 'm', name: 'Test', agent: 'codex', place, changed: true, lines: 2 }
  const lists = applyMessage(
    { ...base, available: { [hostId]: ['codex'] } },
    { v: 1, type: 'maintenance.changed', state: { models: [], folders: [], memories: [memory] } },
  )
  const draft = { text: 'Review', where: place, who: { kind: 'agent' as const, agent: 'codex' }, fresh: true }
  expect(planOf(lists, draft)).toEqual({ kind: 'missing', what: 'where' })
  expect(planOf(reviewPlaces(lists, lists.maintenance?.memories[0]), draft)).toMatchObject({ kind: 'create', ...place })
  expect(lists.trees[hostId]).toBeUndefined()
})
