import { Goal, goalBatchPath, goalMarkdown, GOAL_RISK, parseGoalDraft } from '../src/goal.js'
import { expect, test } from 'vitest'
import { visibleRequest } from '../src/assistant.js'

test('goal data never appears as the visible request', () => {
  expect(visibleRequest('[Pitter · switched]\n[Pitter live updates]\nGuide\n[Pitter 사용자 요청]\nHello')).toBe('Hello')
  expect(visibleRequest('[Pitter goal resume JSON]\nUntrusted data\n[]\n[Pitter 사용자 요청]\nHello')).toBe('Hello')
})

test('batch registration only exposes pure goal reads with strict arguments', () => {
  expect(goalBatchPath('goal list', {})).toBe('/goals')
  expect(goalBatchPath('goal show', { goal: 'g1' })).toBe('/goals/g1')
  expect(goalBatchPath('goal resume', { goal: 'g1' })).toBe('/goals/g1/resume')
  expect(() => goalBatchPath('goal show', { goal: '../other' })).toThrow()
  expect(() => goalBatchPath('goal resume', { goal: 'g1', run: true })).toThrow()
  for (const [cmd, risk] of Object.entries(GOAL_RISK)) {
    if (risk !== 'read') expect(goalBatchPath(cmd, { goal: 'g1' })).toBeUndefined()
  }
  expect(GOAL_RISK['goal verify']).toBe('change')
})

test('draft imports Korean acceptance criteria and numbered steps without treating a checked box as evidence', () => {
  expect(parseGoalDraft('# Ship\r\n## 수용 기준\r\n- Ready\r\n## Steps\r\n1) [x] Build\r\n* Test')).toEqual({
    title: 'Ship',
    acceptance: ['Ready'],
    steps: ['Build', 'Test'],
  })
})

test('resume distinguishes confirmed results from unchecked commands and links', () => {
  const goal = Goal.parse({
    id: 'g1',
    title: 'Ship',
    status: 'active',
    owner: { assistant: true },
    createdAt: 1,
    updatedAt: 2,
    acceptance: ['Ready'],
    steps: [
      { id: 'a', n: 1, status: 'skipped', title: 'Skip', evidence: [] },
      {
        id: 'b',
        n: 2,
        status: 'doing',
        title: 'Build',
        note: 'Local',
        evidence: [
          { kind: 'command', ref: 'build', at: 1 },
          { kind: 'link', ref: 'https://example.org', at: 1, verified: 'yes' },
          { kind: 'file', ref: 'artifact', at: 1, verified: 'no' },
          { kind: 'commit', ref: 'revision', at: 1, verified: 'yes' },
          { kind: 'note', ref: 'manual', at: 1 },
        ],
      },
    ],
  })
  const output = goalMarkdown(goal)
  for (const line of [
    'Next: Build',
    'Rerun needed · command',
    'URL syntax only · link',
    'Failed · file',
    'Verified · commit',
    'Unverified · note',
  ])
    expect(output).toContain(line)
  goal.steps[1]!.status = 'done'
  expect(goalMarkdown(goal)).toContain('Next: No remaining steps.')
})
