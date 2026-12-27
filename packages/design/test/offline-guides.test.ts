import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

function embedded(folder: string, id: string) {
  const path = new URL(`../../../docs/ui-ux/${folder}/index.html`, import.meta.url)
  const html = readFileSync(path, 'utf8')
  const marker = `<script id="${id}" type="application/json">`
  return JSON.parse(html.split(marker)[1]!.split('</script>')[0]!)
}

test('the company index has one entry per reference and the pinned token totals', () => {
  const data = embedded('omd-ui-ux-encyclopedia', 'app-data')
  expect(new Set(data.companies.map((row: { id: string }) => row.id)).size).toBe(621)
  expect(data.terms).toHaveLength(77)
  expect(data.meta.tokenTotals).toEqual({
    colors: 8489,
    typography: 3932,
    components: 4343,
    rounded: 2241,
    spacing: 2898,
  })
})

test('offline search and the review skill share the same 548 principles', () => {
  const data = embedded('ux-principles-encyclopedia', 'ux-data')
  const file = new URL('../references/ux-data.json', import.meta.url)
  expect(data).toEqual(JSON.parse(readFileSync(file, 'utf8')))
  const groups = [
    data.nielsen,
    data.norman,
    data.laws,
    data.proMaxGuidelines,
    data.proMaxAppGuidelines,
    data.proMaxQuickRef,
    data.vercelWig.sections.flatMap((section: { rules: unknown[] }) => section.rules),
  ]
  expect(groups.map((group) => group.length)).toEqual([10, 7, 28, 141, 32, 240, 90])
  expect(data.codeMapping).toHaveLength(13)
})
