import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { parseArgs } from 'node:util'

const root = new URL('../dist-demo/', import.meta.url)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
}
const files = new Map([['/pitter/', 'index.html']])
for (const name of ['index.html', 'frame.html', 'NOTICE.txt']) files.set('/pitter/' + name, name)
for (const name of await readdir(new URL('assets/', root)))
  if (!name.startsWith('.')) files.set('/pitter/assets/' + name, 'assets/' + name)

export const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const file = files.get(path)
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
  if (!file) return res.writeHead(404).end()
  try {
    const body = await readFile(new URL(file, root))
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
})
if (import.meta.main) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '4178' } } })
  server.listen(Number(values.port), '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${server.address().port}/pitter/?demo=1`)
  })
}
