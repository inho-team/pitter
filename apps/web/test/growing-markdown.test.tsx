import { render } from '@testing-library/react'
import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { ChatFileScope } from '../src/agent/ChatFiles.js'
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
  const copy = container.cloneNode(true) as HTMLElement
  const ids = new Map<string, string>()
  for (const el of copy.querySelectorAll('li, li > div, input'))
    for (const name of ['id', 'aria-labelledby']) {
      const id = el.getAttribute(name)
      if (!id) continue
      if (!ids.has(id)) ids.set(id, 'id' + ids.size)
      el.setAttribute(name, ids.get(id)!)
    }
  return copy.innerHTML
}

function whole(text: string) {
  const r = render(view(text))
  const out = html(r.container)
  r.unmount()
  return out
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
  'a byte order mark': '\uFEFF# a\n\n\uFEFF# b\n\ntext\n\nend\n',
}

test.each(Object.entries(answers))('%s: every prefix renders like a full parse', (_name, text) => {
  const grown = render(view(''))
  for (let end = 1; end <= text.length; end++) {
    const prefix = text.slice(0, end)
    grown.rerender(view(prefix))
    expect(html(grown.container), JSON.stringify(prefix)).toBe(whole(prefix))
  }
})

test('all kinds of blocks together, in uneven pieces', () => {
  const plain = Object.entries(answers).filter(([name]) => !/definition|links|footnotes|mark$/.test(name))
  for (const text of [plain, plain.toReversed(), Object.entries(answers)].map((a) =>
    a.map(([, t]) => t).join('\n\n'),
  )) {
    const grown = render(view(''))
    for (let end = 1; end < text.length + 41; end += 1 + ((end * 7) % 41)) {
      const prefix = text.slice(0, end)
      grown.rerender(view(prefix))
      expect(html(grown.container), JSON.stringify(prefix)).toBe(whole(prefix))
    }
  }
})

test('text that is replaced or shortened is parsed again', () => {
  const grown = render(view('# a\n\nb\n\nc\n\nd\n'))
  for (const text of ['# x\n\nb\n\nc\n\nd\n', '# x\n', '', 'new\n\ntext\n\nhere\n']) {
    grown.rerender(view(text))
    expect(html(grown.container)).toBe(whole(text))
  }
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
