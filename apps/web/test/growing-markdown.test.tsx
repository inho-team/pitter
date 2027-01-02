import { act, render, screen, waitFor } from '@testing-library/react'
import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { beforeAll, expect, test, vi } from 'vitest'
import { ChatFileScope } from '../src/agent/ChatFiles.js'
import { DraftPreview } from '../src/agent/DraftPreview.js'
import { Markdown } from '../src/agent/Markdown.js'

const mounts = vi.hoisted(() => ({ code: 0 }))
// Highlighting runs later on a timer. Show what the block receives instead.
vi.mock('../src/agent/CodeBlock.js', () => ({
  CodeBlock: function Code({ blockId, children }: { blockId?: string; children?: ReactNode }) {
    useEffect(() => void mounts.code++, [])
    return <pre data-block={blockId}>{children}</pre>
  },
}))

const parsed: string[] = []
const scope = {
  plugin: () => (_tree: unknown, file: unknown) => void parsed.push(String(file)),
} as unknown as ComponentProps<typeof ChatFileScope.Provider>['value']
const view = (text: string) => (
  <ChatFileScope.Provider value={scope}>
    <Markdown source="answer" text={text} />
  </ChatFileScope.Provider>
)

/** The same HTML with generated ids numbered in order, because each React root creates its own. */
function html(container: HTMLElement) {
  const ids = new Map<string, string>()
  return (
    container.innerHTML
      .replace(/"_r_\w+_"/g, (id) => {
        if (!ids.has(id)) ids.set(id, '"id' + ids.size + '"')
        return ids.get(id)!
      })
      // React leaves an empty attribute behind when a reused table cell loses its alignment.
      .replaceAll(' style=""', '')
  )
}

const wholes = new Map<string, string>()
/** A fresh full render. Typing, deleting and editing meet the same texts, so each text is rendered once. */
function whole(text: string) {
  const known = wholes.get(text)
  if (known !== undefined) return known
  const r = render(view(text))
  const out = html(r.container)
  r.unmount()
  wholes.set(text, out)
  return out
}

/** Shows each text in turn in one place. From `start` on, compares it with a fresh full render. */
function expectSame(texts: string[], start = 0) {
  const shown = render(view(''))
  for (const [i, text] of texts.entries()) {
    shown.rerender(view(text))
    if (i >= start) expect(html(shown.container), JSON.stringify(text)).toBe(whole(text))
  }
  shown.unmount()
}

// Full renders are slow on a busy machine, so one test compares at most this much.
const most = { texts: 40, characters: 8000 }

/**
 * Divides the texts of each case among tests that each compare the next few. A test first shows the earlier texts
 * that its own can still reuse: back to the last one that did not continue the text before it, where parsing started
 * over. A growing answer therefore passes through every earlier prefix. With `reuses` false only the text before is
 * shown.
 */
function divide(cases: (readonly [name: string, texts: string[], reuses?: boolean])[]) {
  return cases.flatMap(([name, texts, reuses = true]) => {
    const tests: [name: string, part: number, texts: string[], start: number][] = []
    for (let start = 0, end = 0; start < texts.length; start = end) {
      for (let size = 0; end < texts.length && end - start < most.texts; end++) {
        size += texts[end]!.length
        if (end > start && size > most.characters) break
      }
      let from = Math.max(start - 1, 0)
      while (reuses && from > 0 && texts[from]!.startsWith(texts[from - 1]!)) from--
      tests.push([name, tests.length + 1, texts.slice(from, end), start - from])
    }
    return tests
  })
}

