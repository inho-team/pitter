import { z } from 'zod'
import { SaxesParser } from 'saxes'
import { TrendCode, type TrendItem } from '@pitter/protocol'

const maxBytes = 256 * 1024
const articleUrl = z.httpUrl().max(2048)
function article(raw: string) {
  try {
    const url = new URL(raw)
    if (url.username || url.password || !articleUrl.safeParse(url.href).success) return
    return url.href
  } catch {
    return
  }
}

export function parseTrends(xml: string): TrendItem[] {
  const result: TrendItem[] = []
  const parser = new SaxesParser()
  const stack: string[] = []
  let text = ''
  let item: Record<string, string> = {}
  let story: Record<string, string> = {}
  let news: TrendItem['news'] = []
  parser.on('doctype', () => {
    throw new Error('Unexpected RSS document type')
  })
  parser.on('opentag', (tag) => {
    if (stack.length >= 20) throw new Error('Invalid feed depth')
    stack.push(tag.name)
    text = ''
    if (tag.name === 'item') {
      item = {}
      news = []
    }
    if (tag.name === 'ht:news_item') story = {}
  })
  const append = (s: string) => {
    text += s
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', ({ name }) => {
    stack.pop()
    const value = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()
    text = ''
    if (stack.at(-1) === 'ht:news_item') story[name] = value
    if (stack.at(-1) === 'item') item[name] = value
    if (name === 'ht:news_item' && news.length < 3) {
      const url = article(story['ht:news_item_url'] ?? '')
      const title = story['ht:news_item_title']?.slice(0, 300)
      if (url && title) news.push({ url, title, source: story['ht:news_item_source']?.slice(0, 100) ?? '' })
    }
    if (name !== 'item' || stack.join('/') !== 'rss/channel' || result.length >= 10) return
    const date = Date.parse(item.pubDate ?? '')
    const title = item.title?.slice(0, 200)
    const traffic = item['ht:approx_traffic'] ?? ''
    if (title && Number.isFinite(date) && /^[0-9,]{1,28}\+?$/.test(traffic))
      result.push({ title, traffic, publishedAt: new Date(date).toISOString(), news })
  })
  parser.write(xml).close()
  if (!result.length) throw new Error('No valid trend items')
  return result
}

export class FeedFailure extends Error {
  constructor(
    readonly status: number,
    readonly retryAt: number = 0,
  ) {
    super('Daily trends unavailable')
  }
}
export async function fetchTrends(code: string, signal: AbortSignal, request: typeof fetch) {
  const response = await request('https://trends.google.com/trending/rss?geo=' + TrendCode.parse(code), {
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!response.ok || !response.body) {
    const retry = response.headers.get('Retry-After') ?? ''
    await response.body?.cancel()
    throw new FeedFailure(
      response.status,
      /^\d+$/.test(retry) ? Math.min(8.64e15, Date.now() + Number(retry) * 1000) : Date.parse(retry) || 0,
    )
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0,
    xml = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error('Feed too large')
      xml += decoder.decode(value, { stream: true })
    }
    return parseTrends(xml + decoder.decode())
  } finally {
    await reader.cancel()
  }
}
