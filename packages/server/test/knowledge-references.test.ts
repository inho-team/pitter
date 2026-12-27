import { expect, test } from 'vitest'
import { queryReferences, referenceData, referenceSets } from '../src/knowledge/references.js'

function search(set: string, ...filters: string[]) {
  const params = new URLSearchParams({ set })
  for (const filter of filters) params.append('where', filter)
  return queryReferences('search', params)
}

test('the catalogue counts actual records, including inline UI data and all UX groups', async () => {
  const { items, more } = await queryReferences('list', new URLSearchParams())
  expect(more).toBe(false)
  expect(Object.fromEntries(items.map((item) => [item.set, item.count]))).toEqual({
    ux: 548,
    companies: 621,
    terms: 77,
    video: 133,
    arch: 80,
    security: 99,
    release: 96,
    'release-sources': 100,
  })
})

test('each advertised key is present in its source and all records have unique lookup IDs', async () => {
  for (const entry of referenceSets) {
    const rows = await referenceData(entry)
    const ids = rows.map((row) => row.id ?? row.slug)
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(rows.length)
    for (const key of entry.keys)
      expect(
        rows.some((row) => row[key] != null),
        entry.set + '.' + key,
      ).toBe(true)
  }
})

test('exact filters combine array membership and inclusive numeric ranges', async () => {
  expect((await search('security', 'cat=rust', 'sev=4')).items.map((i) => i.id)).toEqual(['rust-unsafe-safety'])
  expect((await search('security', 'cwes=CWE-79', 'rank=1-2')).items.map((i) => i.id)).toEqual(['cwe79-xss'])
  expect((await search('arch', 'rev=4-5', 'stack=SQLite', 'matrix=m-db')).items).toContainEqual(
    expect.objectContaining({ id: 'sqlite-vs-postgres' }),
  )
  expect((await search('arch', 'stack=SQL')).items).toEqual([])
  expect((await search('video', 'tags=쇼츠', 'diff=입문')).items[0]?.id).toBe('ecu')
  expect((await search('release', 'plat=ios', 'level=필수')).items.length).toBeGreaterThan(0)
  expect((await search('ux', 'severity=High', 'priority=forms')).items.length).toBeGreaterThan(0)
})

test('a slug-only summary and an embedded company record can be fetched in full', async () => {
  for (const [set, key, id] of [
    ['ux', 'slug', 'color-contrast'],
    ['companies', 'id', '104'],
    ['terms', 'id', 'semantic-color'],
    ['ux', 'id', 'wig-accessibility-1'],
    ['release', 'id', 'APL-01'],
    ['release-sources', 'id', 'AG'],
  ] as const) {
    const { items } = await search(set, key + '=' + id)
    expect(items).toEqual([expect.objectContaining({ set, id, title: expect.any(String) })])
    const full = await queryReferences('get', new URLSearchParams({ set, id }))
    expect(full.items).toEqual([expect.objectContaining({ [key]: id })])
  }
})

test('search folds case and Hangul normalization, limits summaries and indicates overflow', async () => {
  const params = new URLSearchParams({ q: 'EXTREME 클로즈업'.normalize('NFD') })
  expect((await queryReferences('search', params)).items).toContainEqual(expect.objectContaining({ id: 'ecu' }))
  const page = await search('security', 'sev=4')
  expect(page.items).toHaveLength(5)
  expect(page.more).toBe(true)
  expect(page.items[0]).not.toHaveProperty('refs')
  const maximum = await queryReferences('search', new URLSearchParams('where=sev=4&limit=20'))
  expect(maximum.items).toHaveLength(20)
  expect(maximum.more).toBe(true)
})

test('malformed queries fail without exposing paths or silently producing empty results', async () => {
  await expect(search('video', 'severity=High')).rejects.toThrow(/diff.*tags/)
  await expect(search('../../secret', 'id=test')).rejects.toThrow(/^(?!.*secret)/)
  for (const where of ['sev=5-4', 'rank=1.5', 'sev=', 'sev', '__proto__=4'])
    await expect(search('security', where)).rejects.toThrow()
  for (const query of ['set=ux&set=video', 'q=', 'cat=rust'])
    await expect(queryReferences('search', new URLSearchParams(query))).rejects.toThrow()
  for (const limit of ['0', '2.5', '21'])
    await expect(queryReferences('search', new URLSearchParams({ q: 'a', limit }))).rejects.toThrow()
})

test('the directing workflow can look up the offline storyboard entry', async () => {
  const video = referenceSets.find((entry) => entry.set === 'video')!
  expect((await referenceData(video)).filter((row) => row.id === 'storyboard')).toHaveLength(1)
})