const answers: Record<string, string> = {
  'reference links defined later':
    'See [the guide][g] and [g].\n\nMore [text][g].\n\n- item [g]\n\n[g]: https://a.test/guide "Title"\n\nAfter [g].\n\n[g]: https://b.test\n',
  'a definition that stops being one': 'Use [a].\n\nThen [a].\n\n[a]: https://a.test "x" y\n\nEnd [a].\n\nLast.\n',
  'a definition inside a quote': 'Use [a].\n\nText.\n\n> [a]: https://a.test\n\nEnd.\n',
  footnotes: 'One[^1] and two[^n].\n\nText.\n\n[^1]: First note\n\n    continued\n\n[^n]: Second\n\nEnd[^1].\n',
  'loose and nested lists':
    '- a\n- b\n  - c\n\n    more c\n  - d\n\n- e\n\n\n- f\n\ntext\n\n1. x\n\n2. y\n   ```js\n   1\n   ```\n3) z\n* s\n+ t\n\n- [ ] task\n  - [x] done\n\n1\n1. after\n',
  'numbers and markers that continue a list': '1. a\n\n2. b\n\n10. c\n\n-x\n\n- y\n\n-\n\n- z\n\n--\n\n---\n\nend\n',
  tables: 'intro\n| a | b |\n| :- | -: |\n| 1 | `2` |\nlast row\n\nx | y\n- | -\n1 | 2\n> quote\n\na | b\n\nend\n',
  quotes: '> one\nlazy\n> - a\n>\n> - b\n\n> two\n>\n> > deep\n\n> three\n# head\n> four\n---\n',
  fences:
    'a\n\n```ts\nconst x = `[k]: v`\n\n# no\n```\n\n~~~\n```\n~~~\n\n````md\n```\ninner\n```\n````\ntext\n```js\nend()\n```\n\n    indented\n\n\n    more\n\nafter\n\n```py\nnever = "closed"\n\n- x\n',
  'raw HTML':
    '<div>\nhi *there*\n\n</div>\n\npara <b>bold</b>\n\n<!-- open\n\nstill -->\n\n<script>\na\n\nb</script>\ntext\n\n<pre>\n\n# x\n</pre>\n\nend\n',
  headings:
    'Title\n===\n\nSub\nline\n---\n\n# One\n## Two ##\ntext\n***\n**Bold line**\n\n**다음 단계**\n\npara\n-\n\n=\n\nend\n',
  'Korean text and long addresses':
    '**서울(본사)**은 3~5분.\n둘째 줄\n\nhttps://a.test/report에 있다. https://a.test/' +
    'long/'.repeat(20) +
    '?q=서울&x=1 끝\n\n![그림](https://a.test/a.png)\n\n`src/a.ts:3` 확인 ~~삭제~~\n\n끝\n',
  'other line endings':
    '- a\r\n- b\r\n\r\ntext\r\n\r\n```\r\ncode\r\n```\r\nend\r\n\r\none\rtwo\r\rthree\r\r# four\r\rfive\n\nsix\n',
  'indentation and tabs': '  # a\n\n   para\n\tlazy\n\n\tcode\n\n   - a\n\n\tb\n\n  end\n\n \n  ***\n   x\n',
  'markers beside indented code': '>\n    code\n-\n\ntext\n\n    code\n1.\n*\n\n\tcode\n2. b\n-->\n# h\n\nend\n',
  'markers right below a paragraph':
    'text\n>1.\n- a\n\nb\n- - \n> ```\n\n1.\nb\n* 1.\n+ c\n\n# h\n>-\n2.\n\na | b\n- | -\n>1.\n-\n\nend\n',
  'a byte order mark': '\uFEFF# a\n\n\uFEFF# b\n\ntext\n\nend\n',
}

// The first render also pays for loading and compiling the parser. No single test should.
beforeAll(() => void whole(Object.values(answers).join('\n\n')))

const prefixes = Object.entries(answers).map(
  ([name, text]) => [name, Array.from({ length: text.length }, (_, i) => text.slice(0, i + 1))] as const,
)
test.each(divide(prefixes))('%s: every prefix renders like a full parse, part %i', (_name, _part, texts, start) => {
  expectSame(texts, start)
})

const kinds = Object.entries(answers)
const plain = kinds.filter(([name]) => !/definition|links|footnotes|mark$/.test(name))
const join = (list: typeof kinds) => list.map(([, text]) => text).join('\n\n')
const together = (
  [
    ['in order', join(plain), true],
    ['in reverse', join(plain.toReversed()), true],
    // The first answer already holds a definition, and from there on nothing is reused between updates.
    ['with definitions', join(kinds), false],
  ] as const
).map(([name, text, reuses]) => {
  const pieces: string[] = []
  for (let end = 1; end < text.length; end += 1 + ((end * 7) % 41)) pieces.push(text.slice(0, end))
  pieces.push(text)
  return [name, pieces, reuses] as const
})
test.each(divide(together))(
  'all kinds of blocks together, in uneven pieces: %s, part %i',
  (_name, _part, texts, start) => expectSame(texts, start),
)

