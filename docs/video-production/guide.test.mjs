import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (name) => JSON.parse(read(`data/${name}.json`))
const data = JSON.parse(
  read('index.html')
    .split('const DATA = ')[1]
    .split(/;\r?\n/)[0],
)

test('embedded video guide and offline records agree', () => {
  for (const name of ['terms', 'refs', 'pipeline']) assert.deepEqual(data[name], json(name))
  assert.deepEqual(data.meta, json('meta').meta)
  assert.deepEqual(data.stats, json('meta').stats)
  assert.equal(data.meta.nTerms, data.terms.length)
  assert.equal(data.meta.nDia, data.terms.filter((t) => t.dia).length)
  assert.equal(data.meta.nStages, data.pipeline.length)
  for (const cat of data.cats) assert.equal(cat.count, data.terms.filter((t) => t.cat === cat.id).length)
  for (const [id, count] of data.stats.byCat) assert.equal(count, data.terms.filter((t) => t.cat === id).length)
  for (const [level, count] of data.stats.byDiff) assert.equal(count, data.terms.filter((t) => t.diff === level).length)
  for (const [tag, count] of data.stats.byTag)
    assert.equal(count, data.terms.filter((t) => t.tags.includes(tag)).length)
  assert.equal(data.cats.length, 9)
  assert.equal(new Set(data.terms.map((t) => t.id)).size, 137)
  for (const term of data.terms) assert.match(term.dia, /^<svg\b/)
  assert.equal(data.pipeline.length, 9)
  assert.equal(data.pipeline.flatMap((stage) => stage.checklist).length, 67)
  assert.equal(data.playbook.templates.length, 4)
  assert.equal(data.playbook.builder.dims.length, 8)
})

test('the offline guide links sound finishing to the listening gate', () => {
  const guide = read('../../packages/cli/src/skills/pitter-video-production.md')
  assert.ok(data.pipeline.some((stage) => stage.en.includes('Color & Sound Finishing')))
  assert.match(guide, /Color & Sound Finishing[^#]+audio QA report[^#]+human listening/)
})

test('all reference URLs retain their original verification status', () => {
  const { checkedAt, items } = json('url_verification')
  assert.equal(checkedAt, '2026-12-27 11:33 KST')
  assert.equal(new Set(data.refs.map((r) => r.u)).size, 214)
  for (const ref of data.refs) {
    assert.equal(items[ref.id].url, ref.u)
    assert.equal(items[ref.id].declared, ref.st)
    assert.ok(ref.s)
  }
  assert.deepEqual(
    ['200', '403-bot', '429-rate'].map((status) => data.refs.filter((r) => r.st === status).length),
    [207, 5, 2],
  )
})

test('the pilot precedes generation and its terms link to verified records', () => {
  const pilot = data.pipeline[3]
  assert.equal(pilot.id, 'previz')
  assert.equal(data.pipeline[4].id, 'shoot')
  assert.deepEqual(pilot.terms, ['previz', 'camera-blocking', 'motion-reference', 'five-second-pilot'])
  for (const id of pilot.terms) {
    const term = data.terms.find((t) => t.id === id)
    assert.ok(term.refs.length)
    for (const ref of term.refs) {
      assert.ok(data.refs.some((r) => pilot.refs.includes(r.id) && r.u === ref.u && r.st === ref.st))
    }
  }
})
