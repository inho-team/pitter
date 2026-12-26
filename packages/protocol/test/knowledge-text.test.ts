import { describe, expect, it } from 'vitest'
import {
  type KnowledgeSource,
  knowledgeMarkedBy,
  knowledgeFirstWindow,
  trimKnowledgePiece,
  knowledgeSections,
  knowledgeWordIn,
  knowledgeSnippet,
  alignKnowledgeText,
} from '../src/index.js'

describe('knowledge-text.ts', () => {
  it('marks downloaded PDFs by page and spreadsheets by row', () => {
    const source: KnowledgeSource = {
      kind: 'web',
      id: 'a',
      topicId: 't',
      title: 'Sample',
      ai: false,
      addedAt: 0,
      status: 'ready',
    }
    expect(knowledgeMarkedBy(source)).toBeUndefined()
    expect(knowledgeMarkedBy({ ...source, original: 'original.pdf' })).toBe('page')
    expect(knowledgeMarkedBy({ ...source, kind: 'csv' })).toBe('row')
  })
  it('clamps the first window at zero and extends it around long citations', () => {
    expect(knowledgeFirstWindow(undefined)).toEqual({ start: 0, end: 40000 })
    expect(knowledgeFirstWindow({ start: 2, end: 3 })).toEqual({ start: 0, end: 40000 })
    expect(knowledgeFirstWindow({ start: 9000, end: 9010 })).toEqual({ start: 1000, end: 41000 })
    expect(knowledgeFirstWindow({ start: 9000, end: 50000 })).toEqual({ start: 1000, end: 58000 })
  })
  it('trims partial paragraphs only outside the protected range', () => {
    const text = 'cut\n\nkeep\n\ntail'
    const read = { start: 20, end: 20 + text.length, text, total: 100 }
    const both = { head: true, tail: true }
    expect(trimKnowledgePiece(read, { start: 25, end: 29 }, both)).toEqual({ start: 25, text: 'keep\n\n' })
    expect(trimKnowledgePiece(read, { start: 21, end: 32 }, both)).toEqual({ start: 20, text })
    expect(
      trimKnowledgePiece({ ...read, start: 0, end: text.length, total: text.length }, { start: 5, end: 9 }, both),
    ).toEqual({ start: 0, text })
  })
  it.each(['쪽', '행'])('keeps %s numbers and source offsets across chunks', (label) => {
    const marker = '<!-- ' + label + ' 12 -->\n'
    const pieces = [
      { start: 20, text: marker + 'first' },
      { start: 80, text: 'next<!-- ' + label + ' 13 -->\nlast' },
    ]
    expect(knowledgeSections(pieces, false)).toEqual(pieces)
    expect(knowledgeSections(pieces, true)).toEqual([
      { n: 12, start: 20 + marker.length, text: 'first' },
      { n: 12, start: 80, text: 'next' },
      { n: 13, start: 84 + marker.length, text: 'last' },
    ])
  })
  it('searches normalized words without matching hidden markers', () => {
    const marker = '<!-- 쪽 12 -->'
    const text = marker + 'Café 12'
    expect(knowledgeWordIn(text, '12')).toEqual({ start: marker.length + 5, end: text.length })
    expect(knowledgeWordIn(text, 'missing CAFE\u0301')).toEqual({ start: marker.length, end: marker.length + 4 })
    expect(knowledgeWordIn(text, 'none')).toEqual({ start: 0, end: text.length })
    expect(knowledgeWordIn('İabc', 'abc')).toEqual({ start: 0, end: 4 })
  })
  it('shows one line and limits context on either side of the hit', () => {
    expect(knowledgeSnippet('one\n two three', { start: 5, end: 8 })).toEqual({
      before: 'one ',
      word: 'two',
      after: ' three',
    })
    const text = 'a'.repeat(40) + 'hit' + 'b'.repeat(200)
    expect(knowledgeSnippet(text, { start: 40, end: 43 })).toEqual({
      before: '…' + 'a'.repeat(30),
      word: 'hit',
      after: 'b'.repeat(90),
    })
    expect(knowledgeSnippet(text, { start: 0, end: text.length })).toEqual({
      before: '',
      word: '',
      after: text.slice(0, 200),
    })
  })
  it('aligns rendered text within the selected NFC source interval', () => {
    expect(alignKnowledgeText('한글', '한글   한글  ', 2, 9)).toEqual([5, 6])
    expect(alignKnowledgeText('ab', 'a**b', 0, 4)).toEqual([0, 3])
    expect(alignKnowledgeText('ab', 'a          b', 0, 12)).toEqual([0, 1])
    expect(alignKnowledgeText('ab', 'a   b', 0, 3)).toEqual([0, 1])
  })
})
