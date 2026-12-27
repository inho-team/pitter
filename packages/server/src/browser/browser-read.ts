import { BrowserError } from './browser-url.js'
export type ArticleReader = (url: string, signal: AbortSignal, max: number) => Promise<string | undefined>

/** Only a successful, verified public fetch with no extractable text allows Chromium fallback. */
export async function readArticle(article: ArticleReader | undefined, url: string, signal: AbortSignal, max: number) {
  if (!article) throw new BrowserError('browser_unavailable', 'This server has no public document reader.')
  try {
    const text = await article(url, signal, max)
    signal.throwIfAborted()
    return text
  } catch (e) {
    signal.throwIfAborted()
    throw new BrowserError('bad_request', e instanceof Error ? e.message : 'Could not read this public document.')
  }
}
