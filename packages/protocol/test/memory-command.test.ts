import { expect, test } from 'vitest'
import { memoryCommand } from '../src/assistant-personal.js'

test('memory commands require a separator and a single nonempty value', () => {
  expect(memoryCommand('Remember : the date ')).toEqual({ op: 'remember', text: 'the date' })
  expect(memoryCommand('까먹어：이름')).toEqual({ op: 'forget', text: '이름' })
  expect(memoryCommand('기억해' + '\t'.repeat(50000) + '값')).toEqual({ op: 'remember', text: '값' })
  for (const value of ['forgetful', 'remember : ', '기억해\t:', 'forget one\ntwo']) {
    expect(memoryCommand(value)).toBeUndefined()
  }
})
