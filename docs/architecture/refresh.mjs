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
const hashes = [...updated.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  ([, code]) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'",
)
if (!hashes.length || !updated.includes('script-src ')) throw new Error('Missing embedded script or policy')
writeFileSync(
  file,
  updated.replace(/script-src [^;]+;/, () => 'script-src ' + hashes.join(' ') + ';'),
)
