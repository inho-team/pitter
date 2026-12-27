// Refresh the embedded architecture records after editing the local JSON.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const file = new URL('index.html', import.meta.url)
const html = readFileSync(file, 'utf8')
const marker = 'const DATA = '
const raw = html.split(marker)[1].split(';\n')[0]
const data = JSON.parse(raw)
for (const key of ['decisions', 'matrices', 'pitfalls', 'adr', 'refs', 'meta']) {
  data[key] = JSON.parse(readFileSync(new URL(`data/${key}.json`, import.meta.url), 'utf8'))
}
const embedded = JSON.stringify(data).replaceAll('<', '\\u003c')
const updated = html.replace(raw, () => embedded)
const scripts = updated.split('<script>')
if (scripts.length !== 2 || !updated.includes('script-src ')) throw new Error('Expected one script and policy')
const parts = scripts[1].split('</script>')
if (parts.length !== 2) throw new Error('Missing script boundary')
const hash = createHash('sha256').update(parts[0]).digest('base64')
writeFileSync(
  file,
  updated.replace(/script-src [^;]+;/, () => `script-src 'sha256-${hash}';`),
)
