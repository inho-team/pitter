// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { alert, button, click, content, pending, render } from './native'
import { RequestFailed } from '../src/connection/api'

const share = vi.fn()
const available = vi.fn()
const download = vi.fn()
const remove = vi.fn()
const create = vi.fn()
const headers = { authorization: 'Bearer unit' }
const uri = 'https://unit.invalid/notes'
const path = 'docs/notes.txt'
const source = { size: vi.fn(), raw: vi.fn(), text: vi.fn() }
const limit = 20 * 1024 * 1024
let shareDownload, useShare, useTextFile

vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ session: { kind: 'unpaired' } }) }))
vi.mock('expo-sharing', () => ({ isAvailableAsync: available, shareAsync: share }))
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  Directory: class {
    exists = true
    constructor(base, name) {
      this.uri = base + '/' + name
    }
    delete() {
      remove(this.uri)
    }
    create() {
      create(this.uri)
    }
  },
  File: class {
    static downloadFileAsync = download
    constructor(dir, name) {
      this.uri = dir.uri + '/' + name
    }
  },
}))
beforeEach(async () => {
  ;({ shareDownload, useShare } = await import('../src/ui/share-file'))
  ;({ useTextFile } = await import('../src/ui/use-files'))
  source.raw.mockReturnValue({ uri, headers })
  source.size.mockResolvedValue(limit)
  source.text.mockReset()
  available.mockResolvedValue(true)
  download.mockImplementation(async (_, to) => to)
})
function Share() {
  const action = useShare(source, path)
  return (
    <>
      <button disabled={action.busy} onClick={action.share}>
        share
      </button>
      {action.problem}
    </>
  )
}
test('a file at the confirmation limit downloads into a fresh cache and shares only the local file', async () => {
  await render(<Share />)
  await click('share')
  expect(source.size).toHaveBeenCalledExactlyOnceWith(path)
  expect(alert).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledExactlyOnceWith('file:///cache/shared')
  expect(remove).toHaveBeenCalledBefore(create)
  expect(create).toHaveBeenCalledBefore(download)
  expect(download).toHaveBeenCalledExactlyOnceWith(
    uri,
    expect.objectContaining({ uri: 'file:///cache/shared/notes.txt' }),
    { headers },
  )
  expect(share).toHaveBeenCalledExactlyOnceWith('file:///cache/shared/notes.txt')
})
test.each([true, false])('large downloads wait for confirmation and respect continue=%s', async (proceed) => {
  source.size.mockResolvedValueOnce(limit + 1)
  await render(<Share />)
  await click('share')
  expect(button('share').disabled).toBe(true)
  await click('share')
  expect(alert).toHaveBeenCalledOnce()
  expect(source.raw).not.toHaveBeenCalled()
  expect(download).not.toHaveBeenCalled()
  const actions = alert.mock.calls[0][2]
  expect(actions.map((a) => a.text)).toEqual(['settings.cancel', 'file.continue'])
  await act(async () => actions[proceed ? 1 : 0].onPress())
  expect(download).toHaveBeenCalledTimes(proceed ? 1 : 0)
  expect(share).toHaveBeenCalledTimes(proceed ? 1 : 0)
  expect(button('share').disabled).toBe(false)
})
test('unavailable sharing avoids requesting metadata or touching the cache', async () => {
  available.mockResolvedValueOnce(false)
  await render(<Share />)
  await click('share')
  expect(content()).toContain('file.shareNone')
  expect(source.size).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  expect(download).not.toHaveBeenCalled()
})
test('a cancelled download never presents the native share sheet, including late success', async () => {
  const result = pending()
  const controller = new AbortController()
  const watch = { signal: controller.signal, onProgress: vi.fn() }
  download.mockReturnValueOnce(result.promise)
  let sharing
  await act(async () => {
    sharing = shareDownload(uri, 'notes.txt', headers, watch)
  })
  expect(download).toHaveBeenCalledWith(uri, expect.anything(), { headers, ...watch })
  controller.abort()
  result.resolve({ uri: 'file:///late' })
  expect(await sharing).toBe('')
  expect(share).not.toHaveBeenCalled()
})
test('failure to read a size and failure to download give distinct recoverable errors', async () => {
  source.size.mockRejectedValueOnce(new RequestFailed('unreachable'))
  download.mockRejectedValueOnce(new Error('offline'))
  await render(<Share />)
  await click('share')
  expect(content()).toContain('files.offline')
  await click('share')
  expect(content()).toContain('file.shareFailed')
  expect(content()).not.toContain('files.offline')
  expect(share).not.toHaveBeenCalled()
  await click('share')
  expect(share).toHaveBeenCalledOnce()
  expect(content()).not.toContain('file.shareFailed')
})

