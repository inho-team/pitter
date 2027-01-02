import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const src = join(import.meta.dirname, '../src')
const files = (end: string) =>
  readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(end))
    .map((f) => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join(src, f), 'utf8') }))

// theme/controls.css draws every fold-out heading. A screen may size it, but not bring back or redraw the arrow.
test('fold-out headings take their look from the theme', () => {
  const inline = files('.tsx').filter((f) => /<summary[^>]*\sstyle=/.test(f.text))
  expect(inline.map((f) => f.name)).toEqual([])
  const arrows = files('.css').filter((f) => /summary(\)|\s)*::(before|marker|-webkit-details-marker)/.test(f.text))
  expect(arrows.map((f) => f.name)).toEqual(['theme/controls.css'])
})
