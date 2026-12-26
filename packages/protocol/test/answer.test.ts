import { describe, expect, it } from 'vitest'
import {
  type AgentQuestion,
  emptyDraft,
  answerOf,
  pickOption,
  typeAnswer,
  answersReady,
  toAnswers,
  isInstant,
  answerText,
  isPendingAsk,
} from '../src/index.js'

const single: AgentQuestion = {
  id: 'color',
  text: 'Which color?',
  multi: false,
  skippable: false,
  options: [
    { id: 'r', label: 'Red' },
    { id: 'b', label: 'Blue' },
  ],
}
const multi = { ...single, multi: true, free: { multiline: false, allowEmpty: false, initial: 'green' } }

describe('answer.ts', () => {
  it('preserves the initial text across multi-select toggles without mutating drafts', () => {
    const initial = emptyDraft(multi)
    const red = pickOption(multi, initial, 'r')
    const both = pickOption(multi, red, 'b')
    expect(pickOption(multi, both, 'r')).toEqual({ picked: ['b'], typed: 'green' })
    expect(initial).toEqual({ picked: [], typed: 'green' })
    expect(answerOf(multi, both)).toStrictEqual({ questionId: 'color', optionIds: ['r', 'b'], other: 'green' })
    expect(typeAnswer(multi, both, 'pink').picked).toEqual(['r', 'b'])
  })
  it('replaces a single selection with text and vice versa', () => {
    const question = { ...multi, multi: false }
    const red = pickOption(question, emptyDraft(question), 'r')
    expect(answerOf(question, red)).toStrictEqual({ questionId: 'color', optionIds: ['r'] })
    expect(pickOption(question, red, 'b')).toEqual({ picked: ['b'], typed: '' })
    expect(typeAnswer(question, red, 'blue')).toEqual({ picked: [], typed: 'blue' })
    expect(typeAnswer(question, red, '')).toEqual(red)
  })
  it('distinguishes an empty answer from skipping', () => {
    const q = { ...multi, free: { multiline: true, allowEmpty: true } }
    expect(answerOf(q, emptyDraft(q))).toEqual({ questionId: 'color', optionIds: [], other: '' })
    expect(answerOf({ ...q, skippable: true }, emptyDraft(q))).toBeUndefined()
    expect(answerOf(single, emptyDraft(single))).toBeUndefined()
    expect(answerOf(multi, { picked: [], typed: '  ' })).toBeUndefined()
  })
  it('requires an answer and every mandatory question, preserving order when skipping', () => {
    const optional = { ...single, id: 'extra', skippable: true }
    const questions = [optional, single]
    const drafts = { color: emptyDraft(single), extra: emptyDraft(optional) }
    expect(answersReady([optional], drafts)).toBe(false)
    const picked = pickOption(single, drafts.color, 'r')
    expect(answersReady(questions, { ...drafts, extra: picked })).toBe(false)
    const ready = { ...drafts, color: picked }
    expect(answersReady(questions, ready)).toBe(true)
    const answers = toAnswers(questions, ready)
    expect(answers).toEqual([
      { questionId: 'extra', optionIds: [] },
      { questionId: 'color', optionIds: ['r'] },
    ])
    expect(answerText(optional, answers)).toBe('')
    expect(answerText(single, answers)).toBe('Red')
    expect(answerText(multi, [{ questionId: 'color', optionIds: ['b', 'unknown'], other: 'pink' }])).toBe(
      'Blue, unknown, pink',
    )
  })
  it('submits immediately only for one simple choice', () => {
    expect(isInstant([single])).toBe(true)
    for (const qs of [
      [],
      [single, single],
      [{ ...single, multi: true }],
      [{ ...multi, multi: false }],
      [{ ...single, options: [] }],
    ])
      expect(isInstant(qs)).toBe(false)
  })
  it('recognizes pending items by kind and state', () => {
    const item = { id: 'i', revision: 1 }
    const ask = { questions: [single], state: 'pending' as const }
    expect(isPendingAsk({ ...item, kind: 'question', ask })).toBe(true)
    expect(isPendingAsk({ ...item, kind: 'question', ask: { ...ask, state: 'cancelled' } })).toBe(false)
    expect(isPendingAsk({ ...item, kind: 'user', ask })).toBe(false)
    const approval = { title: 'Continue?', options: [], state: 'pending' as const }
    expect(isPendingAsk({ ...item, kind: 'approval', approval })).toBe(true)
    expect(isPendingAsk({ ...item, kind: 'approval', approval: { ...approval, state: 'resolved' } })).toBe(false)
  })
})
