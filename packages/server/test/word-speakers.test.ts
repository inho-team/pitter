import { expect, test } from 'vitest'
import { assignWordSpeakers, interpolateWords, readAlignedWords } from '../src/video/word-speakers.js'

const word = (start: number, end: number) => ({ word: 'hello', start, end, score: 0.9 })
const segment = (start: number, end: number, speaker: string) => ({ start, end, speaker })

test('empty inputs, touching endpoints, full overlap, nesting and stable ties', () => {
  const segments = [segment(5, 10, 'b'), segment(0, 5, 'a')]
  expect(assignWordSpeakers([], segments)).toEqual([])
  expect(assignWordSpeakers([word(2, 3)], [])).toEqual([word(2, 3)])
  const words = [word(4, 6), word(5, 10), word(10, 11), word(4, 8)]
  expect(assignWordSpeakers(words, segments).map((w) => w.speaker)).toEqual(['a', 'b', undefined, 'b'])
  expect(assignWordSpeakers([word(5, 9)], [segment(0, 18, 'outer'), ...segments])[0]?.speaker).toBe('outer')
  expect(segments[0]?.speaker).toBe('b')
})

test('nearest midpoint is opt-in and a supplied speaker wins', () => {
  const segments = [segment(0, 9, 'wide'), segment(12, 13, 'near')]
  const words = [word(9, 10), { ...word(12, 13), speaker: 'author' }]
  expect(assignWordSpeakers(words, segments).map((w) => w.speaker)).toEqual([undefined, 'author'])
  expect(assignWordSpeakers(words, segments, { fillNearest: true }).map((w) => w.speaker)).toEqual(['near', 'author'])
})

test('interpolates missing tokens between anchors and marks only estimated times', () => {
  const input = [word(0, 1), { word: '42' }, { word: ',', score: 0.8 }, word(4, 5)]
  expect(interpolateWords(input)).toEqual([
    word(0, 1),
    { word: '42', start: 1, end: 2.5, score: 0, interpolated: true },
    { word: ',', start: 2.5, end: 4, score: 0, interpolated: true },
    word(4, 5),
  ])
  expect(input[1]).toEqual({ word: '42' })
  expect(
    interpolateWords([
      { word: 'a', end: 1 },
      { word: 'b', start: 2 },
    ]),
  ).toMatchObject([
    { start: 1, end: 1 },
    { start: 2, end: 2 },
  ])
  expect(() => interpolateWords([{ word: '?' }])).toThrow()
})

test('the JSON adapter preserves the episode speaker over worker guesses', () => {
  const data = { id: 'n01', words: [{ ...word(0, 1), speaker: 'worker' }], speakerSegments: [segment(0, 1, 'guest')] }
  expect(readAlignedWords(data, 'host')).toEqual({
    id: 'n01',
    words: [{ text: 'hello', start: 0, end: 1, score: 0.9, speaker: 'host' }],
  })
  expect(readAlignedWords({ ...data, words: [word(2, 1)] })).toBeUndefined()
  expect(readAlignedWords({ ...data, speakerSegments: [segment(-1, 1, 'bad')] })).toBeUndefined()
})

test('indexed queries agree with a scan for unsorted, overlapping intervals', () => {
  const segments = Array.from({ length: 257 }, (_, i) =>
    segment((i * 53) % 521, ((i * 53) % 521) + 1 + (i % 33), String(i)),
  )
  const words = Array.from({ length: 500 }, (_, i) => word(i, i + 1 + (i % 41)))
  const sorted = [...segments].sort((a, b) => a.start - b.start)
  const expected = words.map((w) => {
    let best = 0
    let speaker
    for (const s of sorted) {
      const overlap = Math.min(s.end, w.end) - Math.max(s.start, w.start)
      if (overlap > best) {
        best = overlap
        speaker = s.speaker
      }
    }
    return speaker
  })
  expect(assignWordSpeakers(words, segments).map((w) => w.speaker)).toEqual(expected)
})
