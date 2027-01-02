import { expect, test } from 'vitest'
import { identifier } from '../src/storage/identifier.js'

test('only a name from the list reaches SQL text', () => {
  const tables = ['teams', 'members'] as const
  expect(identifier('teams', tables)).toBe('teams')
  for (const name of ['', 'Teams', 'teams; DROP TABLE members', 'constructor'])
    expect(() => identifier(name, tables, 'table')).toThrow('Unsupported table')
})
