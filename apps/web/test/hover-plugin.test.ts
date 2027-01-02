import { preprocessCSS, resolveConfig } from 'vite'
import { beforeAll, expect, test } from 'vitest'
import { hoverPlugin } from '../src/theme/hover-plugin.js'

let config: Awaited<ReturnType<typeof resolveConfig>>
beforeAll(async () => {
  config = await resolveConfig({ configFile: false, plugins: [hoverPlugin()] }, 'build')
})
const build = async (css: string) =>
  (await preprocessCSS(css, 'x.css', config)).code.replace(/[{}]/g, ' $& ').replace(/\s+/g, ' ').trim()

test('hover needs a pointer, and touch shows the style only while pressed', async () => {
  const css = await build('.a:hover { color: red }')
  expect(css).toContain('@media (hover: hover) { .a:hover { color: red } }')
  expect(css).toContain('@media (hover: none) { .a:active { color: red } }')
  expect(css).toMatch(/^@media/)
})
test('selected and focused states keep their style on touch', async () => {
  const css = await build(".a:is(:hover, :focus-visible), .b[aria-pressed='true'], .c:hover { color: red }")
  expect(css).toMatch(/^\.a:is\(:focus-visible\), ?\.b\[aria-pressed='true'\] \{ color: red \}/)
  expect(css).toMatch(/@media \(hover: hover\) \{ \.a:is\(:hover, :focus-visible\), ?\.c:hover \{/)
})
test('rules that reveal a control, negated hover and rules already inside a hover query stay as written', async () => {
  for (const css of [
    '.row:hover .more { opacity: 1 }',
    '.a:not(:hover, :focus-within) { color: red }',
    '@media (hover: hover) { .a:hover { color: red } }',
  ])
    expect(await build(css)).toBe(css)
})
test('a nested rule stays inside its parent', async () => {
  const css = await build('.a { &:enabled:hover { color: red } }')
  expect(css).toMatch(/^\.a \{ @media \(hover: hover\) \{ &:enabled:hover \{ color: red \} \}.*\}$/)
  expect(css).toContain('@media (hover: none) { &:enabled:active { color: red } }')
})
