import { strToU8, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { officeParts } from '../src/office-zip.js'
import { cleanChatTitle, flat, noControl, plainPreview } from '../src/plain-text.js'
import { isOffice, mediaType, viewerKind } from '../src/preview.js'
import { workToolKind, workToolTarget } from '../src/work.js'

test('office preview extracts only supported parts and honors cancellation', async () => {
  const xml = strToU8('<document>preview</document>')
  const image = new Uint8Array([1, 2, 3])
  const archive = new Uint8Array(
    zipSync(
      {
        'word/document.xml': xml,
        'word/media/image.png': [image, { level: 0 }],
        'word/embeddings/object.bin': image,
      },
      { comment: 'preview' },
    ),
  )
  const parts = await officeParts(archive)
  expect([...parts.keys()]).toEqual(['word/document.xml', 'word/media/image.png'])
  expect(parts.get('word/document.xml')).toEqual(xml)
  expect(parts.get('word/media/image.png')).toEqual(image)
  await expect(officeParts(archive, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

test('office preview rejects incomplete archives, unsafe names and XML declarations with entities', async () => {
  const file = (name: string, content: string) => new Uint8Array(zipSync({ [name]: strToU8(content) }))
  await expect(officeParts(file('word/document.xml', '<doc/>').slice(0, -1))).rejects.toThrow('Unsupported')
  await expect(officeParts(file('../word/document.xml', '<doc/>'))).rejects.toThrow('Unsupported')
  await expect(officeParts(file('xl/workbook.xml', '<!DOCTYPE workbook>'))).rejects.toThrow('Unsupported')
})

test('file previews use only the final extension and fall back to binary', () => {
  expect(isOffice('notes.v2.XLSX')).toBe(true)
  expect(viewerKind('notes.v2.XLSX')).toBe('sheet')
  expect(mediaType('photo.JPG')).toBe('image/jpeg')
  expect(isOffice('report.docx.txt')).toBe(false)
  expect(viewerKind('file.constructor')).toBeUndefined()
  expect(mediaType('README')).toBe('application/octet-stream')
})

test('chat previews hide envelopes and terminal escapes and show one line per code block', () => {
  const text = '[pitter]\nFrom: team\n---\n# **Plan** [now](url)\n~~~js\nfirst\nsecond\n~~~\n\x1b[32mdone\x1b[m'
  expect(plainPreview(text, 80)).toBe('Plan now first done')
  expect(cleanChatTitle(text)).toBe('Plan now')
  expect(cleanChatTitle('**Plan**', true)).toBe('**Plan**')
  expect(cleanChatTitle('From: team', true)).toBeUndefined()
  expect(cleanChatTitle(null)).toBeUndefined()
  expect(plainPreview('abc\u{1f600}def', 5)).toBe('abc\u2026')
  expect(flat('a\t  b\n c')).toBe('a b c')
  expect(noControl('a\u202eb\x07')).toBe('ab')
})

test('work cards disclose only an executable or the last two path components', () => {
  expect(workToolTarget('exec_command', JSON.stringify({ cmd: '/bin/sh -lc "git status"' }))).toBe('git')
  expect(workToolTarget('Bash', 'TOKEN=value run')).toBe('')
  expect(workToolTarget('Edit', JSON.stringify({ filePath: 'C:\\project\\src\\app.ts' }))).toBe('src/app.ts')
  expect(workToolTarget('Read', 'https://example.org/path')).toBe('')
  expect(workToolTarget('Write', '{"path":')).toBe('')
  expect(workToolTarget('custom', 'private')).toBe('')
  expect(workToolKind('AskUserQuestion')).toBe('ask')
})
