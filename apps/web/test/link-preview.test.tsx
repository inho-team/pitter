// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { PreviewScope, useLinkPreview } from '../src/agent/LinkPreview.js'
import type { PagePreview } from '@pitter/protocol'
import type { PitterClient } from '../src/api/client.js'

function Preview({ url }: { url: string }) {
  const { props, card } = useLinkPreview(url)
  return (
    <>
      <a {...props} href={url}>
        link
      </a>
      {card}
    </>
  )
}

test('turning link previews off closes the open card, stops its request and sends no new one', async ({
  onTestFinished,
}) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.useFakeTimers()
  const request = vi.fn(
    (_host: string, _url: string, _signal: AbortSignal) => new Promise<PagePreview | null>(() => {}),
  )
  const client = { linkPreview: request } as Partial<PitterClient> as PitterClient
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  onTestFinished(() => {
    act(() => root.unmount())
    box.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const show = (enabled: boolean, url: string) =>
    act(() =>
      root.render(
        <PreviewScope client={client} host="h1" enabled={enabled}>
          <Preview key={url} url={url} />
        </PreviewScope>,
      ),
    )
  const point = () =>
    act(() => void box.querySelector('a')!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))
  const wait = () => act(() => vi.advanceTimersByTimeAsync(1000))
  const card = () => document.querySelector('.chat-preview')

  show(true, 'https://example.com/open')
  point()
  await wait()
  expect(card()).not.toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
  show(false, 'https://example.com/open')
  expect(card()).toBeNull()
  expect(request.mock.calls[0]![2].aborted).toBe(true)

  // Turned off between pointing at a link and its card.
  show(true, 'https://example.com/waiting')
  point()
  show(false, 'https://example.com/waiting')
  await wait()
  // An address that was never read, so nothing remembered can hide a request.
  show(false, 'https://example.com/new')
  point()
  await wait()
  expect(card()).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})
