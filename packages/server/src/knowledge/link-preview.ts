import { PagePreview, PreviewRequest } from '@pitter/protocol'
import { parseHTML } from 'linkedom'
import { fetchResource, type FetchOptions } from './web-fetch.js'
import { decodeHtml } from './reader/decode.js'

function media(header: string) {
  const type = header.split(';')[0]!.trim().toLowerCase()
  return [
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'image/avif',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ].includes(type)
    ? type
    : undefined
}
export async function previewLink(url: string, signal: AbortSignal, options: FetchOptions = {}) {
  const input = PreviewRequest.safeParse({ url })
  if (!input.success) return null
  const config = { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) }
  const page = await fetchResource(
    input.data.url,
    config,
    (h) => (/^\s*(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(h) ? h : undefined),
    1024 * 1024,
  )
  const html = decodeHtml(page.bytes, /charset\s*=\s*"?([\w-]+)/i.exec(page.type)?.[1])
  const { document } = parseHTML(html)
  const meta = (name: string) =>
    document
      .querySelector('meta[property="' + name + '"],meta[name="' + name + '"]')
      ?.getAttribute('content')
      ?.trim()
  async function picture(src: string | undefined | null, limit: number) {
    if (!src || !URL.canParse(src, page.url)) return null
    const target = PreviewRequest.safeParse({ url: new URL(src, page.url).href })
    if (!target.success) return null
    const file = await fetchResource(target.data.url, config, media, limit).catch(() => null)
    return file ? 'data:' + file.type + ';base64,' + file.bytes.toString('base64') : null
  }
  const [imageDataUrl, faviconDataUrl] = await Promise.all([
    picture(meta('og:image'), 1024000),
    picture(document.querySelector('link[rel~="icon"]')?.getAttribute('href'), 64000),
  ])
  config.signal.throwIfAborted()
  return PagePreview.parse({
    url: page.url,
    title: (meta('og:title') || document.querySelector('title')?.textContent?.trim())?.slice(0, 4096) || null,
    description: (meta('og:description') || meta('description'))?.slice(0, 8192) || null,
    siteName: meta('og:site_name')?.slice(0, 1024) || null,
    imageDataUrl,
    faviconDataUrl,
  })
}
