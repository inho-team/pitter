import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
process.env.VITE_PITTER_DEMO = '1'
process.env.VITE_DEMO_SHA ||= execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
process.env.VITE_DEMO_BUILT_AT ||= new Date().toISOString()

await build()
const shell = await readFile('dist-demo/index.html', 'utf8')
await writeFile('dist-demo/frame.html', shell.replace("frame-src 'self'", "frame-src 'none'"))
