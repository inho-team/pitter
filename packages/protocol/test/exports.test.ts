import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import * as root from '@pitter/protocol'

test('domain entry points cover the root modules and share their runtime values', async () => {
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const paths: Record<string, string> = JSON.parse(read('package.json')).exports
  const modules = (path: string) => Array.from(read(path).matchAll(/from '\.\.?\/(.+?)\.js'/g), (match) => match[1]!)
  const exposed: string[] = []
  for (const [key, path] of Object.entries(paths)) {
    if (key === '.') continue
    if (path.startsWith('./src/domains/')) exposed.push(...modules(path))
    else exposed.push(path.slice(6, -3))
    const domain = await import('@pitter/protocol/' + key.slice(2))
    for (const [name, value] of Object.entries(domain)) expect(Reflect.get(root, name), name).toBe(value)
  }
  expect(exposed.sort()).toEqual(modules('src/index.ts').sort())
})
