import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from 'vitest'

test('CSS custom properties have a declaration or a runtime provider', () => {
  const src = join(process.cwd(), 'src')
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.css'))
    .map((path) => ({ path, css: readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }))
  const known = new Set([
    // React Aria가 팝오버에 주입한다.
    '--trigger-width',
    // LiveEdits supplies the actor color and starting offset for each move.
    '--agent',
    '--from',
    // 화면 좌표와 미리 보기 크기는 레이아웃에서 계산한다.
    '--x',
    '--y',
    '--right',
    '--bottom',
    '--preview-top',
    '--preview-left',
    '--preview-width',
    '--preview-height',
    // 사용자가 지정한 글꼴과 크기를 적용한다.
    '--app-size',
    '--chat-body-mix',
    '--chat-code-size',
    '--code-smoothing',
    '--mono',
  ])
  for (const { css } of files) for (const match of css.matchAll(/(--[\w-]+)\s*:/g)) known.add(match[1]!)
  const missing = files.flatMap(({ css, path }) =>
    Array.from(css.matchAll(/var\(\s*(--[\w-]+)/g))
      .filter((m) => !known.has(m[1]!))
      .map((m) => path + ' ' + m[1]),
  )
  expect(missing).toEqual([])
})

test('corners use the shared steps', () => {
  const src = join(process.cwd(), 'src')
  const stray = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.css'))
    .flatMap((path) =>
      Array.from(readFileSync(join(src, path), 'utf8').matchAll(/border(?:-[a-z]+)*-radius:\s*([^;]+);/g))
        .filter((m) => /(?<![\w.])[1-79]px/.test(m[1]!))
        .map((m) => path + ' ' + m[1]),
    )
  // Write 4px as var(--radius-xs) and round the other small values to it or to 8px.
  expect(stray).toEqual([])
})
