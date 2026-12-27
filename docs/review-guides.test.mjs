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
