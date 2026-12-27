import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function guide(name, keys) {
  const read = (path) => readFileSync(new URL(name + '/' + path, import.meta.url), 'utf8')
  const json = (key) => JSON.parse(read('data/' + key + '.json'))
  const html = read('index.html')
  const data = JSON.parse(html.split('const DATA = ')[1].split(';\n')[0])
  const scripts = html.split('<script>').slice(1)
  assert.ok(scripts.length)
  for (const block of scripts) {
    const [script, tail] = block.split('</script>')
    assert.notEqual(tail, undefined)
    assert.ok(html.includes("'sha256-" + createHash('sha256').update(script).digest('base64') + "'"))
  }
  for (const key of keys) assert.deepEqual(data[key], json(key))
  return { data, json }
}
test('architecture records and reference links match the offline snapshot', () => {
  const { data, json } = guide('architecture', ['decisions', 'matrices', 'pitfalls', 'adr', 'refs', 'meta'])
  const { results } = json('url_verification')
  assert.deepEqual(
    [data.decisions.length, data.matrices.length, data.pitfalls.length, data.adr.templates.length, data.refs.length],
    [80, 20, 62, 3, 187],
  )
  for (const r of data.refs) assert.equal(results[r.id].u, r.u)
})
test('security review preserves all checklist and source records', () => {
  const { data, json } = guide('security-review', ['items', 'checklists', 'refs'])
  const status = json('url_status')
  assert.equal(data.items.length, 99)
  assert.equal(data.checklists.length, 10)
  assert.equal(data.checklists.flatMap((g) => g.items).length, 71)
  assert.equal(new Set(data.refs.map((r) => r.u)).size, 285)
  for (const r of data.refs) {
    assert.equal(status[r.u].st, r.st)
    assert.equal(status[r.u].checkedAt, r.checkedAt)
  }
})
test('release checks resolve to the dated offline sources', () => {
  const { data, json } = guide('release-compliance', ['items', 'sources'])
  const status = json('url_verification')
  assert.equal(data.items.length, 96)
  assert.equal(data.items.filter((i) => i.level === '필수').length, 74)
  const ids = new Set(data.sources.map((s) => s.id))
  assert.equal(ids.size, 100)
  for (const i of data.items) for (const id of i.src) assert.ok(ids.has(id), id)
  for (const s of data.sources) {
    assert.equal(status[s.id].url, s.url)
    // PERMVIEW returned HTTP 200 for a queue page, without the requested document.
    if (s.id === 'PERMVIEW') {
      assert.equal(status[s.id].http, '200')
      assert.equal(s.vst.code, 'wait')
    } else assert.equal(status[s.id].http, s.vst.code)
    assert.match(status[s.id].checkedAt, /^2026-12-27/)
  }
})
