import { expect, it } from 'vitest'
import { readScene, readTests } from '../src/review.js'

const root = { name: 'Player', id: -1, parent: 0, components: ['Transform'] }
const child = { name: 'Hand', id: 2, parent: -1, components: ['Transform', 'Missing'] }

it('orders objects by ancestry without trusting the original array order', () => {
  const scene = readScene(JSON.stringify({ scene: 'Arena', playing: true, nodes: [child, root] }))
  expect(scene.rows.map(({ depth, name }) => [depth, name])).toEqual([
    [0, 'Player'],
    [1, 'Hand'],
  ])
  expect(scene.playing).toBe(true)
  expect(scene.scene).toBe('Arena')
  expect(readScene(JSON.stringify([root])).playing).toBeUndefined()
})

it('rejects private descriptors, duplicate IDs, orphans and cycles', () => {
  for (const value of [{ token: 'private' }, [root, root], [child], [child, { ...root, parent: 2 }]]) {
    expect(() => readScene(JSON.stringify(value))).toThrow()
  }
})

it('reads NUnit failures through the adapter without inferring the platform', () => {
  const xml =
    '<test-run passed="3" failed="1" skipped="2"><test-case fullname="NPC.Move" result="Failed"><failure><message><![CDATA[token=hidden]]></message></failure></test-case></test-run>'
  expect(readTests(xml)).toEqual({
    passed: 3,
    failed: 1,
    skipped: 2,
    failures: [{ name: 'NPC.Move', message: '[redacted]' }],
  })
  expect(() => readTests('<!DOCTYPE test-run><test-run passed="1" failed="0"/>')).toThrow()
})
