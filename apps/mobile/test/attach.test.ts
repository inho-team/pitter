import { restorePaste, textBudget, ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { largeInsertion, textFile, uploadPicked, addPicked, heldId, type Picked } from '../src/state/attach'

const file = (key: string, size?: number): Picked => ({
  key,
  uri: `file:///${key}`,
  name: key,
  ...(size === undefined ? {} : { size }),
})

test('adds files within the limits and also accepts files of unknown size', () => {
  expect(addPicked([file('a', 10)], [file('b'), file('c', 20)])).toEqual({
    picked: [file('a', 10), file('b'), file('c', 20)],
  })
})

test('leaves out only the file that is over 50MB', () => {
  const r = addPicked([], [file('big', ATTACH_MAX_BYTES + 1), file('ok', 5)])
  expect(r.picked.map((p) => p.key)).toEqual(['ok'])
  expect(r.refused).toBe('size')
})

test('leaves out files from the one that takes the total over 64MB', () => {
  const half = ATTACH_MAX_TOTAL_BYTES / 2
  const r = addPicked([file('a', half)], [file('b', half), file('c', 1)])
  expect(r.picked.map((p) => p.key)).toEqual(['a', 'b'])
  expect(r.refused).toBe('total')
})

test('accepts no more than twenty', () => {
  const full = Array.from({ length: ATTACH_MAX_FILES }, (_, i) => file(`f${i}`, 1))
  const r = addPicked(full, [file('more', 1)])
  expect(r.picked).toHaveLength(ATTACH_MAX_FILES)
  expect(r.refused).toBe('count')
})

test("takes the id from the upload reply, or gives the server's reason on refusal", () => {
  expect(heldId(200, '{"id":"abc"}')).toEqual({ id: 'abc' })
  expect(heldId(413, '{"code":"bad_request","message":"One file can be up to 50MB."}')).toEqual({
    why: 'One file can be up to 50MB.',
  })
  expect(heldId(200, '<html>')).toEqual({ why: '' })
  expect(heldId(200, '{"id":1}')).toEqual({ why: '' })
})

test('detects only large inserted text, including repeated selection boundaries and stale caret positions', () => {
  const exact = '한'.repeat(10922) + 'ab'
  expect(largeInsertion('aa', 'a' + exact + 'a', { start: 1, end: 1 })).toBeUndefined()
  const text = 'a' + exact
  expect(largeInsertion('aaa', 'a' + text + 'a', { start: 1, end: 2 })).toEqual({ text, at: 1 })
  expect(largeInsertion('ab', 'a' + exact + 'xb', { start: 99, end: 99 })).toEqual({ text: exact + 'x', at: 1 })
  expect(largeInsertion(text, text + '한')).toBeUndefined()
  expect(largeInsertion(text, '')).toBeUndefined()
})

test('rejected conversions, cancellation and failed uploads keep existing files and text', async () => {
  const paste = { text: '한'.repeat(11000), at: 1 }
  const more = textFile(paste)
  expect(more.size).toBe(33000)
  const original = [file('a', ATTACH_MAX_TOTAL_BYTES / 2), file('b', ATTACH_MAX_TOTAL_BYTES / 2)]
  const pasted = { ...more, key: 'p' }
  expect(addPicked(original, [pasted])).toEqual({ picked: original, refused: 'total' })
  const added = addPicked([original[0]!], [pasted]).picked
  expect(added.filter((p) => p.key !== 'p')).toEqual([original[0]])
  await expect(
    uploadPicked(
      pasted,
      { uri: 'https://example.invalid', headers: {} },
      async () => {
        throw new Error('offline')
      },
      async () => {
        throw new Error('offline')
      },
    ),
  ).rejects.toThrow('offline')
  expect(restorePaste('abc', pasted.paste)).toBe('a' + paste.text + 'bc')
  expect(textBudget(restorePaste('x'.repeat(256 * 1024 - 33000), paste)).over).toBe(false)
  expect(textBudget(restorePaste('x'.repeat(256 * 1024 - 32999), paste)).over).toBe(true)
})

test('a paste uses the authenticated raw file route while a picked image still uses native upload', async () => {
  const paste = { text: '안녕 🙂\r\n', at: 0 }
  const route = {
    uri: 'https://example.invalid/api/v1/files?name=paste.txt',
    headers: { authorization: 'Bearer test' },
  }
  const native = async (path: string) => ({ status: 201, body: path })
  const send = async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    expect(url).toBe(route.uri)
    expect(init).toMatchObject({ method: 'POST', headers: route.headers, body: paste.text })
    return new Response('{"id":"held"}')
  }
  const uploaded = await uploadPicked({ ...textFile(paste), key: 'text' }, route, native, send)
  expect(heldId(uploaded.status, uploaded.body)).toEqual({ id: 'held' })
  expect(await uploadPicked(file('image.png'), route, native, send)).toEqual({ status: 201, body: 'file:///image.png' })
})

test('a stale mobile selection cannot split an emoji shared by the paste and draft', () => {
  const text = '😁' + '한'.repeat(11000)
  const paste = largeInsertion('😀', text + '😀')
  expect(paste?.at).toBe(0)
  expect(paste?.text === text).toBe(true)
})