test.each([
  ['the next block becomes part of the paragraph', ['hello\n# heading\n', 'hello\nmore\n']],
  ['the next block is cut short, as after an abandoned render', ['hello\n# heading\n', 'hello\n#']],
  ['the next block is deleted', ['hello\n# heading\n', 'hello\n']],
  ['a rule becomes an underline', ['hello\n***\n', 'hello\n---\n', 'hello\n===\n']],
  ['text after a list moves into it', ['- a\n\ntext\n', '- a\n\n  text\n', '- a\n\n- b\n']],
  ['text after a quote joins it', ['> a\n# b\n', '> a\nb\n', '> a\n> b\n']],
  ['a table gains a row', ['a | b\n- | -\n1 | 2\n# c\n', 'a | b\n- | -\n1 | 2\nc\n']],
  ['text before the boundary changes', ['# a\n\nb\n\nc\n', '# x\n\nb\n\nc\n', '', 'new\n\ntext\n\nhere\n']],
])('replaced text is parsed again: %s', (_name, texts) => {
  expectSame(texts)
  expectSame([...texts, ...texts.toReversed()])
})

const deletions = Object.entries(answers).map(
  ([name, text]) => [name, Array.from({ length: text.length + 1 }, (_, i) => text.slice(0, text.length - i))] as const,
)
test.each(divide(deletions))(
  '%s: every step of deleting it renders like a full parse, part %i',
  (_name, _part, texts, start) => expectSame(texts, start),
)

/** Small seeded generator (mulberry32), so a failure can be repeated. */
function random(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
}

function edited(text: string) {
  const pick = random(761)
  const pieces = [
    '\n',
    '\n\n',
    '# ',
    '- ',
    '> ',
    '1. ',
    '---\n',
    '```\n',
    '    ',
    '| ',
    'x',
    '가',
    '[a]: https://a.test\n',
    '<b>',
  ]
  let now = text
  const texts = [now]
  for (let i = 0; i < 150; i++) {
    // Every third edit types at the end, so settled blocks are also reused between the other edits.
    const at = i % 3 ? pick(now.length + 1) : now.length
    const removed = i % 3 ? pick(3) * pick(12) : 0
    now = now.slice(0, at) + (pick(4) ? pieces[pick(pieces.length)] : '') + now.slice(at + removed)
    texts.push(now)
  }
  return texts
}

const edits = Object.entries(answers).map(([name, text]) => [name, edited(text)] as const)
test.each(divide(edits))('%s: random edits render like a full parse, part %i', (_name, _part, texts, start) =>
  expectSame(texts, start),
)

test('editing a draft updates its preview like a full parse', async () => {
  const preview = (text: string) => <DraftPreview text={text} />
  const shown = render(preview('hello\n# heading\n'))
  // React holds back late content for 300 ms after a fallback. Inside act it shows as soon as it is loaded.
  await act(async () => vi.dynamicImportSettled())
  const region = await screen.findByRole('region')
  await waitFor(() => expect(region.querySelector('h1')).not.toBeNull())
  for (const text of ['hello\n**more**\n', 'hello\n# heading\n\n- a\n', 'hello\n- a\n', '- a\n\nb\n', '- a\n\n  b\n']) {
    shown.rerender(preview(text))
    const fresh = render(<Markdown text={text} />)
    await waitFor(() => expect(html(region.querySelector('.md')!)).toBe(html(fresh.container.querySelector('.md')!)))
    fresh.unmount()
  }
})

test('completing an answer parses only the new text, and a corrected answer is parsed whole once', () => {
  const text = Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\nSome text here.\n\n`).join('')
  const grown = render(view(''))
  for (let end = 20; end < text.length; end += 20) grown.rerender(view(text.slice(0, end)))
  parsed.length = 0
  grown.rerender(view(text + 'Done.\n'))
  expect(parsed).toHaveLength(1)
  expect(parsed[0]!.length).toBeLessThan(100)
  const corrected = text.slice(0, -20) + 'other words.\n'
  parsed.length = 0
  grown.rerender(view(corrected))
  expect(parsed).toEqual([corrected])
  expect(html(grown.container)).toBe(whole(corrected))
})

test('settled blocks are neither parsed nor mounted again', () => {
  const section = (i: number) =>
    `## Part ${i}\n\nSome **bold** text.\n\n\`\`\`ts\nconst x = ${i}\n\`\`\`\n\n- one\n- two\n\n`
  const text = Array.from({ length: 30 }, (_, i) => section(i)).join('')
  const grown = render(view(''))
  const first = () => grown.container.querySelector('pre')
  grown.rerender(view(section(0)))
  const kept = first()
  parsed.length = 0
  mounts.code = 0
  for (let end = section(0).length; end <= text.length; end += 20) grown.rerender(view(text.slice(0, end)))
  grown.rerender(view(text))
  expect(first()).toBe(kept)
  expect(mounts.code).toBe(29)
  // The unfinished part never holds more than about one section.
  expect(Math.max(...parsed.map((t) => t.length))).toBeLessThan(section(10).length * 2)
  expect(html(grown.container)).toBe(whole(text))
})
