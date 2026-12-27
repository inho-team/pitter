import { fetchPage, FetchError } from './web-fetch.js'
import { SourceReader, type ReaderOptions } from './reader-process.js'

/** A short-lived, isolated parser. Never run a web document's parser on the app's main thread. */
export function publicArticle(options: ReaderOptions) {
  return async (url: string, signal: AbortSignal, max: number) => {
    const page = await fetchPage(url, { signal, ms: 10000 })
    signal.throwIfAborted()
    if (page.kind === 'pdf') throw new FetchError('broken', 'Use a document reader for PDF files.')
    const reader = new SourceReader({ ...options, ms: 10000 })
    if (!reader.available()) return
    const stop = () => reader.close()
    signal.addEventListener('abort', stop, { once: true })
    try {
      const result = await reader.read(page)
      signal.throwIfAborted()
      if (!result.ok) return
      const text = result.text.trim()
      // A navigation shell can contain hundreds of characters of link destinations alone.
      const prose = text
        .slice(0, 100_000)
        .replace(/\]\(<[^>\n]*>\)/g, ']')
        .replace(/\s+/g, ' ')
        .trim()
      if (
        !text ||
        (page.kind === 'web' && (prose.length < 200 || /^(?:please )?(?:enable javascript|loading\b)/i.test(text)))
      )
        return
      const value = [result.title, page.url, text].filter(Boolean).join('\n\n')
      return value.length > max ? value.slice(0, max - 12) + '\n[truncated]' : value
    } finally {
      signal.removeEventListener('abort', stop)
      reader.close()
    }
  }
}
