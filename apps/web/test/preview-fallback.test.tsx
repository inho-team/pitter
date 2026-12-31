import { fireEvent, render, screen } from '@testing-library/react'
import { strToU8, zipSync } from 'fflate'
import { afterEach, expect, test, vi } from 'vitest'
import { OFFICE_LIMIT } from '@pitter/protocol'
import { FileView } from '../src/git/FileView.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

function show(path: string, size: number) {
  const { client } = fakeClient()
  client.files.preview = async () => ({ url: '/file-preview/synthetic', token: 'synthetic', size })
  client.files.read = async () => ({ path, binary: true, content: '', truncated: false, size: 0 })
  return render(
    <I18nProvider lang="en">
      <FileView
        store={createPitterStore(client)}
        tab={{ kind: 'file', id: 'fake', hostId: 'h1', worktreeId: 'wt-1', path }}
      />
    </I18nProvider>,
  )
}

test('Word output only enters an opaque sandbox with a restrictive inner CSP', async () => {
  const data = new Uint8Array(
    zipSync({ 'word/document.xml': strToU8('<doc><p><t>fixture</t><script>bad()</script></p></doc>') }),
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(data, { headers: { 'content-length': String(data.length) } })),
  )
  show('test.docx', data.length)
  const frame = await screen.findByTitle('test.docx', {}, { timeout: 5000 })
  expect(frame.tagName).toBe('IFRAME')
  expect(frame.getAttribute('sandbox')).toBe('')
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
  expect(frame.getAttribute('srcdoc')).toContain('fixture')
  expect(frame.getAttribute('srcdoc')).not.toContain('bad()')
})

test.each(['old.hwp', 'old.ppt', 'old.doc', 'archive.zip', 'oversize.xlsx'])(
  'leaves downloads available without parsing %s',
  async (path) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    show(path, path.endsWith('xlsx') ? OFFICE_LIMIT + 1 : 5)
    expect(await screen.findByRole('link', { name: 'Download' })).toBeTruthy()
    const note = path.endsWith('xlsx')
      ? 'Office previews are limited to 20 MB.'
      : path.endsWith('zip')
        ? 'This format cannot be previewed here.'
        : 'Save a copy as DOCX, HWPX, PPTX, or PDF in the original app.'
    expect(screen.getByText(note)).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  },
)
test('audio requests metadata first and keeps its download link on playback failure', async () => {
  const { container } = show('test.flac', 1024)
  await screen.findByRole('link', { name: 'Download' })
  const audio = container.querySelector('audio')!
  expect(audio.preload).toBe('metadata')
  expect(audio.controls).toBe(true)
  fireEvent.error(audio)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Download' })).toBeTruthy()
})
