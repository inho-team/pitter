import { languages } from '@codemirror/language-data'
import { EditorView } from '@codemirror/view'
import { expect, test } from 'vitest'
import { richMarkdown } from '../src/git/rich-markdown.js'

test('the editor marks emphasis that holds Hangul and leaves other text alone', async () => {
  const markdown = await languages.find((l) => l.name === 'Markdown')!.load()
  const view = new EditorView({ doc: '\n*강조* *stress* **굵게**', extensions: [markdown, richMarkdown(false)] })
  const marked = [...view.dom.querySelectorAll('[class^=md-edit-]')].map((el) => [
    el.textContent,
    el.className,
    el.hasAttribute('data-hangul'),
  ])
  view.destroy()
  expect(marked).toEqual([
    ['강조', 'md-edit-em', true],
    ['stress', 'md-edit-em', false],
    ['굵게', 'md-edit-strong', false],
  ])
})
