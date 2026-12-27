import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi, afterEach } from 'vitest'
import { Storyboard } from '../src/video/Storyboard.js'

afterEach(() => vi.unstubAllGlobals())

test('a scene style and note survive reopening, and changed cards invalidate review', async () => {
  const card = {
    index: 0,
    kind: 'card',
    captions: ['Opening'],
    start: 0,
    end: 1,
    hashes: ['a'],
    still: 'scene-0.png',
    candidate: 'candidate-0.png',
    audio_slice: 'scene-0.wav',
  }
  const manifest = () => JSON.stringify({ episode_sha256: 'v1', cards: [card] })
  let saved = ''
  vi.stubGlobal('URL', { createObjectURL: (file: File) => 'blob:' + file.name, revokeObjectURL: vi.fn() })
  vi.stubGlobal('showDirectoryPicker', async () => ({
    getFileHandle: async (name: string, opts?: { create: boolean }) => {
      if (name === 'notes.json' && !saved && !opts?.create) throw new DOMException('', 'NotFoundError')
      return {
        getFile: async () => ({ name, text: async () => (name === 'notes.json' ? saved : manifest()) }),
        createWritable: async () => ({
          write: async (data: string) => {
            saved = data
          },
          close: async () => {},
        }),
      }
    },
  }))
  const view = render(<Storyboard active />)
  const open = () => fireEvent.click(screen.getByText('Open review folder'))
  open()
  await screen.findByText('Opening')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hold longer' } })
  fireEvent.click(screen.getByLabelText('Use candidate style'))
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:candidate-0.png')
  fireEvent.click(screen.getByLabelText('Reviewed'))
  fireEvent.click(screen.getByText('Save notes'))
  await screen.findByText(/All cards reviewed/)
  expect(JSON.parse(saved)).toMatchObject({
    complete: true,
    notes: [{ candidate: true, note: 'Hold longer', reviewed: true }],
  })
  view.unmount()
  render(<Storyboard active />)
  open()
  await screen.findByDisplayValue('Hold longer')
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:candidate-0.png')
  card.hashes = ['b']
  open()
  await screen.findByRole('alert')
})

test('mobile only reads the summary even with a directory picker', async () => {
  vi.stubGlobal('showDirectoryPicker', vi.fn())
  render(<Storyboard active readOnly />)
  expect(screen.queryByText('Open review folder')).toBeNull()
  const card = {
    index: 0,
    kind: 'card',
    captions: ['Opening'],
    start: 0,
    end: 1,
    hashes: ['a'],
    still: 'scene-0.png',
    candidate: 'candidate-0.png',
    audio_slice: 'scene-0.wav',
  }
  const text = async () => JSON.stringify({ episode_sha256: 'v1', cards: [card] })
  fireEvent.change(screen.getByLabelText(/Open storyboard.json/), { target: { files: [{ text }] } })
  await screen.findByText('Opening')
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByText('Save notes')).toBeNull()
})

test.each(['still', 'audio_slice', 'candidate'])('rejects external %s paths', async (field) => {
  const card = {
    index: 0,
    kind: 'card',
    captions: [],
    start: 0,
    end: 1,
    hashes: ['a'],
    still: 'scene-0.png',
    audio_slice: 'scene-0.wav',
    [field]: 'https://example.invalid/asset',
  }
  const text = async () => JSON.stringify({ episode_sha256: 'v1', cards: [card] })
  render(<Storyboard active readOnly />)
  fireEvent.change(screen.getByLabelText(/Open storyboard.json/), { target: { files: [{ text }] } })
  await screen.findByRole('alert')
  expect(screen.queryByRole('img')).toBeNull()
})