function Reader({ until }) {
  const { doc, more } = useTextFile(source, path, until)
  return (
    <>
      <output>{doc.state}</output>
      <span>{doc.problem}</span>
      <pre>{doc.lines.join('\n')}</pre>
      <code>{doc.shown.map((row) => row.map((span) => span.text).join('')).join('\n')}</code>
      <button onClick={more}>more</button>
    </>
  )
}
const page = (content, next) => ({ content, size: 500, binary: false, next })
const original = () => document.querySelector('pre').textContent
test('seeking uses byte offsets and preserves raw tabs separately from their displayed width', async () => {
  source.text.mockResolvedValueOnce(page('한글\titem\r\n', 16)).mockResolvedValueOnce(page('two\nthree\n', 30))
  await render(<Reader until={3} />)
  expect(source.text.mock.calls).toEqual([
    [path, 0],
    [path, 16],
  ])
  expect(original()).toBe('한글\titem\ntwo\nthree')
  expect(document.querySelector('code').textContent).toBe('한글    item\ntwo\nthree')
})
test('a failed next page keeps the original and retries only the failed offset', async () => {
  source.text
    .mockResolvedValueOnce(page('one\n', 4))
    .mockRejectedValueOnce(new RequestFailed('unreachable'))
    .mockResolvedValueOnce(page('two'))
  await render(<Reader />)
  await click('more')
  expect(original()).toBe('one')
  expect(content()).toContain('files.offline')
  await click('more')
  expect(original()).toBe('one\ntwo')
  expect(content()).not.toContain('files.offline')
  await click('more')
  expect(source.text.mock.calls).toEqual([
    [path, 0],
    [path, 4],
    [path, 4],
  ])
})
test('an empty file is read once and stays ready however often the list asks for more', async () => {
  source.text.mockResolvedValue(page(''))
  const states = []
  function List() {
    const { doc, more } = useTextFile(source, path)
    states.push(doc.state)
    // A list asks for more each time it is drawn with its end in view.
    React.useEffect(() => {
      if (doc.state === 'ready' && states.length < 20) more()
    }, [doc, more])
    return <output>{doc.state}</output>
  }
  await render(<List />)
  expect(source.text).toHaveBeenCalledExactlyOnceWith(path, 0)
  expect(states.lastIndexOf('loading')).toBeLessThan(states.indexOf('ready'))
  expect(document.querySelector('output').textContent).toBe('ready')
})
test('a failed first read is retried from the start, even when the file turns out to be empty', async () => {
  source.text.mockRejectedValueOnce(new RequestFailed('unreachable')).mockResolvedValueOnce(page(''))
  await render(<Reader />)
  expect(document.querySelector('output').textContent).toBe('failed')
  await click('more')
  expect(document.querySelector('output').textContent).toBe('ready')
  expect(content()).not.toContain('files.offline')
  await click('more')
  expect(source.text.mock.calls).toEqual([
    [path, 0],
    [path, 0],
  ])
})
test('an empty page that is not the last one still leads to the next page', async () => {
  source.text
    .mockResolvedValueOnce(page('', 4))
    .mockResolvedValueOnce(page('one\n', 8))
    .mockResolvedValueOnce(page('', 12))
    .mockResolvedValueOnce(page('two'))
  await render(<Reader />)
  for (let i = 0; i < 4; i++) await click('more')
  expect(original()).toBe('one\ntwo')
  expect(source.text.mock.calls.map(([, at]) => at)).toEqual([0, 4, 8, 12])
})
test('automatic read-ahead stops at eight MiB but a manual request can continue without duplicate reads', async () => {
  const offset = 8 * 1024 * 1024
  const result = pending()
  source.text.mockResolvedValueOnce(page('start', offset)).mockReturnValueOnce(result.promise)
  await render(<Reader until={1000} />)
  expect(source.text).toHaveBeenCalledOnce()
  await click('more')
  await click('more')
  expect(source.text.mock.calls).toEqual([
    [path, 0],
    [path, offset],
  ])
  await act(async () => result.resolve(page('end')))
  expect(original()).toBe('start\nend')
})
test('binary detection avoids rendering content and stops the automatic seek', async () => {
  source.text.mockResolvedValueOnce({ ...page('binary bytes', 20), binary: true })
  await render(<Reader until={100} />)
  expect(document.querySelector('output').textContent).toBe('binary')
  expect(original()).toBe('')
  expect(source.text).toHaveBeenCalledOnce()
})

test('an old link to a removed computer does not display its internal identifier', async () => {
  const { fileProblem } = await import('../src/ui/use-files')
  const { gitProblem } = await import('../src/ui/use-git')
  const error = new RequestFailed('refused', 'No such device: old-id', 'host_not_found', 404)
  for (const problem of [fileProblem, gitProblem]) expect(problem(error)).toBe('files.missingComputer')
})
test('a refused save is not described as a failed load', async () => {
  const { fileProblem } = await import('../src/ui/use-files')
  const locked = new RequestFailed('refused', 'Unlock admin access and try again.', 'locked', 403)
  expect(fileProblem(locked)).toContain('files.failed')
  expect(fileProblem(locked, 'save')).toContain('edit.failed')
  expect(fileProblem(new RequestFailed('refused', 'gone', 'host_not_found', 404), 'save')).toBe('files.missingComputer')
})
