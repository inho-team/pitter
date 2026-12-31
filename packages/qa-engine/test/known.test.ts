import { expect, test } from 'vitest'
import { compareKnown, fingerprint, KnownFindings, type QaNewFinding } from '../src/index.js'

const VIEW = 'questions-1440x900-dark-ko'
const finding = (o: Partial<QaNewFinding> = {}): QaNewFinding => ({
  view: VIEW,
  severity: 'P1',
  category: 'a11y',
  rule: 'color-contrast',
  where: '#answer',
  steps: [],
  expected: 'at least 4.5:1',
  actual: '1.1:1',
  shots: [],
  ...o,
})
const known = ({ view, category, rule, where }: QaNewFinding) => {
  const place = { view, category, rule, where }
  return { ...place, fingerprint: fingerprint(place), issue: 1000 }
}

test('accepts a listed finding whatever its measured value, and reports any other', () => {
  const other = finding({ where: '#other' })
  expect(compareKnown(VIEW, [finding({ actual: '1.3:1' }), other], [known(finding())])).toEqual({
    fresh: [other],
    gone: [],
  })
})

test('reports a listed finding that no longer occurs, only in the view that was checked', () => {
  const list = [known(finding()), known(finding({ view: 'tour-1440x900-dark-ko' }))]
  expect(compareKnown(VIEW, [], list)).toEqual({ fresh: [], gone: [list[0]] })
})

test('refuses an entry whose readable fields were edited, or that has no issue', () => {
  const entry = known(finding())
  expect(KnownFindings.parse([entry])).toEqual([entry])
  expect(KnownFindings.safeParse([{ ...entry, where: '#other' }]).success).toBe(false)
  expect(KnownFindings.safeParse([{ ...entry, issue: undefined }]).success).toBe(false)
})
