import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'
test('ticket ask groups choices in one comment request', async () => {
  const r = rig({})
  const code = await run(
    [
      'ticket',
      'ask',
      'PIT-12',
      '--comment',
      'Decide',
      '--ask',
      'When?',
      '--option',
      'Today|By noon',
      '--option',
      'Later',
      '--recommended',
      '2',
      '--multi',
      '--ask',
      'Who?',
    ],
    r.io,
  )
  expect(code).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(r.calls[0]?.body).toEqual({
    body: 'Decide',
    ask: [
      {
        prompt: 'When?',
        options: [{ label: 'Today', detail: 'By noon' }, { label: 'Later' }],
        recommended: 1,
        multi: true,
      },
      { prompt: 'Who?', options: [] },
    ],
  })
})
test('invalid choices never reach the server', async () => {
  for (const flags of [
    ['--option', 'x'],
    ['--ask', 'Who?', '--recommended', '1'],
  ]) {
    const r = rig({})
    expect(await run(['ticket', 'ask', 'PIT-12', '--comment', 'Choose', ...flags], r.io)).not.toBe(0)
    expect(r.calls).toHaveLength(0)
  }
})
