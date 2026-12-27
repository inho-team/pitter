// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { button, click, content, findButton, pending, render } from './native'
import { uploads } from '../src/state/uploads'

const upload = vi.fn()
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(uri) {
      this.uri = uri
    }
    upload(target, options) {
      return upload(this.uri, target, options)
    }
  },
}))
const headers = { authorization: 'Bearer unit' }
const destination = vi.fn(() => ({ uri: 'https://unit.invalid/content', headers }))
const again = vi.fn()
let send, PhoneUploads
const file = (name) => ({ name, uri: 'file:///cache/' + name, to: '/home/test/' + name, overwrite: false, size: 300 })
const display = (id = 'dev') => render(<PhoneUploads id={id} again={again} />)
const add = (...files) => act(async () => uploads.add('dev', files, send))
beforeEach(async () => {
  upload.mockReset()
  const ui = await import('../src/ui/uploads')
  PhoneUploads = ui.PhoneUploads
  send = ui.sendWith({ content: destination })
})
afterEach(async () => {
  await render(null)
  uploads.clear()
})
test('the streamed PUT carries the chosen overwrite policy, cancellation signal and progress', async () => {
  const response = pending()
  upload.mockReturnValueOnce(response.promise)
  await display()
  expect(content()).toBe('')
  await add({ ...file('한글.txt'), overwrite: true })
  expect(destination).toHaveBeenCalledExactlyOnceWith('dev', '/home/test/한글.txt', true, 'PUT')
  expect(upload).toHaveBeenCalledExactlyOnceWith(
    'file:///cache/한글.txt',
    'https://unit.invalid/content',
    expect.objectContaining({
      httpMethod: 'PUT',
      headers,
      signal: expect.any(AbortSignal),
    }),
  )
  const { onProgress } = upload.mock.calls[0][2]
  await act(async () => onProgress({ bytesSent: 100 }))
  expect(content()).toContain('rf.phoneRunning 33')
  expect(document.querySelector('[role=progressbar]').getAttribute('aria-label')).toBe('한글.txt')
  await act(async () => onProgress({ bytesSent: 310 }))
  expect(content()).toContain('rf.phoneRunning 100')
  await act(async () => response.resolve({ status: 201 }))
  expect(content()).toContain('rf.phoneOne 한글.txt')
  expect(content()).not.toContain('rf.phoneHint')
  expect(document.querySelector('[role=progressbar]')).toBeNull()
})
test.each([
  [413, '<html>Too large</html>', 'proxy_limit'],
  [401, '{"code":"locked"}', 'locked'],
  [502, 'not json', 'offline'],
  [409, '{"code":"file_failed","failure":"source_changed"}', 'source_changed'],
  [500, '{"code":"unknown"}', 'failed'],
])('HTTP %i with body %s reports %s and offers retry', async (status, body, failure) => {
  upload.mockResolvedValueOnce({ status, body })
  await display()
  await add(file('a'))
  expect(document.querySelector('[role=alert]').textContent).toContain('rf.fail.' + failure)
  expect(content()).not.toContain('rf.phoneHint')
  await click('rf.phoneAgain a')
  expect(again).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ connectionId: 'dev', state: 'failed', name: 'a', failure }),
  )
  expect(upload).toHaveBeenCalledOnce()
  await click('rf.phoneClear a')
  expect(content()).toBe('')
})
test('progress resets on retry after a network failure and no old failure is shown', async () => {
  const failed = pending(),
    retried = pending()
  upload.mockReturnValueOnce(failed.promise).mockReturnValueOnce(retried.promise)
  await display()
  await add(file('retry'))
  await act(async () => upload.mock.calls[0][2].onProgress({ bytesSent: 150 }))
  expect(content()).toContain('rf.phoneRunning 50')
  await act(async () => failed.reject(new Error('disconnected')))
  expect(content()).toContain('rf.fail.offline')
  again.mockImplementationOnce((u) => uploads.again(u.key))
  await click('rf.phoneAgain retry')
  expect(content()).toContain('rf.phoneRunning 0')
  expect(content()).not.toContain('rf.fail.offline')
  expect(upload.mock.calls[1][2].signal).not.toBe(upload.mock.calls[0][2].signal)
  await act(async () => retried.resolve({ status: 204 }))
  expect(content()).toContain('rf.phoneOne retry')
})
test('canceling a running transfer aborts only that file and the queue continues serially', async () => {
  const first = pending()
  upload.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ status: 200 })
  await display()
  await add(file('first'), file('second'))
  expect(upload).toHaveBeenCalledOnce()
  expect(content()).toContain('rf.state.waiting')
  const { signal } = upload.mock.calls[0][2]
  await click('rf.phoneDrop first')
  expect(signal.aborted).toBe(true)
  expect(content()).not.toContain('first')
  await act(async () => first.reject(new Error('cancelled')))
  expect(upload).toHaveBeenCalledTimes(2)
  expect(content()).toContain('rf.phoneOne second')
  expect(content()).not.toContain('rf.fail')
})
test('completed uploads collapse per connection and clearing leaves other connections and failures intact', async () => {
  upload.mockResolvedValue({ status: 200 })
  await display()
  await add(file('a'), file('b'))
  await act(async () => uploads.add('other', [file('private')], send))
  upload.mockResolvedValueOnce({ status: 413 })
  await add(file('failed'))
  expect(content()).toContain('rf.phoneMany 2')
  expect(content()).not.toContain('private')
  const before = uploads.finished('dev', '/home/test')
  await click('rf.clear')
  expect(uploads.finished('dev', '/home/test')).toBe(before)
  expect(button('rf.phoneAgain failed').disabled).toBe(false)
  expect(findButton('rf.phoneDrop a')).toBeUndefined()
  await display('other')
  expect(content()).toContain('rf.phoneOne private')
  expect(content()).not.toContain('failed')
})
test('registration removal aborts the stream and queued files are never submitted', async () => {
  const active = pending()
  upload.mockReturnValueOnce(active.promise)
  await display()
  await add(file('active'), file('queued'))
  const { onProgress, signal } = upload.mock.calls[0][2]
  await act(async () => uploads.clear())
  expect(signal.aborted).toBe(true)
  expect(content()).toBe('')
  await act(async () => {
    onProgress({ bytesSent: 300 })
    active.reject(new Error('cancelled'))
  })
  expect(upload).toHaveBeenCalledOnce()
  expect(uploads.list).toEqual([])
  expect(content()).toBe('')
})

test('a signing error fails only that file without sending an unsigned upload', async () => {
  destination.mockImplementationOnce(() => {
    throw new Error('signer unavailable')
  })
  upload.mockResolvedValueOnce({ status: 201 })
  await add(file('first'), file('second'))
  expect(upload).toHaveBeenCalledOnce()
  expect(upload.mock.calls[0][0]).toBe('file:///cache/second')
  expect(uploads.list.map((item) => item.state)).toEqual(['failed', 'done'])
})
