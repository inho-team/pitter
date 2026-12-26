// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, afterEach, expect, test } from 'vitest'
import { render, pending, content, button, click, findButton } from './native'
import { photos, documents, upload, hold, headers, connection, chosen, file, held, image, session } from './chat-native'
import { showServerTextIn } from '../src/i18n/server-text'

let pickPhotos, pickFiles, PickedList, UploadFailed, useAttachments, SentImage, files
beforeEach(async () => {
  ;({ pickPhotos, pickFiles, PickedList, UploadFailed, useAttachments } = await import('../src/ui/attach'))
  ;({ SentImage } = await import('../src/ui/sent-image'))
})
afterEach(() => showServerTextIn('en'))
function Attach({ one = false, disabled = false }) {
  const value = useAttachments(one)
  React.useLayoutEffect(() => {
    files = value
  }, [value])
  return <PickedList files={value} disabled={disabled} />
}
async function add(...assets) {
  documents.mockResolvedValueOnce(chosen(...assets))
  await act(async () => files.addFiles())
}
test('chat photos use compatible full quality images and fall back to the URI basename', async () => {
  photos.mockResolvedValueOnce(
    chosen({ uri: 'file:///cache/one.jpeg' }, { uri: 'file:///cache/tmp', fileName: 'two.png', fileSize: 12 }),
  )
  expect(await pickPhotos({ many: true })).toStrictEqual([
    { name: 'one.jpeg', uri: 'file:///cache/one.jpeg' },
    { name: 'two.png', uri: 'file:///cache/tmp', size: 12 },
  ])
  expect(photos).toHaveBeenCalledExactlyOnceWith({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1,
    preferredAssetRepresentationMode: 'compatible',
  })
})
test('original representation includes videos and respects single selection even on cancellation', async () => {
  photos.mockResolvedValueOnce({ canceled: true })
  expect(await pickPhotos({ many: false, original: true })).toBeUndefined()
  expect(photos).toHaveBeenCalledExactlyOnceWith({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: false,
    quality: 1,
    preferredAssetRepresentationMode: 'current',
  })
})
test('documents are copied to cache, omit unknown sizes and preserve supplied names', async () => {
  documents.mockResolvedValueOnce(chosen({ uri: 'content://item/1', name: '표.csv' }, file('a', 12)))
  expect(await pickFiles(true)).toStrictEqual([{ uri: 'content://item/1', name: '표.csv' }, file('a', 12)])
  expect(documents).toHaveBeenCalledExactlyOnceWith({ multiple: true, copyToCacheDirectory: true })
  documents.mockResolvedValueOnce({ canceled: true })
  expect(await pickFiles(false)).toBeUndefined()
  expect(documents).toHaveBeenLastCalledWith({ multiple: false, copyToCacheDirectory: true })
})
test('single selection replaces the earlier chip only after a successful choice', async () => {
  await render(<Attach one />)
  await add(file('old'))
  expect(documents).toHaveBeenCalledWith({ multiple: false, copyToCacheDirectory: true })
  photos.mockResolvedValueOnce({ canceled: true })
  await act(async () => files.addPhotos())
  expect(content()).toContain('old')
  photos.mockResolvedValueOnce(chosen({ uri: 'file:///new.png' }))
  await act(async () => files.addPhotos())
  expect(photos).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: false }))
  expect(files.picked.map((p) => p.name)).toEqual(['new.png'])
  expect(content()).not.toContain('old')
})
const mb = 1024 * 1024
test.each([
  ['size', [file('valid', 1)], file('too big', 50 * mb + 1)],
  ['total', [file('a', 50 * mb), file('b', 14 * mb)], file('overflow', 1)],
  ['count', Array.from({ length: 20 }, (_, n) => file('f' + n, 1)), file('extra', 1)],
])(
  'a refused %s leaves the previous files removable and clears the warning on removal',
  async (reason, accepted, rejected) => {
    await render(<Attach />)
    await add(...accepted)
    expect(files.problem).toBe('')
    await add(rejected)
    expect(files.problem).toBe('attach.refused.' + reason)
    expect(document.querySelector('[role=alert]').textContent).toBe(files.problem)
    expect(files.picked.map((f) => f.name)).toEqual(accepted.map((f) => f.name))
    await click('attach.removeNamed ' + accepted[0].name)
    expect(files.picked).toHaveLength(accepted.length - 1)
    expect(files.problem).toBe('')
    expect(document.querySelector('[role=alert]')).toBeNull()
  },
)
test('picker exceptions release busy state and a subsequent selection clears the alert', async () => {
  await render(<Attach />)
  photos.mockRejectedValueOnce(new Error('picker unavailable'))
  await act(async () => files.addPhotos())
  expect(files.problem).toBe('attach.pickFailed')
  expect(files.busy).toBe(false)
  await add(file('retry'))
  expect(files.problem).toBe('')
  expect(content()).toContain('retry')
})
test('a slow picker cannot reopen or bring back a file removed while it was open', async () => {
  await render(<Attach />)
  await add(file('old'))
  const result = pending()
  documents.mockReturnValueOnce(result.promise)
  await act(async () => files.addFiles())
  expect(files.busy).toBe(true)
  await act(async () => files.addPhotos())
  expect(photos).not.toHaveBeenCalled()
  await click('attach.removeNamed old')
  await act(async () => result.resolve(chosen(file('new'))))
  expect(files.picked.map((f) => f.name)).toEqual(['new'])
  expect(files.busy).toBe(false)
})
test('duplicate filenames have separate removal identities and respect disabled controls', async () => {
  await render(<Attach disabled />)
  await add(file('same', 12), file('same', 33))
  const first = button('attach.removeNamed same')
  expect(first.disabled).toBe(true)
  await click('attach.removeNamed same')
  expect(files.picked).toHaveLength(2)
  await render(<Attach />)
  await click('attach.removeNamed same')
  expect(files.picked.map((p) => p.size)).toEqual([33])
  await click('attach.removeNamed same')
  expect(content()).toBe('')
})
test('uploads wait for each hold and preserve order and headers', async () => {
  await render(<Attach />)
  await add(file('a b'), file('c'))
  const first = pending()
  upload.mockReturnValueOnce(first.promise).mockResolvedValueOnce(held('second'))
  const result = files.upload()
  expect(hold).toHaveBeenCalledExactlyOnceWith('a b')
  expect(upload).toHaveBeenCalledExactlyOnceWith('file:///cache/a b', 'https://unit.invalid/a%20b', { headers })
  first.resolve(held('first'))
  expect(await result).toEqual(['first', 'second'])
  expect(hold).toHaveBeenLastCalledWith('c')
  expect(upload).toHaveBeenLastCalledWith('file:///cache/c', 'https://unit.invalid/c', { headers })
  expect(files.picked).toHaveLength(2)
})
test('a partial upload failure aborts the batch, translates the refusal and retries every file', async () => {
  showServerTextIn('ko')
  await render(<Attach />)
  await add(file('a'), file('b'), file('c'))
  upload
    .mockResolvedValueOnce(held('unused'))
    .mockResolvedValueOnce({ status: 413, body: JSON.stringify({ message: 'A single file can be up to 50 MB.' }) })
  await expect(files.upload()).rejects.toThrow('attach.failed b 파일 하나는 50MB까지다.')
  expect(upload).toHaveBeenCalledTimes(2)
  expect(files.picked).toHaveLength(3)
  upload.mockResolvedValueOnce(held('retry')).mockResolvedValueOnce(held('two')).mockResolvedValueOnce(held('three'))
  expect(await files.upload()).toEqual(['retry', 'two', 'three'])
  expect(hold.mock.calls.flat()).toEqual(['a', 'b', 'a', 'b', 'c'])
})
test('network failure becomes a named upload error without leaking native details', async () => {
  await render(<Attach />)
  await add(file('a.txt'))
  upload.mockRejectedValueOnce(new Error('internal detail'))
  const error = await files.upload().catch((e) => e)
  expect(error).toBeInstanceOf(UploadFailed)
  expect(error.message).toBe('attach.failed a.txt attach.unreachable')
})
test('revoking a registration prevents even a previously chosen attachment from uploading', async () => {
  await render(<Attach />)
  await add(file('chosen'))
  connection.session = { kind: 'unpaired' }
  await render(<Attach />)
  await expect(files.upload()).rejects.toBeInstanceOf(UploadFailed)
  expect(upload).not.toHaveBeenCalled()
})
const picture = (index = 2) => <SentImage session={session} itemId="item" index={index} name="cat.jpg" />
test('a thumbnail and full screen preview share one authenticated read', async () => {
  image.mockResolvedValueOnce({ ok: true, mimeType: 'image/jpeg', data: 'YWJj' })
  await render(picture())
  expect(image).toHaveBeenCalledExactlyOnceWith(session, 'item', 2, expect.any(AbortSignal))
  const thumb = document.querySelector('img')
  expect(thumb.src).toBe('data:image/jpeg;base64,YWJj')
  expect(thumb.dataset.mode).toBe('cover')
  await click('talk.image cat.jpg')
  expect(document.querySelector('section img').src).toBe(thumb.src)
  expect(document.querySelector('section img').dataset.mode).toBe('contain')
  await click('common.close')
  expect(document.querySelectorAll('img')).toHaveLength(1)
  expect(image).toHaveBeenCalledOnce()
})
test.each(['gone', 'rejected'])('an unavailable image (%s) leaves a named fallback', async (reason) => {
  if (reason === 'gone') image.mockResolvedValueOnce({ ok: false })
  else image.mockRejectedValueOnce(new Error('offline'))
  await render(picture())
  expect(content()).toBe('cat.jpg · talk.imageGone')
  expect(findButton('talk.image cat.jpg')).toBeUndefined()
  expect(document.querySelector('img')).toBeNull()
})
test('replacing or leaving a pending image aborts its read and ignores a stale result', async () => {
  const first = pending(),
    second = pending()
  image.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  await render(picture(0))
  const signal = image.mock.calls[0][3]
  expect(signal.aborted).toBe(false)
  await render(picture(1))
  expect(signal.aborted).toBe(true)
  await act(async () => second.resolve({ ok: true, mimeType: 'image/png', data: 'bmV3' }))
  await act(async () => first.resolve({ ok: false }))
  expect(document.querySelector('img').src).toBe('data:image/png;base64,bmV3')
  await render(null)
  expect(image.mock.calls[1][3].aborted).toBe(true)
})
